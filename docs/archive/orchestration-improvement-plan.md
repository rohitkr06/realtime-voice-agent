# Voice Agent Orchestration Improvement Plan

Comparison of this codebase against [dograh-hq/dograh](https://github.com/dograh-hq/dograh) (FastAPI backend) and its [pipecat](https://github.com/dograh-hq/pipecat) submodule (the orchestration framework dograh is built on). All citations are real `file:line` references from both repos as read on 2026-09-14.

## Gap 1: Turn-completion detection is a flat timer; theirs is a pluggable strategy chain with a real ML model

**Current**: `src/voice-agent/turn-detection.service.ts:1-130`. A single `TurnDetectionService` hardcodes one algorithm: wait `turnSilenceMs` (default 1200ms, `src/voice-agent/voice-agent.service.ts:79`) after a `final` STT event, collapsed to 250ms if the provider also confirms `speech_end` (`turn-detection.service.ts:65-77`). There is exactly one strategy, baked into one class.

**Reference**: `pipecat/src/pipecat/turns/user_turn_strategies.py:29-53` defines *pluggable* start/stop strategy lists (`UserTurnStrategies.start`/`.stop`), each a swappable object implementing `BaseUserTurnStartStrategy`/`BaseUserTurnStopStrategy` (`pipecat/src/pipecat/turns/user_start/`, `pipecat/src/pipecat/turns/user_stop/` — 6 start strategies, 8 stop strategies as separate files). The default stop strategy isn't a timer at all — it's `TurnAnalyzerUserTurnStopStrategy(turn_analyzer=LocalSmartTurnAnalyzerV3())` (`user_turn_strategies.py:51`), a locally-run ONNX model (`pipecat/src/pipecat/audio/turn/smart_turn/data/smart-turn-v3.2-cpu.onnx`) that predicts semantic turn-completion from the actual audio+text, not silence duration. `pipecat/src/pipecat/turns/user_turn_controller.py:38-468` is the shared state machine every strategy plugs into — it distinguishes "inference triggered" (fire speculative work) from "turn stopped" (finalize), and never finalizes while `_user_speaking` is true (`user_turn_controller.py:436-437`) even if a stop strategy fires late.

**Why better**: A silence timer can't tell "the user is done" from "the user paused mid-sentence." A trained turn-completion model reasons about prosody and semantic completeness, and the strategy pattern means different detectors can run per provider/language without touching the state machine.

## Gap 2: No audio-level noise suppression before STT — the direct cause of the "hearing words in noise" report

**Current**: Nothing. Audio goes straight from the LiveKit track to `SttStreamHandle.writeAudio()` (`src/stt/providers/deepgram-stt.provider.ts:208-216`, `src/stt/providers/pyai-stt.provider.ts`).

**Reference**: `pipecat/src/pipecat/audio/filters/rnnoise_filter.py`, `krisp_viva_filter.py`, `koala_filter.py`, `aic_filter.py` — DSP/ML noise-suppression filters applied to the input track before STT. `pipecat/src/pipecat/audio/vad/silero.py` runs a real VAD model (`vad/data/silero_vad.onnx`) decoupled from whatever the STT provider's own endpointing decides.

**Why better**: right now "is this noise or speech" is decided entirely by the STT provider's own model. A pre-STT noise gate means a provider's aggressive VAD stops mattering as much.

## Gap 3: Interruption is manual per-call-site `AbortSignal` threading; theirs is a framework primitive, and they have speculative execution we don't

**Current**: `src/voice-agent/voice-agent.service.ts` — `ActiveSessionContext.currentTurnAbort` threaded by hand through every call site.

**Reference**: `pipecat/src/pipecat/frames/frames.py:1191` — `InterruptionFrame(SystemFrame)` bypasses the normal per-processor queue; every processor reacts as a framework guarantee. `pipecat/src/pipecat/turns/user_turn_strategies.py:168-221` (`EagerUserTurnStrategies`) + `pipecat/src/pipecat/turns/speculation_gate.py` implement real speculative execution: the LLM starts generating before the turn is confirmed finished, discarded only if the user keeps talking or the committed transcript doesn't match the prediction.

**Why better**: framework-level cancellation means a new pipeline stage gets interruption for free. Speculative execution is a genuine latency win we don't attempt — we only ever cancel work triggered late, never start work early.

## Gap 4: No concurrency/capacity governance

**Current**: `src/voice-agent/voice-agent.service.ts:86` — `private readonly sessions = new Map<string, ActiveSessionContext>();`. No limit, no check, no metric.

**Reference**: `api/services/call_concurrency/service.py:83-163` (`acquire_org_slot`) + `api/services/call_concurrency/rate_limiter.py:131-233` — a Redis Lua script atomically checks/increments a per-organization concurrent-call counter with stale-slot recovery, mirrored into a fleet-wide autoscaling metric.

**Why better**: real production infrastructure for "don't let one tenant's traffic spike take the platform down." We have none.

## Gap 5: Ad hoc error handling; theirs classifies every provider failure by fault-owner consistently

**Current**: Each provider file does its own thing — generic `BadRequestException` (`voice-agent.service.ts:472-489`) or per-file `logger.warn`/`throw` with no shared taxonomy.

**Reference**: `api/services/pipecat/service_factory.py:102-150` (`_report_service_factory_failures`) wraps every `create_*_service` factory, tagging `error_owner = "operator" if provider == "dograh" else "user"` (`service_factory.py:124-127`).

**Why better**: on a BYOK platform, "your key is invalid" and "our infra broke" need to surface completely differently — one decorator makes that impossible to forget when a new provider is added.

## Gap 6: Turn-state resets are implicit; theirs are an explicit per-strategy lifecycle contract

**Current**: `turn-detection.service.ts` tracks three parallel `Map`s, cleared manually at several call sites.

**Reference**: `pipecat/src/pipecat/turns/user_turn_controller.py:379-452` calls `handle_user_turn_started()`/`handle_user_turn_stopped()` on every registered strategy unconditionally — each strategy owns resetting its own state on a guaranteed lifecycle event.

**Why better**: this is what makes their strategy list actually pluggable — a new strategy can't forget to clear state a *different* strategy manages.

---

# Phased Plan

**Sequencing**: 1 and 2 are independent; 3 unlocks 4; 5 and 6 are independent; 7 is continuous, starting in phase 1.

### Phase 1 — Pre-STT noise gate
Files: `src/livekit/audio-filter.service.ts` (new). Real DSP noise suppression (RNNoise) applied to every inbound PCM chunk before any STT provider sees it. Metric: rate of STT finals that are a single filler token, before/after.

### Phase 2 — Decouple VAD from the STT provider
Files: `src/voice-agent/vad.service.ts` (new). A VAD signal independent of the STT provider's own endpointing gates `speech_start`. Metric: false-positive turn rate.

### Phase 3 — Strategy interface for turn detection
Files: `src/voice-agent/turn-detection.service.ts` (refactor into a dispatcher), `src/voice-agent/turn-strategies/*` (new). Pure extraction, zero behavior change, verified by the existing spec suite passing unchanged. Prerequisite for Phase 4.

### Phase 4 — Speculative/eager LLM invocation
Files: `voice-agent.service.ts`, `orchestration/orchestrator.service.ts`. On a high-confidence "inference triggered" signal (before the turn is fully finalized), start the LLM turn immediately; hold the response unspoken; discard and redo if the committed transcript changes before the real turn-stop fires. Metric: time-to-first-audio-byte on the matched-eager-path case.

### Phase 5 — Per-owner concurrency governance
Files: `src/voice-agent/session-concurrency.service.ts` (new). In-memory bounded counter per owner (correct for our single-process deployment; same seam as dograh's Redis version if we ever go multi-process). Metric: rejections logged with owner + count, zero false rejections in testing.

### Phase 6 — Error-owner classification
Files: `src/common/utils/classify-provider-error.ts` (new), applied at each provider's error paths. Classifies a thrown error as `operator`-owned vs `user`(BYOK)-owned, reusing the same key-resolution branch `assertProvidersConfigured` already has. Metric: every provider error carries an `errorOwner` field.

### Phase 7 — Observability
Files: `src/performance/performance.service.ts`. New milestones (`vad_speech_detected`, `turn_inference_triggered`, `concurrency_rejected`) so every phase above has a real before/after number. Starts alongside Phase 1.

---

## Implementation note

Introducing a second Python/pipecat service was considered and **deliberately not done**: it would mean standing up a second runtime, a second deployment target, and an inter-service protocol between it and the NestJS orchestrator — a multi-week rewrite, not an incremental improvement, and every capability that made pipecat compelling above (RNNoise, Silero VAD, a pluggable strategy interface, speculative execution, concurrency governance) is achievable natively in this Node/TypeScript codebase using the same underlying libraries pipecat itself wraps.

**Shipped this pass:**
- **Phase 5 — concurrency governance**: `src/voice-agent/session-concurrency.service.ts` (in-memory per-owner slot counter, `MAX_SESSIONS_PER_OWNER` env, default 10), wired into `voice-agent.service.ts`'s `startSession`/`stopSession`.
- **Phase 6 — error-owner classification (TTS only)**: `src/common/utils/classify-provider-error.ts`, wired into `tts.service.ts`'s `synthesizeSpeech`. Tags a thrown error `user`-owned when the call used a caller BYOK key, `operator`-owned otherwise. Not yet applied to STT (its errors surface async via `onFatalError` on a long-lived stream handle, not a single rejected promise — needs a different wiring shape) or to the LLM providers — both are direct follow-ups using the same utility.
- **Phase 1 — pre-STT noise gate (revised approach)**: `src/voice-agent/audio-gate.service.ts`, wired into the single inbound-PCM call site (`voice-agent.service.ts`, the `sttStream.writeAudio(pcm)` callback passed to `livekitRtcService.connectAgent`). Deliberately **not** RNNoise: the standard RNNoise C API is hardwired to 48kHz/480-sample float32 frames, and this call's STT audio path is 16kHz PCM16 end to end (`STT_AUDIO_SAMPLE_RATE` in `livekit-rtc.service.ts`) — using it would mean resampling every chunk 16k→48k→16k twice per frame for a call whose only symptom so far is "quiet background noise gets transcribed as words," which an amplitude gate solves directly without a new WASM dependency or resampling code. Implementation: adaptive RMS noise-floor tracking (EMA, updated only on frames currently gated closed, so speech never teaches the gate that loud is the new normal) with open/close hysteresis (3.0x/1.8x the floor) and a 200ms hangover so trailing consonants aren't clipped. Env-flagged off by default (`NOISE_GATE_ENABLED=true` to turn on), per the original plan's rollout note. If false-negative gating (real speech getting gated out) proves to be a problem in practice, the documented upgrade path is still RNNoise/Silero — this ships the cheaper thing first and only pays for the ML model if the simple gate isn't enough.
- **Phase 3 — turn-detection strategy interface**: `src/voice-agent/turn-strategies/{types,silence-timeout.strategy,provider-endpointing.strategy}.ts` (new), `turn-detection.service.ts` refactored into a dispatcher over a `TurnStopStrategy[]`. Pure extraction — all 5 pre-existing spec cases pass unchanged with no assertion changes, confirming zero behavior regression. Transcript aggregation (committed/interim maps) and the single per-call completion timer stayed centralized in `TurnDetectionService` rather than being split per-strategy: the fast-confirm strategy's whole job is *shortening the silence-timeout strategy's pending wait*, so a shared scheduler each strategy can `schedule()`/`cancel()`/`isPending()` against is the honest model of that coupling, not two fully isolated strategies. Added a second hook, `triggerInference`, that `ProviderEndpointingStrategy` calls the instant it collapses the wait — this is what Phase 4 hangs off.
- **Phase 4 — speculative/eager LLM invocation**: `voice-agent.service.ts` — new `triggerSpeculativeTurn` fires on `triggerInference`, grabs the currently-committed transcript (`turnDetectionService.getPendingTranscript`), and starts the *real* turn pipeline immediately via a new shared `runUserTurn` helper (extracted from the near-identical duplicated try/catch/finally block that used to live separately in `onUserTurnComplete` and `submitTextTurn` — now all three call sites share it). When the real turn-complete decision arrives ~250ms later: if its transcript matches what the speculative run already started with, `onUserTurnComplete` returns immediately and lets the in-flight run finish — no second pipeline run, no restart. If it doesn't match, the existing "new turn while processing" path (bump `responseGenerationId`, abort `currentTurnAbort`) fires exactly as it already does for any superseded turn — the mismatch-abort case needed zero new code, because a wrong speculative guess *is* just an ordinary superseded turn from the existing cancellation infrastructure's point of view.

  **Known limitation vs. the reference design**: pipecat's `EagerUserTurnStrategies` holds the speculative response *unspoken* until the turn is confirmed, and only then plays it. This implementation does not hold — `runUserTurn` reuses the existing sentence-chunked streaming pipeline as-is, so if a wrong guess's audio starts publishing before the 250ms buffer proves it wrong, the abort still cancels the LLM/TTS work but the caller may hear a fragment of the wrong reply first. In practice this is rare (LLM-first-token latency is typically well over 250ms), and the win — starting the entire pipeline ~250ms earlier on the common case where the guess is right — is real, but this is a real trade-off, not a hidden one. Buffering audio until confirmed would close this gap; not built here (would mean changing how `speakToRoom`/TTS dispatch publishes chunks, a larger and separable change).

**Scoped but not implemented this pass** (each needs a new runtime/ML dependency (ONNX model + `onnxruntime-node` for Silero VAD) that warrants its own reviewed PR):
- Phase 2 — decoupled VAD
- Phase 7 — new observability milestones beyond `turn_inference_triggered` (added this pass, raw timestamp only — no derived latency metric wired into `calculateLatency` yet)
