# Architecture

This document describes how the system works today, re-verified against `master` (3653d18) on
2026-12-19. Where the design has a known flaw, it links to
[KNOWN_ISSUES.md](KNOWN_ISSUES.md) instead of glossing over it.

## 1. Components

```
 Browser (Next.js, :3001)                        Phone (PSTN)
 ┌──────────────────────────┐                    │
 │ React UI  ── fetch ──►   │ BFF /api/* routes  │ Twilio DID → Elastic SIP trunk
 │ livekit-client (WebRTC)  │ (JWT in httpOnly   │
 └──────┬───────────────────┘  cookie, added    ▼
        │ audio + data          server-side)   LiveKit SIP ──► creates room "call-*"
        ▼                             │                          │  webhook participant_joined
 ┌────────────────────┐               ▼                          ▼
 │   LiveKit server   │◄──────── NestJS backend (:3000) ◄──── POST /livekit/webhook
 │   (Cloud or self)  │  rtc-node  ┌──────────────────────────────────────────────┐
 └────────────────────┘  agent     │ session / voice-agent  (per-call pipeline)   │
         ▲  PCM 16k in             │ orchestration (prompt, tools, guardrails)    │
         └──PCM 24k out────────────│ stt / llm / tts  (provider adapters)         │
                                   │ call-logs, performance, cost, recording      │
                                   │ agents, auth, account (BYOK), twilio         │
                                   └───────────┬──────────────────────────────────┘
                                               ▼
                                    MongoDB (or in-memory maps)
```

- **Backend** (`src/`): NestJS 11, one process. The server is the agent: it joins each LiveKit room
  as a participant through `@livekit/rtc-node`. It does not use a separate LiveKit Agents worker.
- **Frontend** (`web/`): Next.js 15 App Router. Every backend call goes through a BFF route under
  `web/src/app/api/**` that reads the JWT from an httpOnly cookie. The browser never holds the token.
  Live call state reaches the browser over the LiveKit **data channel** (topic `agent.transcript`),
  not over HTTP.
- **Persistence**: repository interfaces with a MongoDB implementation and an in-memory one, picked
  once at boot by `PERSISTENCE_PROVIDER`. Auth, BYOK keys and suggestions exist **only** in Mongo mode.

Backend modules (`src/`), by role:

| Module | Role |
|---|---|
| `session`, `voice-agent` | HTTP entry for calls; the per-call pipeline (turn loop, barge-in, captions, idle policy, TTS fallback) |
| `orchestration` | One LLM turn: conversation state, prompt builder, tool registry + execution (built-in and custom HTTP tools), response planner, guardrails |
| `stt`, `llm`, `tts` | Provider adapters over raw `fetch`/`ws`. `tts/voice-catalog.ts` is the single source of truth for TTS providers and voices |
| `livekit` | Room tokens + webhooks (`livekit.service`), the agent's RTC participant and playback queue (`livekit-rtc.service`) |
| `knowledge` | Knowledge bases: ingest (parse → chunk on a worker thread → OpenAI embeddings), per-turn retrieval or whole-base injection |
| `call-logs` | Call records + events, transcripts, analytics, post-call analysis (summary, sentiment, custom fields), free-tier metering |
| `webhooks` | Outbound `call.started/ended/analyzed`, HMAC-signed, SSRF-checked |
| `recording`, `performance`, `cost` | Call audio mix, latency milestones (p50/p95), cost estimates |
| `agents`, `auth`, `account`, `twilio`, `suggestions` | Agent CRUD + tool config, JWT auth, BYOK keys, phone numbers, prompt suggestions |
| `persistence` | Mongo schemas + repositories, selected at boot |

### External services

| Service | Used for | How |
|---|---|---|
| LiveKit (Cloud or self-hosted) | WebRTC rooms, SIP bridge, webhooks | `livekit-server-sdk` + `@livekit/rtc-node` |
| Deepgram (nova-2/3), PyAI | Streaming STT | WebSocket |
| OpenAI, Anthropic, Groq, OpenRouter | LLM (streaming, tools); OpenAI also embeddings | `fetch` + SSE |
| OpenAI, Cartesia, ElevenLabs, Sarvam, Rumik, PyAI | TTS | `fetch` / WebSocket |
| Tavily / Brave | `web_search` tool | `fetch` |
| Twilio | Phone numbers, Elastic SIP trunk | `twilio` SDK |
| MongoDB (Atlas for vector search) | Persistence, knowledge vectors | `mongoose` |

## 2. Call lifecycle

### 2.1 Browser call

```mermaid
sequenceDiagram
  participant B as Browser
  participant W as Next BFF
  participant S as SessionService
  participant V as VoiceAgentService
  participant L as LiveKit
  B->>W: POST /api/session/start {agentId}
  W->>S: POST /session/start (Bearer JWT)
  S->>V: prepareSession(): resolve agent + tools, reconcile voice, check keys + concurrency
  V-->>S: prepared config (or 4xx, shown in the console)
  S->>L: create room voice-<callId>, mint user token
  S-->>V: startSession(prepared) (fire-and-forget, not awaited)
  S-->>B: {serverUrl, token, roomName, callId}
  V->>V: init call log, acquire concurrency slot, start recording, arm max-duration timer
  V->>L: agent joins room, publishes audio track, opens STT stream
  B->>L: joins room, publishes mic
  L-->>V: browser subscribed to agent track
  V->>B: greeting (TTS → audio track, captions on the data channel)
```

Validation (`prepareSession`) is awaited, so a missing provider key, the concurrency limit or an
unknown agent fails the HTTP request with a readable message. Joining the room is not awaited, so
the browser and the agent connect in parallel. A failure after that point (for example LiveKit
unreachable) runs the full `stopSession` teardown, but the browser still has no timeout for an agent
that never joins (KNOWN_ISSUES #R3).

### 2.2 Inbound phone call

1. Twilio routes the DID over the Elastic SIP trunk to LiveKit SIP. The dispatch rule creates a room
   named `call-*`.
2. LiveKit sends `participant_joined` to `POST /livekit/webhook`. The route is `@Public()`: the
   request is authenticated by `WebhookReceiver` verifying LiveKit's signature over the raw body.
3. `LivekitService` sees the `sip.callID` attribute, looks up the agent assigned to
   `sip.trunkPhoneNumber` (`AgentsService.findByPhoneNumber`: deliberately not owner-scoped, it is inbound routing; never expose it to a tenant-facing endpoint), and calls
   `VoiceAgentService.startSession` with that agent's `ownerId`. **If no agent is assigned to the
   number, the call is dropped** (logged, never answered).
4. From here it's the same pipeline as a browser call. The LiveKit SIP bridge subscribes to the
   agent track automatically, which triggers the greeting.

### 2.3 Teardown

`stopSession(roomName, endedBy)` is idempotent. It runs from any of: the RTC
`ParticipantDisconnected` event (fastest), the `participant_left` / `room_finished` webhooks,
`DELETE /session/:room`, the `end_call` tool (after the farewell has actually played), the
max-duration timer, a fatal STT error, or SIGTERM (`beforeApplicationShutdown` ends every live
call so records are finalized before MongoDB disconnects). It aborts
the in-flight turn, stops playback, closes STT, disconnects RTC, archives conversation state, then
finalizes the call record with latency p50/p95, cost and recording URL. Post-call analysis runs
last and isn't awaited.

## 3. One conversational turn

```
mic PCM (16 kHz) ─► AudioGate (RMS noise gate) ─► STT WebSocket
                                                     │ interim / final / speech_start / speech_end
                                                     ▼
                                        VoiceAgentService.handleSttEvent
               captions → data channel ◄─────────────┤
                                                     ▼
                         TurnDetectionService (strategies, per call)
                           SilenceTimeoutStrategy:      final      → complete after turnSilenceMs
                           ProviderEndpointingStrategy: speech_end → complete after 250 ms
                                                                     + trigger speculative turn
                                                     ▼
                              runUserTurn → processUserUtterance (generationId++)
                                                     ▼
          OrchestratorService.handleUserTurn
            conversation state (memory) → PromptBuilder → LLM (streaming)
              ├─ text deltas ─► SentenceChunker ─► speakChunk()   (sentence 1 streams live,
              │                                                    sentences 2+ prefetched)
              └─ tool calls ─► filler speech + ToolExecution (parallel) → loop (≤3 rounds)
            ResponsePlanner → GuardrailService → final text
                                                     ▼
          TTS (with provider fallback) ─► PCM chunks ─► LivekitRtcService.enqueuePcm
                                                        (AudioSource with a 30 s queue)
          SentenceCaptionScheduler: reveal each word at audioStart + word.startMs
```

Key mechanisms, all in [src/voice-agent/voice-agent.service.ts](src/voice-agent/voice-agent.service.ts):

- **Generation ids** (`responseGenerationId`). Each new turn or barge-in increments the id. Any
  async work that finishes under an old id is thrown away instead of spoken.
- **Real cancellation** (`currentTurnAbort`). A per-turn `AbortController` whose signal goes to
  `fetch`, the TTS WebSockets and tool calls, so a superseded turn stops paying for work.
- **Virtual playback clock.** `enqueuePcm` returns as soon as the frames are queued, not when they've
  been heard. `isAgentSpeaking` and caption timing are driven from computed audio durations
  (`scheduleEndAgentSpeech`), not from promise resolution.
- **Barge-in** (only when `BARGE_IN_ENABLED=true`). A `speech_start` while the agent is speaking
  schedules a confirmation after `minVoiceMs`. The confirmation is skipped if no transcript
  appeared (likely noise). An interim transcript with a content word confirms immediately. A
  confirmed barge-in clears the LiveKit audio queue, aborts the turn and blocks speech for
  `backoffMs`. `interruptionSensitivity` (0–1) interpolates all three timings.
- **Speculative inference.** Deepgram's `speech_final` starts the LLM right away, using committed
  text plus the current interim. If the confirmed transcript 250 ms later is identical, the
  speculative run is kept. If the caller keeps talking (an interim with words) before it speaks,
  it's cancelled and dropped from history.
- **One turn at a time, per call, in the orchestrator.** `handleUserTurn` chains turns per `callId`.
  Each turn loads and saves the whole conversation state, so without this an aborted turn's late
  save could overwrite its successor. That same guarantee lets `ConversationStateService` serve a
  live call's state from memory: Mongo is read on the first turn and written behind, in order.
- **History matches what was heard.** When a turn is aborted (barge-in, supersede), its abort
  listener records the revealed caption words as `pendingReconcile`. The next turn rewrites the
  committed reply to those words plus `[interrupted by caller]`
  ([reconcile-turn.ts](src/orchestration/reconcile-turn.ts)).
- **Guardrails on streamed replies.** `GuardrailService.checkRules` screens each sentence before
  TTS. A hit stops streaming and queues the refusal line. The full-reply check (with the LLM
  classifier) still runs in the orchestrator.
- **TTS fallback** ([tts-fallback.ts](src/voice-agent/tts-fallback.ts)). The chain is: configured
  provider → platform default → any other provider (at most 3). Fallback never retries after an
  abort, and never after a chunk has already been emitted.

## 4. Data model (MongoDB)

| Collection | Key | Notes |
|---|---|---|
| `users` | email | bcrypt hash; BYOK keys stored as AES-256-GCM ciphertext. |
| `agents` | `{ownerId, agentId}` unique | Prompt, greeting, `voice`, language, providers, guardrail topics, interruption sensitivity, phone number. |
| `agent_tools` | `{ownerId, agentId, toolName}` unique | Tool enablement + per-tool config (custom tool definitions, including secret headers). |
| `calls` | `callId` | Status, owner, agent snapshot, metadata, latency metrics, cost, analysis, recording URL. |
| `call_events` | `callId` + timestamp | One row per pipeline event (roughly 20 per turn, more with tools). |
| `conversations` | `callId` | Orchestrator state: `llmMessages` (what the LLM sees), transcript, tool history. Archived at call end; `llmMessages` pruned after 30 days. |
| `agent_suggestions` | `suggestionId` | Post-call prompt-improvement suggestions. |

## 5. Design decisions (and why)

| Decision | Why | Cost |
|---|---|---|
| Agent runs inside the API process via `rtc-node` | One deployable, no worker queue, direct access to session state. | Can't scale horizontally, and a deploy drops every live call. Biggest structural limit (KNOWN_ISSUES #S1). |
| Raw `fetch`/`ws` to providers, no vendor SDKs | Fewer dependencies, full control over streaming, abort and retry. | Every provider protocol change is ours to track (Cartesia already had a model sunset). |
| Cascaded STT→LLM→TTS, no speech-to-speech model | Any provider can be swapped per stage, and every stage is observable and cheaper. | Higher floor on latency than a realtime model. |
| Sentence-level TTS streaming, not token-level | Simple, and works with every TTS provider over request/response. | TTS time-to-first-byte is paid again per sentence. Prefetch hides this for sentences 2+. |
| Static voice catalog ([voice-catalog.ts](src/tts/voice-catalog.ts)) | One source of truth for providers, API validation and UI pickers. | Custom voices need `allowCustomVoiceId`. The list is edited by hand. |
| Twilio `friendlyName` stores phone-number ownership | Avoids a whole collection for one string. | Renaming a number in the Twilio console orphans it. |
| Memory persistence mode has no auth | Zero-setup local dev. | Guarded by a refuse-to-boot check when `NODE_ENV=production`. |
| Guardrails in two tiers: per-sentence rules while streaming, then the full check (plus LLM classifier) on the final text | Rules are cheap and catch the clear cases before audio. The classifier needs the whole response. | The advice classifier only protects non-streamed (tool) replies. |

## 6. Latency budget (what the numbers mean)

`totalResponseLatencyMs` = `agent_playback_start − user_speech_end`, where:

- `user_speech_end` is when the caller **actually stopped talking**: Deepgram's `speech_final`
  arrival time minus (seconds of audio streamed − the last word's end timestamp). The difference is
  reported as STT latency, and it includes the `endpointing=200` silence wait plus recognition and
  network time. With providers that report no word timings (PyAI), it falls back to arrival time
  and STT reads 0.
- `agent_playback_start` is when the first TTS chunk is **handed to** LiveKit, not when it is heard.
  Add WebRTC jitter buffer and network time on top.

Typical per-turn cost: LLM TTFT + TTS TTFB + the confirm window (250 ms). The database is not on
the path after the first turn (conversation state is in memory, saved behind), and HTTP
connections to providers stay open for 30 s between turns (`setGlobalDispatcher` in `main.ts`), so
a turn doesn't pay a new TLS handshake. Call-event logging is
fire-and-forget and never blocks a turn: `appendLog` never rejects, and it's timestamped
synchronously so event order survives.

**Rule for new code:** nothing that talks to the database may be `await`ed between "the caller
stopped speaking" and "first audio queued", unless the turn needs its result.

LLM context: `state.llmMessages` holds the full history. `PromptBuilderService` sends a
`MAX_HISTORY_MESSAGES` window that always starts on a user message.

Streaming bodies (LLM SSE, HTTP TTS) abort after 15 s without data (`readWithIdleTimeout`), so a
stalled provider fails the turn over to the fallback response or fallback TTS instead of hanging.

## 7. Tests and quality gates

| Layer | Where | What it covers |
|---|---|---|
| Unit | `src/**/*.spec.ts` (Jest) | Pure logic and services with fakes |
| Pipeline integration | `src/voice-agent/voice-agent.service.spec.ts` | The real `VoiceAgentService` with faked STT/TTS/LiveKit/orchestrator on Jest fake timers: turn-taking, barge-in, captions, end_call, idle, free tier, knowledge |
| E2E smoke | `test/app.e2e-spec.ts` | Whole `AppModule` boots; SSRF, validation, rate limit, health |
| E2E conversation | `test/conversation.e2e-spec.ts` | Scripted caller turns through HTTP → real pipeline → real OpenAI adapters with `fetch` faked (other hosts blocked); tool call, guardrail, transcript, per-turn latency |

`node scripts/metrics.mjs` runs all of it plus `tsc` and ESLint and prints one summary;
`--gate` compares against `REPORTS/baseline.json` (see DECISIONS.md D-003/D-004). The web app has
no tests yet (BACKLOG B13).
