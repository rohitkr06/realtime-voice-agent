# Known issues

Verified against the code on 2026-09-23. Every entry has evidence (`file:line`) so it can be
re-checked. Line numbers drift as the code changes, so search for the quoted symbol when they do.
Severity:

- **P0**: breaks calls or can take the service down under normal use.
- **P1**: must fix before calling this production.
- **P2**: quality, parity or hygiene.

Status tags: **[OPEN]**, **[FIXED <date>]**. When you fix an item, update its entry here and
[ROADMAP.md](ROADMAP.md).

Earlier security findings (SSRF, cross-tenant session control, unauthenticated default, secrets in
logs, webhook blocked by auth, and others) were fixed on 2026-09-20. They're recorded in
[docs/AUDIT.md](docs/AUDIT.md) §4 and not repeated here.

---

## Latency

**L1 · MongoDB writes block the critical path, and every log write reads the whole call first** — P0 [FIXED 2026-09-23, residual below]
`CallLogsService.appendLog` calls `repository.findByCallId` just to read `roomName` and
`participantId` ([call-logs.service.ts:79](src/call-logs/call-logs.service.ts#L79)). In Mongo, that
loads the call **and every event row for the call, sorted**
([mongo-call-logs.repository.ts:54-65](src/persistence/mongo/mongo-call-logs.repository.ts#L54-L65)).
So each write costs 3 round-trips plus O(events), and a call costs O(n²) overall. Between
end-of-turn and the LLM request, the turn awaits `user_turn_end`
([voice-agent.service.ts:1563](src/voice-agent/voice-agent.service.ts#L1563)), then
`conversationState.getOrCreate` + `save`, then `orchestration_start` and `prompt_built`
([orchestrator.service.ts:91-135](src/orchestration/orchestrator.service.ts#L91-L135)). That's about
12 round-trips and 3 full event loads, and it grows as the call goes on. Tool turns add more before
TTS starts. None of it shows up in `llmTimeToFirstTokenMs`, because `llm_start` is recorded before
these awaits.
**Fix:** `CallLogsService` caches `roomName`/`participantId` for live calls, so appends are one
insert plus one update, with no reads. Log writes in the turn loop and orchestrator are
fire-and-forget, timestamped synchronously so order is kept. The pre-LLM conversation-state save is
gone. 2026-10-02: `conversationState.getOrCreate` (findOne + updateOne) is off the path too.
`ConversationStateService` keeps live calls in memory, reads Mongo once per call, and saves
behind in order per call. `release` flushes the queue. The orchestrator logs "Conversation state
ready in N ms" per turn.
*Residual:* `LivekitService.routeWebhookEvent` still does `getByRoomName` → full event load on every
webhook (off the audio path).

**L2 · New Cartesia WebSocket (TCP+TLS+upgrade) for every sentence** — P1 [OPEN]
[cartesia-tts.provider.ts:97](src/tts/providers/cartesia-tts.provider.ts#L97). Cartesia supports
multiple `context_id`s on one socket. A per-call pooled socket would take the handshake out of
every sentence's time-to-first-byte.

**L3 · Turn detection is purely acoustic** — P1 [PARTLY FIXED 2026-09-27]
**Fix (first step):** [incomplete-utterance.ts](src/voice-agent/turn-strategies/incomplete-utterance.ts).
When the transcript ends on a hanging word (English, romanised Hindi or Devanagari: "and",
"because", "that", "ki", "aur", "कि", "लेकिन"…) or trails off ("…", ","),
`ProviderEndpointingStrategy` keeps waiting (≥1.5 s) instead of confirming after 250 ms, and does
not start the LLM early. Finished sentences are unaffected. *Still open:* anything a word list
can't see. A semantic end-of-turn model (Deepgram Flux end-of-turn events, or a small EOU model) is
the upgrade. Original issue:
Deepgram `nova-2` `endpointing=200` plus a fixed 250 ms confirm
([provider-endpointing.strategy.ts:12](src/voice-agent/turn-strategies/provider-endpointing.strategy.ts#L12)).
There's no semantic end-of-turn model, so mid-sentence pauses ("my number is… 555…") trigger early
replies. Competitors use a turn-detector model (LiveKit's turn detector, Deepgram Flux, Vapi smart
endpointing).

**L4 · LLM model hard-coded per provider** — P2 [FIXED 2026-10-03]
**Fix:** agents pick a model from the provider's catalog list (Voice → LLM; `agent.llmModel`),
resolved by `llmModelFor` at call start (unknown ids → the provider default). Premium models
(`ownKeyOnly`) are refused on free calls. A fallback provider runs its own default. Original issue:
`gpt-4.1-nano` and `claude-haiku-4-5` were fixed per provider, so agents couldn't trade latency
for quality.

**L5 · Guardrail LLM classifier runs inline** — P2 [FIXED 2026-12-29]
When a reply matches a risk regex, a full, non-streaming LLM call runs before the reply is spoken
([guardrail.service.ts:84-90](src/orchestration/guardrail.service.ts#L84-L90)). It has no timeout
of its own and uses the operator's key, not BYOK.
*Fixed 2026-12-29 (B6):* the classifier now has its own 1500 ms budget (`CLASSIFIER_TIMEOUT_MS`, `Promise.race` + `AbortController`, timer cleared in `finally`) and runs on the call's provider and BYOK key (`GuardrailPolicy.llmProvider`/`llmApiKey`, passed by the orchestrator). A timeout fails closed (D-010): the reply is not spoken, the refusal line is, reason `classifier_timeout`. Non-timeout classifier errors still fail open. The call is still inline; moving it off the hot path remains a ROADMAP cost lever.

## Turn-taking and conversation quality

**T1 · Barge-in is off by default, and the per-agent setting silently does nothing** — P2 [OPEN: code default only]
*Status 2026-09-23:* the running deployment sets `BARGE_IN_ENABLED=true`, so this only affects
fresh installs that copy `.env.example`. Consider flipping the code default to `true`.
`BARGE_IN_ENABLED` defaults to `false` ([configuration.ts:98](src/config/configuration.ts#L98)).
While the agent speaks, caller audio isn't even sent to STT
([voice-agent.service.ts:813](src/voice-agent/voice-agent.service.ts#L813)). The agent studio still
exposes "interruption sensitivity", which only takes effect when the global flag is on. Every
competitor ships barge-in on by default. It was turned off because of false triggers from noise;
the noise gate and the "needs a transcript" rule added since are aimed at exactly that.

**T2 · The LLM's memory of an interrupted reply is wrong** — P1 [FIXED 2026-09-23]
**Fix:** when a turn's abort fires, `VoiceAgentService` records the words the caller actually heard
(the revealed caption: word-exact with Cartesia timestamps, up to one sentence generous for other
providers) as `pendingReconcile`. The next turn passes it to the orchestrator, which rewrites the
committed reply to `<heard> [interrupted by caller]`, or removes it if nothing was heard, via
[reconcile-turn.ts](src/orchestration/reconcile-turn.ts). Tool calls and results are kept. Turns of
one call are now serialized in `OrchestratorService.handleUserTurn`, so an aborted turn's save can
no longer overwrite its successor. The fix-up only applies to a turn that actually committed.
*Known gap:* a reply that was capped or blocked mid-stream (Q2) is committed as the orchestrator's
full-text result, not the exact spoken sentences. Original issue:
The orchestrator appends the **full** reply to `state.llmMessages`
([orchestrator.service.ts:322](src/orchestration/orchestrator.service.ts#L322)) before any audio
plays. After a barge-in, the model believes it said everything. The `[interrupted]` markers are
written to `session.conversationHistory`
([voice-agent.service.ts:1972](src/voice-agent/voice-agent.service.ts#L1972)), which is never sent
to the LLM. The caption scheduler already knows the words that were actually heard.

**T3 · The history window doesn't bound what the LLM sees** — P1 [FIXED 2026-09-23]
`trimConversationHistory` trimmed `session.conversationHistory`. The prompt is built from
`state.llmMessages`, which grew without bound, so `MAX_HISTORY_MESSAGES` had no effect on cost or
context length. **Fix:** `windowHistory()` in
[prompt-builder.service.ts](src/orchestration/prompt-builder.service.ts) applies the window where
the prompt is built, and cuts at a user message so a tool result is never orphaned. The dead trim
is removed.

**T4 · `end_call` cuts off the goodbye** — P1 [FIXED 2026-09-23]
Streaming TTS returns once the audio is *queued*. `stopSession` then ran immediately and
`stopPlayback` cleared the queue, so the farewell was truncated. **Fix:** the context records
`agentSpeechEndsAtMs` (the computed real end of playback), and the `end_call` branch waits for it
(capped at 15 s) before hanging up. *Not covered by an automated test:* `voice-agent.service.ts` has
no harness yet (D1). Verify by ear.

**T5 · A speculative turn can talk over the caller and swallow the rest of their sentence** — P1 [FIXED 2026-09-23, widened 2026-09-26]
*2026-09-26:* the same happened to *committed* turns after a mid-sentence pause longer than the
250 ms confirm window: the agent answered the first half ("main soch raha tha ki…") while the
caller was still finishing. Now a committed turn is also cancelled when the caller says a content
word before the agent speaks, and its text is carried into the next turn, so the LLM answers the
whole sentence. Also fixed: `hasContentWord` stripped everything outside a–z, so Devanagari never
counted as words and Hindi speech couldn't trigger an immediate barge-in. It's now script-aware,
with Hindi backchannels. The lasting fix for mid-sentence pauses is semantic end-of-turn detection
(L3).
**Fix:** an interim transcript with words while a speculative turn is in flight, and before it
speaks, cancels that turn (generation bump + abort). The partial user message is dropped from
history, because the next turn carries the full utterance. A speculative turn confirmed by the
real turn-complete is never dropped. A bare `speech_start` doesn't cancel, since noise trips it too.
Original issue:
`triggerSpeculativeTurn` ([voice-agent.service.ts:1625](src/voice-agent/voice-agent.service.ts#L1625))
starts the LLM when `speech_final` arrives. If the caller keeps talking during the 250 ms confirm
window, nothing cancels the speculative run. With barge-in off, once it starts speaking, the
caller's continuation is dropped (audio isn't forwarded, and `onUserTurnComplete` returns while the
agent is speaking, [:1581](src/voice-agent/voice-agent.service.ts#L1581)). It also leaves a
duplicate user message in `llmMessages`.

**T6 · No idle or silence handling** — P2 [FIXED 2026-10-03]
**Fix:** [idle-policy.ts](src/voice-agent/idle-policy.ts) plus `scheduleIdleCheck` in the voice
agent:
- **Defaults:** one reminder after 15 s of quiet, and a hang-up with a goodbye 60 s after the caller
  last spoke (or the agent's last real reply). Both are per-agent settings, 0 = off.
- **When the clock runs:** only after the caller can hear the agent, and never while the agent is
  speaking or a turn is processing. Caller words reset both clocks; reminders don't reset the
  hang-up clock.
- **Lines:** spoken like the greeting, so they're captioned and recorded in the transcript and LLM
  history. Built-in lines exist in English and Hindi, and can be overridden per agent.

Original issue: no reprompt and no hang-up, so a silent phone line held a concurrency slot (and
billed) until the 60-minute cap.

**T7 · Audio spoken during an STT reconnect is lost** — P2 [FIXED 2026-12-30]
`writeAudio` dropped every frame while the Deepgram socket wasn't OPEN. **Fix:** frames written
while it's down (or still connecting) go into `AudioReplayBuffer`, a ~2 s byte-capped FIFO
(`STT_REPLAY_BUFFER_MS`, sized from the sample rate, oldest dropped past the cap). The `open`
handler replays it in order before any new frame; connected behaviour is unchanged. The cap is
`ponytail:`-marked (replay goes out in one burst). *Not changed:* `pyai-stt.provider.ts` has its
own reconnect loop and still drops audio during it.

**T8 · Missing call-control features**: call transfer, DTMF, voicemail/IVR detection,
backchanneling, outbound calls, multi-agent handoff. See [docs/AUDIT.md](docs/AUDIT.md) §3. — P2 [OPEN]

## Reliability

**R1 · A MongoDB error in a fire-and-forget log write can crash the process** — P0 [FIXED 2026-09-23]
About ten `void this.callLogsService.appendLog(...)` calls had no `.catch`. On Node ≥15, an
unhandled rejection terminates the process, so one DB blip during an `stt_event` write would drop
**every live call** on the instance. **Fix:** `appendLog` never rejects. Failures are logged and
dropped ([call-logs.service.spec.ts](src/call-logs/call-logs.service.spec.ts)).

**R2 · A stalled LLM or TTS stream hangs the turn forever** — P1 [FIXED 2026-09-23]
`fetchWithRetry` clears its timeout once headers arrive, so a body that stopped sending tokens was
never aborted. **Fix:** `readWithIdleTimeout` (15 s of silence → cancel + reject) inside
`readBodyChunks` and `readSseLines`, which every streaming LLM and HTTP-TTS provider uses. A stalled
LLM now yields the fallback response, and a stalled TTS goes to the fallback chain. Cartesia has
its own 20 s cap.

**R3 · `/session/start` reports success before the agent has validated anything** — P1 [FIXED 2026-09-23 (backend); frontend part OPEN]
A missing provider key, the concurrency limit or a bad agent id failed only in the server log while
the browser joined an empty room. **Fix:** `VoiceAgentService.prepareSession` does all validation
without side effects, and `SessionService` awaits it before minting a token, so these come back as a
4xx with the reason, which the console already displays (e2e-tested). The same change moved the
concurrency `acquire` after `initCall` and made a failed room join run the full `stopSession`
teardown (the slot and call record used to leak). *Still open:* the voice console has no timeout if
the agent never joins for other reasons (LiveKit outage mid-bring-up).

**R4 · Deploys and crashes leave calls `in_progress` forever** — P1 [FIXED 2026-12-23]
**Fix (deploys):** `VoiceAgentService.beforeApplicationShutdown` publishes a notice to each caller
and ends every live call through `stopSession`, so records are finalized with an error reason before
Mongo disconnects. *Still open (crashes):* after a hard crash, call records stay `in_progress`. The
orphan sweeper archives *conversations* but not *call records*
([conversation-cleanup.service.ts:40](src/orchestration/conversation-cleanup.service.ts#L40)).
**Fix (crashes, 2026-12-23):** `CallLogsService.sweepStaleCalls` runs at boot (fire-and-forget, errors
caught and logged) and calls `CallLogsRepository.finalizeStaleInProgress` (Mongo + in-memory) to close
`in_progress` records created more than `MAX_CALL_DURATION_MS` + 5 min ago as `error` / `endedBy: error`,
with a reason in the call's errors. Calls this process is running are excluded, and the sweep is skipped
when `MAX_CALL_DURATION_MS=0`. A per-agent cap can only shorten the global one, so the global cap is a
safe bound. Not periodic: a crash is only repaired at the next boot.

**R5 · No LLM or STT fallback** — P1 [LLM FIXED 2026-09-25; STT OPEN]
**Fix (LLM):** `LlmService.generateWithFallback` retries on `LLM_FALLBACK_PROVIDER` when the agent's
LLM fails before its first token, with the same guards as TTS (no retry after output or an abort),
and publishes a console notice. Added alongside the OpenRouter provider, because free models 429 after
50 requests/day. Original issue:
TTS has a fallback chain ([tts-fallback.ts](src/voice-agent/tts-fallback.ts)). An LLM outage
speaks the fallback sentence every turn. An STT outage ends the call after 5 reconnects.

**R6 · A missing provider key produces fake output instead of an error** — P2 [FIXED 2026-12-25 for fallback chains]
Adapters return a canned transcript, a canned reply or silent audio when they have no key
([deepgram-stt.provider.ts:20-25](src/stt/providers/deepgram-stt.provider.ts#L20-L25),
[openai-llm.provider.ts:55-64](src/llm/providers/openai-llm.provider.ts#L55-L64)).
`assertProvidersConfigured` blocks the obvious case, but the fallback chain can still land on a
keyless provider and speak silence.
*Fixed 2026-12-25 (B4):* `canFallBackTo` now refuses any provider with neither a BYOK nor an operator key, so the TTS chain skips it (the LLM fallback already checked). The adapters' keyless canned output itself remains, but is no longer reachable through a fallback.

## Scalability

**S1 · Single-process only** — P1 [OPEN]
Live sessions, RTC connections, turn detection, latency, cost, recordings, the concurrency counter
and rate limits all live in process maps. Scaling out needs: (a) LiveKit webhooks routed to the
instance that owns the room, (b) shared concurrency and rate-limit counters (Redis), and
(c) ideally, moving the agent into LiveKit Agents workers dispatched per room. Deploys also drop
every live call (R4).

**S2 · Recordings buffer the whole call in RAM and write to local disk** — P1 [OPEN]
[recording.service.ts:63-92](src/recording/recording.service.ts#L63-L92). That's about 32 KB/s of
caller audio plus 48 KB/s of agent audio, up to ~290 MB for a 60-minute call, held until the call
ends and then mixed into one more buffer. Files go to `./recordings`
([:129](src/recording/recording.service.ts#L129)), which is lost on container restart and not shared
across replicas. LiveKit Egress to S3/GCS is the standard fix.

**S2b · Recordings overlapped the caller and the agent** — P1 [FIXED 2026-09-24]
Agent audio was recorded when it was *queued* to LiveKit, not when it *played*. TTS queues a whole
reply in a second or two, so (1) a barge-in's `clearQueue()` threw away unplayed audio but the
recording kept it, playing it over the caller's interruption on every barge-in; (2) a sentence
queued while an earlier one was still playing was written over that one's tail; and (3) the
caller's track started at 0 rather than when they joined. **Fix:**
[recording.service.ts](src/recording/recording.service.ts) now models the playback queue (a chunk
starts at `max(end of queued audio, now)`), and every queue clear goes through
`LivekitRtcService.clearQueue`, which truncates the recording at that instant. Caller audio is
anchored to arrival time, real gaps are kept as silence, and the mix sums instead of averaging (so
it's no longer at half volume). 6 regression tests. *Remaining:* echo in the caller's mic (speaker
playback without echo cancellation) still records the agent twice; a two-channel (stereo) file would
make that separable.

**S3 · No retention on `call_events`, `calls`, recordings** — P2 [OPEN]
About 20 event rows per turn, kept forever. No TTL index.

## Security and privacy

**X1 · DNS rebinding bypasses the custom-tool SSRF denylist** — P1 [FIXED 2026-10-04]
**Fix:** custom-tool and webhook requests go through an undici dispatcher whose DNS `lookup`
(`ssrfSafeLookup` in [custom-tool.util.ts](src/orchestration/tools/custom/custom-tool.util.ts))
refuses private and reserved addresses, so the address checked is the one the socket connects to.
With `CUSTOM_TOOL_ALLOWED_HOSTS` set, the allowlist alone decides (internal hosts may be listed).
Original issue: hostnames were checked, but the resolved IP wasn't pinned.

**X2 · Tokens and secrets** — P2 [PARTLY FIXED 2026-10-04]
**Fixed:** JWTs last 7 days (was 30) and carry the user's `tokenVersion`; logging out bumps it,
which revokes every token the user holds (the guard compares, with a 30 s per-process cache).
`JWT_SECRET` under 32 characters is refused in production.
**Open:** no refresh tokens; no password change exists yet (it should call `AuthService.logout`).
BYOK ciphertext has no AAD binding it to a user (docs/AUDIT.md P2-3, P2-4).

**X3 · Conversation state stores custom-tool secrets unmasked** — P2 [FIXED 2026-12-28]
**Fix:** `toolConfigs` is no longer a field of `ConversationEntity` and the Mongo repository neither
writes it (create / merge / save) nor reads it from stored docs
([mongo-conversation-state.repository.ts](src/persistence/mongo/mongo-conversation-state.repository.ts)).
Nothing needed it back: `voice-agent.service` passes `agentConfig.toolConfigs` every turn and
`ConversationStateService.getOrCreate` sets it on the live state (now also on the first load, where
the repository returns a state without it). The in-memory repository still holds it in memory.
*Existing data:* `conversations` docs written before this fix may still carry `toolConfigs`; they are
ignored on read but not scrubbed. `db.conversations.updateMany({}, {$unset: {toolConfigs: ""}})`
removes them. Original issue: `toolConfigs` was persisted on `conversations`.

**X4 · Legacy `POST /voice-agent/start` accepts any room name and a raw config** — P2 [FIXED 2026-09-23]
**Fix:** `VoiceAgentController` (both `POST /voice-agent/start` and `GET /voice-agent/session/:room`)
deleted, along with `StartVoiceAgentDto` and `getSessionWithLogs`. Neither the web app, the scripts
nor the tests called them. Original issue:
[voice-agent.controller.ts:13-25](src/voice-agent/voice-agent.controller.ts#L13-L25). An
authenticated user can start an agent in a room the server didn't name (for example a SIP `call-*`
room), with every registered tool enabled (no `agentId` → `enabledTools` undefined → all tools).
The web app doesn't use it. Delete it.

**X5 · PII in logs, no redaction or retention controls** — P2 [OPEN]
Caller utterances and replies are logged at `info` level
([voice-agent.service.ts:1719](src/voice-agent/voice-agent.service.ts#L1719),
[orchestrator.service.ts:88](src/orchestration/orchestrator.service.ts#L88)). There's no PII
scrubbing and no per-agent retention setting.

**X6 · No `helmet`/CORS policy on the API, no security headers on the Next app** — P2 [FIXED 2026-10-04]
**Fix:** [deploy/Caddyfile](deploy/Caddyfile) sets HSTS, nosniff, `X-Frame-Options: DENY`,
`frame-ancestors 'none'`, Referrer-Policy and Permissions-Policy on every response, and strips
`X-Powered-By`/`Server`. CORS needs nothing: Nest sends no CORS headers without `enableCors()`.
**Open:** no full Content-Security-Policy (Next inline scripts need a nonce setup), and headers
apply only behind Caddy, not to `npm run dev`.

**X7 · Mature content mode has no real age verification** — P1 before any public use [OPEN]
The per-agent "Mature content (18+)" switch ([mature-content.ts](src/orchestration/mature-content.ts))
adds an operator content policy to the prompt. Two limits are enforced server-side: a caller who
*says* they are under 18 locks the call to friendly-only, and replies mentioning minors are blocked.
Both are English/Hinglish phrase patterns. They catch what's said, not who's calling, and they
over-block innocent mentions ("my kids") on mature agents. Before real users: verified 18+ accounts
(not a checkbox), a policy classifier for the hard limits (e.g. `nemotron-3.5-content-safety` with a
custom policy), a model whose provider terms allow adult content, no free OpenRouter endpoints
(they may log prompts), and strict retention on these calls' recordings and transcripts. Only the
agent owner can enable it; per-call overrides and ad-hoc sessions can't.
*2026-12-29:* off server-wide unless `MATURE_CONTENT_ENABLED=true`, so a public deployment doesn't
offer it. The limits above still apply wherever it is switched on.

**X8 · Any user could buy phone numbers on the operator's Twilio account** — P1 [PARTLY FIXED 2026-12-29]
Purchases are now capped per account by `TWILIO_MAX_NUMBERS_PER_ACCOUNT`, default 0. Still open:
assigning a number to an agent only checks that it isn't in use, not that the user was given it. So
someone who knows an unassigned number on the account can claim it. Assign numbers promptly.

## Safety and prompt quality

**Q1 · Every agent's system prompt tells the LLM to call `get_user_details`** — P1 [FIXED 2026-09-23]
A hard-coded rule for the demo tool, added whether or not the tool was enabled. **Fix:** removed.
The tool's own description says when to use it. **Fix:** removed.
The tool's own description already says when to use it.

**Q2 · Guardrails don't apply to streamed replies** — P1 [FIXED 2026-09-23, rule tier]
**Fix:** `GuardrailService.checkRules` (synchronous: disallowed topics + jailbreak patterns) runs on
every streamed sentence before TTS. On a hit, streaming stops, and the refusal line is queued after
the sentences that already passed. The 500-character cap is enforced at sentence boundaries too.
*Still not per-sentence:* the LLM advice classifier (too slow to run per sentence), which only
applies to non-streamed (tool) replies. Original issue:
Plain replies are spoken sentence by sentence as the LLM streams
([voice-agent.service.ts:1946](src/voice-agent/voice-agent.service.ts#L1946)). The guardrail check
([orchestrator.service.ts:298](src/orchestration/orchestrator.service.ts#L298)) runs on the full
text **after** those sentences have been spoken, so disallowed topics, jailbreak patterns and the
500-character cap only apply to tool turns. Only a leading `{`/`[` suppresses streaming. The fix is
to run the cheap rule tier per sentence before `speakChunk`.

**Q5 · The greeting was missing from the transcript and from the LLM's history** — P1 [FIXED 2026-09-24]
The call-logs transcript is `conversations.transcriptHistory`, which only orchestrator turns wrote.
The greeting is spoken outside any turn, so every transcript opened on the caller's first line, and
the LLM never saw that it had already greeted (so it could greet again). **Fix:**
`OrchestratorService.recordAgentUtterance` appends it (turnIndex 0, excluded from turn numbering)
once its audio starts. It runs through the same per-call chain as turns, so it lands before the
caller's first turn. The Claude provider anchors a history that opens on an assistant message with a
neutral user turn.

**Q3 · A live prompt edit drops the language instruction** — P2 [FIXED 2026-12-23]
`startSession` appends "Always reply in <language>" to the prompt
([voice-agent.service.ts:272-275](src/voice-agent/voice-agent.service.ts#L272-L275)).
`updateSystemPrompt` replaces the whole prompt ([:610](src/voice-agent/voice-agent.service.ts#L610)).
**Fix:** both paths now go through `withReplyLanguage` ([prompt-language.ts](src/voice-agent/prompt-language.ts)),
which appends the instruction idempotently, so a live edit keeps it and editing twice (or
round-tripping the effective prompt) never stacks it. Pinned by a scenario in
`voice-agent.service.spec.ts`.

**Q4 · Post-call analysis is only a summary plus 3-way sentiment** — P2 [PARTLY FIXED 2026-10-03]
**Fix (custom extraction):** agents define up to 10 `analysisFields` (text, yes/no, number or
choice, plus an instruction). They're requested in the same post-call LLM call and coerced to their
type in [analysis-fields.ts](src/call-logs/analysis-fields.ts): answers that don't fit are stored as
null. They're kept in `call.analysis.fields` and shown on the call page. *Still open:* success
criteria, and evals or a simulation harness.

## Observability and operations

**O1 · No health or readiness endpoint** — P1 [FIXED 2026-09-23]
**Fix:** `GET /health` (liveness) and `GET /health/ready` (503 unless MongoDB is connected). Both
are public and unthrottled ([health.controller.ts](src/health.controller.ts), e2e-tested).

**O2 · No metrics, tracing or error tracking** — P2 [OPEN]
Logs are unstructured Nest logger lines. There's no Prometheus/OTel/Sentry, no per-stage latency
histograms, and errors are free text (docs/AUDIT.md P2-10).

**O3 · The latency metric flatters the numbers** — P2 [FIXED 2026-09-24 for Deepgram]
**Fix:** Deepgram's `speech_end` now carries `speechEndedAtMs`: audio streamed on the socket minus
the last word's end timestamp, subtracted from the arrival time. `user_speech_end` is recorded at
that moment, so **STT latency** (previously always 0 ms, because both timestamps came from one
message) is now the real endpointing + recognition delay, and **end to end** includes it. PyAI STT
reports no word timings and still reads 0. The end point is still "audio handed to LiveKit", not
"heard". Original issue:
`totalResponseLatencyMs` starts when `speech_final` arrives (already ≥200 ms after the caller
stopped) and ends when audio is handed to LiveKit, not when it's heard. See ARCHITECTURE §6.

## Testing and delivery

**D1 · The call pipeline has no tests**: `voice-agent.service.ts` (≈2.1k lines), `livekit-rtc.service.ts`,
`agents.service.ts` and auth are at 0% coverage — P1 [PARTLY FIXED 2026-09-27].
**Fix:** [voice-agent.service.spec.ts](src/voice-agent/voice-agent.service.spec.ts) drives the real
service with faked network edges (STT, TTS, LiveKit, orchestrator, call logs) and real pure
collaborators, on Jest fake timers. It covers the greeting, single caption line per reply,
mid-sentence pause (hold and carry-over), speculative cancel, barge-in heard-text, `end_call`
playback wait, the mature under-18 lock and emoji stripping. It was mutation-checked: reverting the
caption and committed-cancel fixes fails exactly those tests. **Add a case here with every pipeline
change.** *Still at 0%:* `livekit-rtc.service.ts`, `agents.service.ts`, auth.

**D2 · Lint backlog**: about 640 ESLint problems. CI runs lint in report-only mode (`|| true`) — P2 [OPEN].

**D3 · No container or deploy artifacts** — P1 [FIXED 2026-12-29]
Both images, a compose file with automatic HTTPS, a guide ([docs/DEPLOY.md](docs/DEPLOY.md)) and a
backup script ([deploy/backup.sh](deploy/backup.sh)). *Not done yet:* a real deployment. No Docker
daemon was available, so the script was only run against a stand-in for `docker`.

**D4 · Dead configuration**: `LIVEKIT_WEBHOOK_SECRET`, `LIVEKIT_SIP_ENABLED`,
`LIVEKIT_SIP_DISPATCH_RULE_ID` and `LIVEKIT_SIP_PHONE_NUMBER_MAP` are read but never affect behaviour
(docs/CONFIGURATION.md) — P2 [OPEN].
