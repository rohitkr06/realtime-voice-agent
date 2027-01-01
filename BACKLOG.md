# Backlog

Prioritized. The Planner takes the top **unblocked** item each cycle: broken things first, then
regressions, then the rest. IDs in brackets point at [KNOWN_ISSUES.md](KNOWN_ISSUES.md).
Every task ships with tests. "Gate" means `node scripts/metrics.mjs --gate` passes and the
Reviewer approved.

Status: `todo` · `in-progress` · `blocked (reason)` · `needs-decision` · `done <date>`

---

## Now

### B1 · The pipeline test suite fails to load about 1 run in 3: broken · done 2026-12-21
`voice-agent.service.spec.ts` sometimes dies with "Cannot find native binding" from
`@livekit/rtc-ffi-bindings` when Jest runs suites in parallel workers (1 of 9 full runs on
2026-12-19; passes alone and in the other runs). The spec fakes LiveKit completely, but
importing `voice-agent.service.ts` imports `livekit-rtc.service.ts`, which loads the native module.
- **AC:** unit tests never load the native binding (e.g. a `moduleNameMapper` stub for
  `@livekit/rtc-node` in the *unit* Jest config only; e2e keeps the real one). 5 consecutive
  `npx jest --coverage` runs green. No test removed or skipped, same test count.
- **Test plan:** run the full suite with coverage 5×; confirm `voice-agent.service.spec.ts` still
  drives the real service.

### B2 · Stale `in_progress` call records after a crash [R4] · done
- **AC:** on boot, calls still `in_progress` and older than `MAX_CALL_DURATION_MS` (+ margin) are
  finalized as `error` with a reason, in both repositories (Mongo + in-memory). Live calls of the
  current process are never touched. KNOWN_ISSUES R4 and ROADMAP #15 updated.
- **Test plan:** unit test on the sweep (old call closed, recent call kept, other statuses kept);
  repository method tested against the in-memory implementation.

### B3 · A live prompt edit drops the language instruction [Q3] · FIXED 2026-12-23
`updateSystemPrompt` replaces the prompt that `startSession` had appended "Always reply in
<language>" to.
- **AC:** after `PATCH /session/:room/prompt`, the next turn's system prompt still carries the
  agent's language instruction; editing twice doesn't stack it.
- **Test plan:** scenario in `voice-agent.service.spec.ts` (start in Hindi, edit prompt, check the
  next turn's input).

### B4 · A fallback chain can land on a provider with no key and speak silence [R6] · FIXED 2026-12-25
- **AC:** the TTS fallback chain (and the LLM fallback) skips providers with no key available to
  this call (platform or BYOK). If none is left, it fails the same way as today's "no provider".
- **Test plan:** `tts-fallback.spec.ts` cases (keyless provider skipped; all keyless → error);
  `llm.service.spec.ts` same for the LLM fallback.

### B5 · Custom-tool secrets persisted unmasked on `conversations` [X3] · FIXED 2026-12-28 (PR from auto/20261228-10-toolconfigs-secrets)
- **AC:** first confirm whether anything reads `toolConfigs` back from persisted state (a live
  call keeps state in memory). If nothing does, stop persisting it; if something does, persist it
  with header values masked and re-resolve them from `agent_tools` on load. Both repositories.
- **Test plan:** repository/unit test that a saved state contains no header secret; e2e
  conversation still passes with a custom tool configured.

### B17 · Daily real-provider smoke check · built 2026-12-28 (PR from auto/20261228-18-next; needs keys in the cloud env to make real calls)
Fakes can't catch a provider changing its API or a key running out. Owner approved the minimum
real calls (D-010).
- **AC:** `scripts/provider-smoke.mjs` makes one short request per configured provider (STT: a
  ~1 s committed WAV fixture; LLM: one tiny completion, a few output tokens; TTS: one short
  sentence) using only the keys in the environment. Providers with no key are reported as
  "skipped: no key", not failed, and make no call. Out-of-credit / over-quota answers (for
  example OpenAI 429 `insufficient_quota`) are reported distinctly as `OUT OF CREDIT: <provider>`.
  Prints a one-line result per provider; never prints a key. Not part of `jest` or the gate.
- **Test plan:** a unit test for the result classifier (ok / no key / out of credit / other
  error) with canned responses; one manual run without keys shows every provider skipped.

### B6 · Guardrail LLM classifier has no timeout [L5] · FIXED 2026-12-29
- **AC:** the classifier call has its own timeout (proposed 1500 ms) and uses the call's BYOK key
  when present. On timeout it fails closed: the refusal line is spoken (owner decision, D-010).
- **Test plan:** `guardrail.service.spec.ts`: slow classifier → timeout path; BYOK key passed.

## Next

### B7 · Tests for tenant scoping in `agents.service.ts` [D1] · done 2026-12-29 (PR from auto/20261229-20-agents-tenant-tests; coverage 82% lines)
Currently near 0% covered; it is the gate for every cross-tenant read and write.
- **AC:** unit tests prove another owner's agent gives 404 (never 403) on get/update/delete/
  resolveForSession/phone lookup. Coverage of the file > 70%.

### B8 · STT reconnect loses the audio spoken during the reconnect [T7] · done 2026-12-30 (PR from auto/20261230-10-cycle; pyai provider not covered)
- **AC:** a small ring buffer (≈2 s) of caller audio is replayed after Deepgram reconnects.
  Memory bounded. Marked with a `ponytail:` ceiling if it stays in-process.
- **Test plan:** `deepgram-stt.provider.spec.ts`: drop the socket mid-stream, assert buffered
  frames are sent first after reconnect.

### B9 · `livekit-rtc.service.ts` invariants untested [D1] · done 2026-12-30 (PR from auto/20261230-20-livekit-tests; 11 tests)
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

### B13 · Web dashboard test runner · todo
Owner approved Vitest (D-010).
- **AC:** Vitest as a `web/` devDependency, `npm test` in `web/`, one real test of existing
  logic (e.g. a store or a formatter), and a `npx vitest run` step in CI's frontend job.

### B14 · Voice console timeout when the agent never joins [R3 frontend] · blocked (B13)

### B18 · Barge-in under noise and echo: tests first [T1] · todo
Barge-in stays off by default (D-010) until these exist. Then ask the owner again about B15.
- **AC:** scenarios in `voice-agent.service.spec.ts` with `BARGE_IN_ENABLED` on: background
  noise interims and the agent's own echo transcribed back must not interrupt; a real caller
  sentence must. No default changes.

### B19 · `getEnabledToolConfig` returns null (not 404) for another owner · done 2027-01-01 (PR from auto/20270101-14-tool-config-404)
Found by B7 (Improver proposal). No leak: the repository is owner-scoped. Check the caller, then
make it 404 like the other methods, or document why not. Also note in ARCHITECTURE.md that
`findByPhoneNumber` is deliberately global (inbound routing) and must never be reachable from
tenant-facing endpoints.

## Decided, not scheduled

- **B15 · Barge-in on by default [T1]:** stays off (D-010). Revisit after B18.
- **B16 · Retention / TTL on `call_events`, `calls`, recordings [S3]:** keep everything for now
  (D-010). Revisit before real customers.

## Blocked / needs your decision

- **Architectural (proposal only, never autonomous):** recordings to S3 via LiveKit Egress [S2],
  agent runtime out of the API process [S1], semantic turn detection [L3], pooled Cartesia
  socket [L2].
