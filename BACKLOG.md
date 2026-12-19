# Backlog

Prioritized. The Planner takes the top **unblocked** item each cycle: broken things first, then
regressions, then the rest. IDs in brackets point at [KNOWN_ISSUES.md](KNOWN_ISSUES.md).
Every task ships with tests. "Gate" means `node scripts/metrics.mjs --gate` passes and the
Reviewer approved.

Status: `todo` · `in-progress` · `blocked (reason)` · `needs-decision` · `done <date>`

---

## Now

### B1 · The pipeline test suite fails to load about 1 run in 3: broken · todo
`voice-agent.service.spec.ts` sometimes dies with "Cannot find native binding" from
`@livekit/rtc-ffi-bindings` when Jest runs suites in parallel workers (1 of 9 full runs on
2026-12-19; passes alone and in the other runs). The spec fakes LiveKit completely, but
importing `voice-agent.service.ts` imports `livekit-rtc.service.ts`, which loads the native module.
- **AC:** unit tests never load the native binding (e.g. a `moduleNameMapper` stub for
  `@livekit/rtc-node` in the *unit* Jest config only; e2e keeps the real one). 5 consecutive
  `npx jest --coverage` runs green. No test removed or skipped, same test count.
- **Test plan:** run the full suite with coverage 5×; confirm `voice-agent.service.spec.ts` still
  drives the real service.

### B2 · Stale `in_progress` call records after a crash [R4] · todo
- **AC:** on boot, calls still `in_progress` and older than `MAX_CALL_DURATION_MS` (+ margin) are
  finalized as `error` with a reason, in both repositories (Mongo + in-memory). Live calls of the
  current process are never touched. KNOWN_ISSUES R4 and ROADMAP #15 updated.
- **Test plan:** unit test on the sweep (old call closed, recent call kept, other statuses kept);
  repository method tested against the in-memory implementation.

### B3 · A live prompt edit drops the language instruction [Q3] · todo
`updateSystemPrompt` replaces the prompt that `startSession` had appended "Always reply in
<language>" to.
- **AC:** after `PATCH /session/:room/prompt`, the next turn's system prompt still carries the
  agent's language instruction; editing twice doesn't stack it.
- **Test plan:** scenario in `voice-agent.service.spec.ts` (start in Hindi, edit prompt, check the
  next turn's input).

### B4 · A fallback chain can land on a provider with no key and speak silence [R6] · todo
- **AC:** the TTS fallback chain (and the LLM fallback) skips providers with no key available to
  this call (platform or BYOK). If none is left, it fails the same way as today's "no provider".
- **Test plan:** `tts-fallback.spec.ts` cases (keyless provider skipped; all keyless → error);
  `llm.service.spec.ts` same for the LLM fallback.

### B5 · Custom-tool secrets persisted unmasked on `conversations` [X3] · todo
- **AC:** first confirm whether anything reads `toolConfigs` back from persisted state (a live
  call keeps state in memory). If nothing does, stop persisting it; if something does, persist it
  with header values masked and re-resolve them from `agent_tools` on load. Both repositories.
- **Test plan:** repository/unit test that a saved state contains no header secret; e2e
  conversation still passes with a custom tool configured.

### B6 · Guardrail LLM classifier has no timeout [L5] · needs-decision
- **AC:** the classifier call has its own timeout (proposed 1500 ms) and uses the call's BYOK key
  when present. **Decision needed:** on timeout, speak the reply (fail-open, the rule tier already
  ran) or the refusal line (fail-closed)? Default if no answer: fail-closed, the safer option.
- **Test plan:** `guardrail.service.spec.ts`: slow classifier → timeout path; BYOK key passed.

## Next

### B7 · Tests for tenant scoping in `agents.service.ts` [D1] · todo
Currently near 0% covered; it is the gate for every cross-tenant read and write.
- **AC:** unit tests prove another owner's agent gives 404 (never 403) on get/update/delete/
  resolveForSession/phone lookup. Coverage of the file > 70%.

### B8 · STT reconnect loses the audio spoken during the reconnect [T7] · todo
- **AC:** a small ring buffer (≈2 s) of caller audio is replayed after Deepgram reconnects.
  Memory bounded. Marked with a `ponytail:` ceiling if it stays in-process.
- **Test plan:** `deepgram-stt.provider.spec.ts`: drop the socket mid-stream, assert buffered
  frames are sent first after reconnect.

### B9 · `livekit-rtc.service.ts` invariants untested [D1] · todo
- **AC:** tests (native module stubbed) for `clearQueue` truncating the recording, and for the
  queue/playback-end accounting `enqueuePcm` reports.

### B10 · Lint backlog: 1,073 errors, rising (KNOWN_ISSUES says ~640) [D2] · todo
The gate now blocks any *increase*. Reduce it a directory at a time in mechanical,
formatting-only commits (prettier), never mixed with behaviour changes.
- **AC per cycle:** one directory formatted, lint errors down, no behaviour change (all tests
  green, diff is whitespace-only per `git diff -w`).

### B11 · Residual: every LiveKit webhook loads the full call + events [L1 residual] · todo
- **AC:** `routeWebhookEvent` reads only the call's header fields (no event rows). Test on the
  repository call used.

### B12 · Dead configuration [D4] · todo
- **AC:** `LIVEKIT_WEBHOOK_SECRET`, `LIVEKIT_SIP_ENABLED`, `LIVEKIT_SIP_DISPATCH_RULE_ID`,
  `LIVEKIT_SIP_PHONE_NUMBER_MAP` either removed from config/docs/.env.example or wired up.
  Removal only if nothing reads them.

## Blocked / needs your decision

- **B13 · Web dashboard has no tests at all.** Adding a runner (Vitest or Playwright) is a new
  dependency: needs your OK. Until then web changes are gated only by `tsc`, `next lint` and
  `next build`, so the Planner avoids web feature work. **needs-decision**
- **B14 · Voice console timeout when the agent never joins [R3 frontend]** (web). Blocked on B13.
- **B15 · Barge-in on by default [T1].** Product decision (your deployment already sets it).
  **needs-decision**
- **B16 · Retention / TTL on `call_events`, `calls`, recordings [S3].** Deletes data: needs
  your approval and a retention period. **needs-decision**
- **Architectural (proposal only, never autonomous):** recordings to S3 via LiveKit Egress [S2],
  agent runtime out of the API process [S1], semantic turn detection [L3], pooled Cartesia
  socket [L2].
