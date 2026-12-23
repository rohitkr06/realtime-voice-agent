# Roadmap

Prioritized by impact on real calls divided by effort. IDs refer to [KNOWN_ISSUES.md](KNOWN_ISSUES.md).
Effort: S < ½ day, M 1–3 days, L > 1 week.

## Phase 1: make every call correct and fast (current)

| # | Item | Fixes | Effort | Status |
|---|---|---|---|---|
| 1 | Take MongoDB off the turn's critical path: cheap `appendLog` (no event reload), fire-and-forget logging that can't crash the process | L1, R1 | S | ✅ 2026-09-23 |
| 2 | Bound the LLM context where the prompt is actually built | T3 | S | ✅ 2026-09-23 |
| 3 | Let the goodbye finish before `end_call` hangs up | T4 | S | ✅ 2026-09-23 |
| 4 | Remove the demo-tool rule from every system prompt | Q1 | S | ✅ 2026-09-23 |
| 5 | Idle timeout on streamed LLM/TTS bodies | R2 | S | ✅ 2026-09-23 |
| 6 | Validate before returning from `/session/start`; show an error if the agent never joins | R3 | S | ✅ backend; console timeout open |
| 7 | Drain live calls on SIGTERM; close stale `in_progress` call records on boot | R4 | S | ✅ drain; boot sweep open |
| 8 | `GET /health` (liveness) and `/health/ready` (Mongo) | O1 | S | ✅ 2026-09-23 |
| 9 | Record what the caller actually heard as the LLM's memory after a barge-in | T2 | M | ✅ 2026-09-23 |
| 10 | Cancel the speculative turn when the caller resumes speaking | T5 | S | ✅ 2026-09-23 |
| 11 | Barge-in on by default | T1 | S | enabled via env in the deployment; code default still `false` |
| 12 | Per-sentence rule-tier guardrail before streamed speech | Q2 | S | ✅ 2026-09-23 |
| 13 | Delete `POST /voice-agent/start` | X4 | S | ✅ 2026-09-23 |
| 14 | Backend Dockerfile, built in CI | D3 | S | ✅ 2026-09-23 (web image open) |
| 15 | Boot-time sweep of stale `in_progress` call records | R4 | S | ✅ 2026-12-23 |
| 16 | Voice console: error if the agent hasn't joined within N seconds | R3 | S | open |
| 17 | Characterization tests for the turn loop (fake STT/LLM/TTS) | D1 | M | ✅ 2026-09-27 (`voice-agent.service.spec.ts`) |
| 18 | Hold the turn open on an unfinished sentence (hanging-word check) | L3 | S | ✅ 2026-09-27, semantic model still open |

## Phase 2: production operations

- **Container + deploy:** Dockerfile for api and web, compose file with Mongo, documented single-replica deploy (D3).
- **Recordings off-box:** LiveKit Egress (room composite, audio-only) to S3/GCS, with signed URLs and retention. This removes the in-RAM buffering too (S2, S3).
- **Structured logs + metrics:** JSON logs with `callId`, Prometheus histograms for STT/LLM-TTFT/TTS-TTFB/voice-to-voice, OTel spans per turn, Sentry. Redact utterances at `info` (O2, X5).
- **Security hardening:** ✅ 2026-10-04: SSRF check at connect time (X1), revocable 7-day JWTs
  and a `JWT_SECRET` length check (X2, partial), security headers at Caddy (X6). *Still open:* a
  full CSP, refresh tokens, BYOK AAD, age gate for mature mode (X7).
- **Error taxonomy:** extend `classify-provider-error.ts` into source × type × owner (see AUDIT P2-10).
- **Characterization tests for the turn loop** with fake STT/LLM/TTS: barge-in, supersede, end_call, fallback (D1). Then make lint blocking in CI (D2).
- **Outbound webhooks** (`call.started`, `call.ended`, `call.analyzed`): ✅ 2026-10-03, per agent,
  HMAC-signed (`X-Yumi-Signature`), SSRF-checked on every attempt, 3 attempts in-process. *Still
  open:* durable delivery (a deliveries collection + worker, so a restart doesn't drop retries), a
  delivery log in the UI, and a "send test event" button.

## Phase 3: latency and conversation quality

- **Persistent Cartesia socket per call** using `context_id` multiplexing (L2). Expected to save one handshake (~100–300 ms) per sentence.
- **Semantic turn detection:** Deepgram Flux / `nova-3` with end-of-turn events, or a small turn-detector model scoring the transcript before committing (L3). This matters more for turn-taking than any other single change.
- ~~**Per-agent LLM model choice** (L4).~~ ✅ 2026-10-03, with per-agent reply length and max call
  length. ~~Warm the provider connection (HTTP keep-alive agent).~~ ✅ 2026-10-02: idle connections are
  kept for 30 s, so turns reuse them.
- **OpenRouter free models:** ✅ 2026-10-04: Voice → LLM lists OpenRouter's free, tool-capable
  models live (most used first, `GET /voice-catalog/openrouter/free-models`, cached 10 min). On the
  operator's key only free models run; a paid id needs the account's own key. *Still open:*
  OpenRouter TTS (`/audio/speech`, OpenAI-compatible, 24 kHz PCM, paid). OpenRouter STT is batch
  only, so it can't do live calls.
- **LLM fallback** (secondary model on 5xx, timeout or first-token timeout) and **STT fallback** (reopen the stream on a second provider) (R5).
- ~~**Idle handling** (T6).~~ ✅ 2026-10-03: per-agent reminder and hang-up after silence. *Still
  open:* STT reconnect ring buffer (T7).
- **Backchannel suppression:** treat "uh-huh / yeah / okay" during agent speech as non-interrupting (partly present in `barge-in.util.ts`).

## Phase 4: scale

- **Move the agent runtime out of the API process** (S1): either LiveKit Agents workers (the dispatch API assigns rooms to workers, and deploys drain gracefully) or a custom worker pool reading a Redis job queue. The API keeps CRUD, auth and webhooks.
- Shared state in Redis: concurrency counters, throttler storage, live-session registry.
- `call_events` → one TTL'd collection, or batch-insert per turn instead of per event.
- **Free tier.** ✅ 2026-10-03 (first step): calls on the operator's keys are free calls, metered
  per account per UTC month from the call records and enforced in `prepareSession` (30 min/month,
  5 min per call, 1 at a time; ElevenLabs and Claude need the account's own key). Own-key calls are
  unlimited and never fall back onto operator keys. Settings shows the balance. *Still open:*
  - **Paid plans + billing page:** a `plan` on users that supplies the limits now read from
    config, plus Stripe.
  - **Email verification at signup:** without it, a new account is a new 30 minutes.
  - **Admin limit on phone-number purchases:** Twilio's trial account enforces one for now.
  - **Operator-funded per-call costs** that remain for own-key calls: post-call analysis,
    suggestions, the guardrail classifier, web search, LiveKit and Twilio.

  OpenRouter's free limit (50 or 1,000 requests/day per *account*) is shared by every free user
  on the operator key.
- **Provider/model dropdowns.** Replace the STT/LLM/TTS card pickers with searchable selects grouped
  by provider, driven by server catalogs (an LLM and STT catalog like the TTS voice catalog, with
  per-agent model choice, L4). Badge options as free / needs key / paid.

## Phase 5: feature parity (Retell / Vapi / Dograh)

In rough order of customer demand:

1. **Outbound calls + batch campaigns** (Twilio/LiveKit `CreateSIPParticipant`), call windows, retry.
2. **Call transfer** (SIP REFER cold transfer, then warm transfer with a summary).
3. **Voicemail / IVR detection:** regex-first, LLM on unknown, duration shortcut (Dograh's design, AUDIT P2-16).
4. **DTMF** send and receive.
5. **Knowledge base / RAG:** ✅ 2026-10-25 (phase 1, `src/knowledge`). Account-level knowledge
   bases agents link to; sources are text, FAQ pairs, one web page, or a file (.pdf/.docx/.txt/
   .md/.csv/.html, 20 MB), parsed and chunked on a worker thread, embedded with OpenAI
   `text-embedding-3-small` (512-d) and searched with Atlas Vector Search (owner + base filter
   inside the query; in-process scoring on non-Atlas Mongo). A base under ~6K tokens goes into the
   prompt whole; a larger one is searched each turn within `KNOWLEDGE_RETRIEVAL_BUDGET_MS`
   (default 600), skipping filler turns. Passages are framed as data, not instructions, and shown
   in the console transcript. A restart re-ingests text, FAQs and pages. *Still open:* search as a
   tool, hybrid keyword + vector search and a reranker, website crawl and re-sync, originals in S3
   (so files survive a restart mid-ingest), scanned PDFs (docling-serve), multilingual embeddings
   (Hinglish recall is weaker: a refund question ranked the delivery passage first in testing),
   embedding-cost metering, an eval set. Production needs an M10+ Atlas cluster, not M0.
6. **Structured post-call extraction** + success criteria. **Eval / simulation harness** (scripted caller → scored transcript).
7. **Agent versioning** (draft / publish / rollback).
8. **Indian-language STT:** ✅ 2026-09-27. Deepgram `nova-3` is selectable per agent, and
   `LANGUAGES` now includes Bengali, Tamil, Telugu, Marathi, Gujarati, Kannada, Punjabi, Urdu,
   Assamese, Nepali and Hinglish (code-switching). *Still open:* Malayalam and Odia (no Deepgram
   model; needs e.g. Sarvam or AI4Bharat STT). PyAI Hear's real language coverage isn't verified.
   Hindi-only words in the "unfinished sentence" check don't cover the other Indian languages yet.
   Also: switch Rumik to its websocket session (`/v1/tts/ws-connect`) for token-level streaming,
   read `X-Usage-Cost-Nanos` for exact cost, and let the LLM emit Muga `[tone]`/`<laugh>` tags
   (stripped from captions and from other providers).
9. **More providers:** Deepgram Aura / Azure / Google TTS, AssemblyAI / Speechmatics STT, Gemini / Groq LLM. A custom-LLM websocket for customers who own their brain.
9. **Public API keys + SDK** generated from an OpenAPI spec.
10. Compliance: PII redaction, per-agent retention, HIPAA-mode (no recording, no transcript storage).

## Cost levers

- Tighter default `MAX_HISTORY_MESSAGES` plus summarising old turns (tokens scale with history).
- Cache the static system prompt prefix (OpenAI automatic prompt caching needs a stable prefix: keep dynamic variables at the end, which the prompt builder already does).
- Stop billing STT for the whole call: send silence frames less often, or pause the stream while the gate is closed (Deepgram bills per streamed second).
- Keep the guardrail classifier off the hot path, or run it on a cheaper model.
