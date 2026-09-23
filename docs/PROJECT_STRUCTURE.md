# Project structure

```
.
├── src/                      NestJS backend (the API and the voice agent itself)
├── web/                      Next.js 15 dashboard + BFF proxy
├── test/                     e2e tests (in-memory mode, no network)
├── scripts/                  seed data, telephony bootstrap, DB migration
├── docs/                     reference docs; docs/archive/ = historical planning notes
├── recordings/               WAV output (runtime, git-ignored)
└── .github/workflows/ci.yml  type-check, unit, e2e, web build
```

## Backend modules (`src/`)

| Module | Key files | Responsibility |
|---|---|---|
| `voice-agent/` | `voice-agent.service.ts` (≈2.1k lines) | **The call pipeline**: session lifecycle, STT event handling, barge-in, turn execution, sentence streaming, TTS fallback, captions, teardown. |
| | `turn-detection.service.ts`, `turn-strategies/` | End-of-turn decision (silence timeout + provider endpointing). |
| | `barge-in-policy.ts`, `barge-in.util.ts`, `audio-gate.service.ts` | Interruption timing, content-word check, noise gate. |
| | `caption-scheduler.ts`, `tts-fallback.ts`, `session-concurrency.service.ts` | Word-timed captions, provider fallback chain, per-owner concurrency cap. |
| `orchestration/` | `orchestrator.service.ts` | Per-turn LLM loop: state → prompt → LLM → tools (parallel, ≤3 rounds) → plan → guardrail. |
| | `prompt-builder.service.ts`, `guardrail.service.ts`, `response-planner.service.ts` | System prompt assembly + history window, content policy (full reply, and a per-sentence rule tier for streamed replies), final speakable text. |
| | `reconcile-turn.ts` | Rewrites a cut-short turn's committed history to what the caller heard. |
| | `tools/` | Built-in tools, web search providers, custom HTTP tools (+ SSRF guard in `custom-tool.util.ts`). |
| | `conversation-state.service.ts`, `conversation-cleanup.service.ts` | Durable per-call LLM state; orphan sweeper (every 30 min). |
| `stt/`, `llm/`, `tts/` | `*.service.ts`, `providers/` | Provider adapters behind interfaces. `tts/voice-catalog.ts` is the voice source of truth. |
| `livekit/` | `livekit.service.ts` | Room + token creation, webhook verification and routing, SIP bootstrap. |
| | `livekit-rtc.service.ts` | Agent-side RTC: join, subscribe to caller audio, publish PCM, data-channel events. |
| `session/` | | `POST /session/start` and the owner-scoped live controls. |
| `agents/` | `agents.service.ts`, `agent-tool-resolver.service.ts` | Agent CRUD, tool assignment, session config resolution. |
| `call-logs/` | `call-logs.service.ts`, `analytics.service.ts`, `post-call-analysis.service.ts` | Call records, event log, stats, summary/sentiment. |
| `performance/`, `cost/` | | In-memory per-call latency milestones and cost accumulation, flushed at call end. |
| `recording/` | | In-memory PCM buffering, mixed WAV written to `./recordings` at call end. |
| `auth/`, `account/` | | JWT auth (Mongo only), bcrypt, AES-256-GCM BYOK key storage. |
| `twilio/` | | Number search, purchase and release with owner tagging. |
| `suggestions/` | | LLM-generated prompt-improvement suggestions from reviewed calls (Mongo only). |
| `persistence/` | `persistence.module.ts`, `mongo/` | Chooses Mongo or in-memory repositories at boot. |
| `common/` | `types/`, `utils/` | Shared types; `fetch-with-retry`, SSE/body readers, provider-error classification. |

## Frontend (`web/src/`)

| Path | Contents |
|---|---|
| `app/(shell)/` | Pages: `dashboard`, `agents`, `agents/[agentId]` (7-tab studio), `voice` (live console), `live`, `calls`, `calls/[callId]`, `analytics`, `phone-numbers`, `tools`, `settings`. |
| `app/page.tsx`, `features/marketing/` | Public landing page. |
| `app/api/**/route.ts` | BFF proxies; each one calls `proxyToBackend()` from `lib/api/backend.ts`. |
| `features/voice/` | LiveKit room, transcript hook (data channel `agent.transcript`), orb, controls, zustand store. |
| `features/agents/`, `features/calls/` | Agent studio and call history/detail feature code. |
| `middleware.ts` | Redirects to `/login` when there's no session cookie (presence check only). |

## HTTP API (backend)

All routes need `Authorization: Bearer <jwt>` in Mongo mode, except the ones marked public.

| Route | Purpose |
|---|---|
| `POST /auth/signup`, `POST /auth/login` (public, throttled), `GET /auth/me` | Accounts. |
| `GET/PUT /account/keys` | BYOK provider keys (write-only secrets). |
| `GET /voice-catalog`, `GET /tools/catalogue` | UI metadata. |
| `GET/POST /agents`, `GET/PUT/DELETE /agents/:id` | Agent CRUD. |
| `GET/PUT /agents/:id/tools`, `DELETE /agents/:id/tools/:tool`, `POST /agents/:id/tools/:tool/test` | Tool assignment and test. |
| `POST /agents/tools/custom/test` | Preview a custom HTTP tool (20/min). |
| `POST /session/start` | Create room + token, start agent. |
| `DELETE /session/:room`, `POST /session/:room/interrupt`, `POST /session/:room/text-turn`, `PATCH /session/:room/prompt` | Live controls (owner-checked). |
| `GET /call-logs`, `/stats`, `/latency`, `/tools`, `/:callId`, `/:callId/events`, `/:callId/transcript`, `/:callId/recording`; `PATCH /:callId` | History, analytics, review flags. |
| `GET/POST/PATCH /suggestions`, `POST /suggestions/synthesize`, `POST /suggestions/mark-applied` | Prompt suggestions. |
| `GET /twilio/numbers/available`, `/owned`, `POST /purchase`, `DELETE /:sid` | Phone numbers. |
| `POST /livekit/webhook` (public, signature-verified) | LiveKit events. |
| `GET /health`, `GET /health/ready` (public, unthrottled) | Liveness; readiness (503 if MongoDB isn't connected). |

## Live data-channel protocol (agent → browser, topic `agent.transcript`)

Every packet has `v: 1` and `ts`. A packet without `kind` is a caption:
`{role: 'user'|'assistant', text, isFinal}`. A packet with `kind` is an event:

| `kind` | Fields |
|---|---|
| `tool` | `id, name, status (running/ok/error), latencyMs, args, output, error` |
| `state` | `state` (e.g. `prompt_updated`) |
| `latency` | `turnIndex, sttLatencyMs, llmLatencyMs, ttsLatencyMs, totalResponseLatencyMs, runningCostUsd` |
| `notice` | `severity (info/warning/fatal), source (stt/tts/llm/pipeline), message` |

The agent's state is also published as the participant attribute `lk.agent.state`
(`initializing` / `listening` / `thinking` / `speaking`).

## Tests

- Unit tests: `src/**/*.spec.ts`, 28 suites, 172 tests (2026-09-23). They cover turn detection,
  barge-in policy, caption scheduler, TTS fallback, the SSRF guard, providers, the orchestrator
  (including per-call turn serialization and interruption reconciliation), the prompt history
  window, guardrail rules, call-log writes and stream idle timeouts.
- Not covered: `voice-agent.service.ts` (0%), `livekit-rtc.service.ts`, `agents.service.ts`, auth.
- e2e: `test/app.e2e-spec.ts`, 8 tests. Boots the app, checks validation, 404s, the SSRF refusal
  through the real controller stack, throttling, health probes, and `/session/start` failing fast
  without provider keys. `test/setup-e2e.ts` blanks provider keys so a developer's `.env` can't
  change results or reach paid APIs.
- `src/health.controller.ts` sits at the root of `src/` because it belongs to no feature module.
