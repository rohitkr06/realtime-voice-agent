# Autopilot Progress

## Completed

### Call Lifecycle Fix
- `participant_left` webhook now calls `stopSession('participant')` — calls no longer stick as `in_progress` after user disconnects. Previously relied solely on `room_finished` (5-min LiveKit timeout).

### Config Fixes
- **Barge-in default**: now `=== 'true'` (opt-in, default OFF). Original autopilot flip to default-ON was reverted — background noise triggered false VAD interrupts mid-response. `.env.example` shows `BARGE_IN_ENABLED=false`.
- **`bargeIn.minVoiceMs` default** corrected: 20000ms → 300ms (was a typo).
- **TTS default** changed from `elevenlabs` to `openai` — prevents silent agents when only OpenAI key is configured.
- `.env.example` updated to match.

### Call Lifecycle Fix (RTC path)
- `LivekitRtcService` `ParticipantDisconnected` now fires an `onParticipantDisconnected` callback wired to `stopSession('participant')`. The RTC event arrives before the webhook, so this is the reliable teardown trigger; `stopSession` is idempotent so the later webhook is a no-op.

### Agent Studio Redesign (UI)
- Agent detail page rebuilt as a 7-tab experience (Overview, Prompt, Voice, Tools, Knowledge, Variables, Advanced) with tool config in a side drawer, dirty tracking, ⌘S save.
- Agents list rebuilt as a responsive card grid with search/sort, tool counts, and a stronger empty state.
- Landing page: state-aware orb (idle/connecting/listening/thinking/speaking/error via `orb-states.ts`), agent-aware hero, cohesive VoiceConsole control, reusable StatusIndicator.
- Reusable primitives added: `Field`, `Drawer`, `Tabs`, `Section`/`Panel`/`Collapsible`/`EmptyState`.

### Real Provider Implementations
- **ElevenLabs TTS**: Real API calls to `eleven_turbo_v2`. PCM decode via ffmpeg when available.
- **Cartesia TTS**: Real `sonic-english` API via `/tts/bytes` endpoint with native PCM output (no decode needed — lowest latency provider).
- **Claude LLM**: Real Anthropic Messages API with full tool-use support (tool_use / tool_result blocks). Uses `claude-haiku-4-5-20251001` by default.

### AI Post-Call Analysis (P1-1)
- `PostCallAnalysisService` reads transcript after call ends, sends to LLM, writes `summary` + `sentiment` to call record.
- Fire-and-forget — does not block call teardown.
- `CallRecord`, Mongo schema, both repositories, and API responses updated with `analysis` field.
- **Call History list**: shows AI summary below call ID when available.
- **Call Detail page**: dedicated "AI Summary" section with summary text + sentiment badge.

### Orphan Conversation Cleanup (P0-5)
- `ConversationCleanupService` runs on 30-min interval:
  - Archives conversations with no `archivedAt` older than 4h (crash orphans).
  - Nulls `llmMessages` on conversations archived >30d (storage growth prevention).
- Both Mongo and in-memory repos implement `releaseOrphans` / `pruneArchivedMessages`.

### Dead Code
- Removed unused `latencyColor` function from `calls/page.tsx`.

### Zod Schema Fix
- `defaultProviders.stt/llm/tts` accept `null` from API (`.nullish().transform`).

---

### Analytics Dashboard (P1-6)
- `GET /call-logs/stats?period=7&agentId=` returns totalCalls, completedCalls, errorCalls, inProgressCalls, avgDurationMs, avgLatencyMs, p50/p95LatencyMs, errorRate, callsPerDay[], topTools[].
- Next.js proxy at `/api/calls/stats` with pass-through query params.
- `fetchStats()` client helper in `web/src/lib/api/calls.ts`.
- **Dashboard page**: 4-up KPI strip, call volume bar chart with hover tooltip, latency p50/p95/avg panel, top tools horizontal bars.
- **Analytics page**: period selector (7d/30d/90d), all dashboard charts plus status donut + expanded latency bars. Bar fills use `scaleX` transform (no layout thrash).
- Both pages: loading skeleton, empty state, error + retry.

---

### Cost Tracking (P1-5)
- **`CostModule`** (`src/cost/`): `CostService` in-memory per-call accumulator mirroring `PerformanceService`; `cost-rates.ts` single editable rate table keyed by model id (longest-prefix match for dated snapshots).
- **Usage capture**: LLM token usage (already returned by OpenAI/Anthropic, previously discarded) summed across the tool loop in `OrchestratorService` and surfaced via `OrchestrationTurnResult.llmUsage`; TTS chars captured at the single `speakToRoom` synth call site (covers greeting + filler + answer); STT priced from full call duration (Deepgram streams no usage).
- **Persistence**: `CallCost` type added to `CallRecord`/`CallSummary`, Mongo `call.schema.ts` `cost` prop, both repos, folded into `finalizeCall` as `finalCost` (mirrors `finalLatencyMetrics`).
- **API**: `cost` on call detail + list responses; `totalCostUsd`/`avgCostUsd` added to `/call-logs/stats`.
- **UI**: Call Detail cost breakdown (total + composition bar + per-component rows with token/char/second detail, estimated badge); Total Cost KPI on Dashboard + Analytics; Cost column in Call History list.
- Rates: LLM per-1M-token in/out, TTS per-1M-char, STT per-min. Unknown model → conservative default, flagged `estimated: true`.

---

## Current Focus

P0 (except auth), P1-5, P1-6 done. Next P1/P0 items below.

---

## Next Priorities

1. **P1-7: Health check** — `GET /health` with provider reachability + LLM retry (2 retries, exponential backoff).
2. **P0-6: Auth/API keys** — gate all endpoints; minimum viable API key header middleware.
3. **P2-2: Live Calls** — WebSocket/SSE gateway for real-time call events; replace `ComingSoon` page.

---

## Unresolved Issues

- **Auth is absent** — platform cannot be safely exposed to external users or integrations.
- **ElevenLabs PCM decode** requires `ffmpeg` on the host; falls back to raw MP3 bytes if absent (distorted audio). Alternative: use ElevenLabs PCM output format directly.
- **Single-process state** — `VoiceAgentService.sessions` Map is in-process; horizontal scaling requires Redis.
- **No recording** — no LiveKit Egress integration.
- **`CallAnalysis` unused import** in `calls/page.tsx` — `CallAnalysis` imported but only used for the type of `call.analysis`. Benign.

---

## Important Architectural Decisions

- Post-call analysis is fire-and-forget after `finalizeCall` — never blocks call teardown, never surfaces errors to the user.
- Cartesia chosen as the lowest-latency TTS option (native PCM, ~50ms TTFB); ElevenLabs for voice quality.
- Claude provider uses raw `fetch` against Anthropic API (no SDK) — avoids adding a dependency. Tool-use format maps correctly to Anthropic's `tool_use` / `tool_result` block structure.
- Cleanup service uses `setInterval` + `OnApplicationBootstrap` rather than `@nestjs/schedule` (not installed) — keeps zero new dependencies.
