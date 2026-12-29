# Configuration reference

Backend settings are environment variables, read in
[src/config/configuration.ts](../src/config/configuration.ts) (plus `NODE_ENV` and
`ALLOW_UNAUTHENTICATED_MEMORY_MODE` in `main.ts`). `.env` is loaded by `dotenv/config` at the top of
`main.ts`, before any module is imported. That ordering matters: `isMongoPersistence()` is evaluated
while `@Module` decorators are being defined.

## Backend

### Core

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `3000` | |
| `NODE_ENV` | — | With `production`, the server refuses to boot in memory mode. |
| `PERSISTENCE_PROVIDER` | `memory` | `memory` = no auth, no persistence. `mongodb` = accounts + persistence. Decided once per process. |
| `ALLOW_UNAUTHENTICATED_MEMORY_MODE` | — | `true` skips the production refusal. Only for throwaway environments. |
| `MONGODB_URI` | — | Required when `PERSISTENCE_PROVIDER=mongodb`. |
| `MONGODB_DB_NAME` | `livekit_voice_agent` | |
| `JWT_SECRET` | — | Required in Mongo mode. Signs 7-day tokens. At least 32 characters with `NODE_ENV=production` (`openssl rand -hex 32`), or the API refuses to start. |
| `RESEND_API_KEY`, `EMAIL_FROM`, `APP_URL` | - | Password reset emails: a [Resend](https://resend.com) key, a sender on a domain verified there (`Yumi <hello@example.com>`), and the dashboard's public address (`https://example.com`). Without all three, "Forgot password" tells users to contact you. |
| `ENCRYPTION_KEY` | — | Required in Mongo mode. 32 bytes (64 hex chars or base64). Encrypts BYOK keys. |

### LiveKit and telephony

| Variable | Default | Notes |
|---|---|---|
| `LIVEKIT_URL` | — | `wss://<project>.livekit.cloud`. Required. |
| `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` | — | Required. Also used to verify webhook signatures. |
| `LIVEKIT_SIP_TRUNK_ID` | — | Inbound trunk that purchased numbers get attached to. |
| `LIVEKIT_WEBHOOK_SECRET` | — | **Unused.** Read into config, never consumed. |
| `LIVEKIT_SIP_ENABLED` | `false` | **Unused** in the call path (only exposed by `getSipConfig`, which nothing calls). |
| `LIVEKIT_SIP_DISPATCH_RULE_ID` | — | **Unused** at runtime. Written by `setup:telephony` for reference. |
| `LIVEKIT_SIP_PHONE_NUMBER_MAP` | `{}` | **Dead.** Routing is by the agent's `phoneNumber` in the DB. Numbers with no agent are dropped. |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` | — | Number search, purchase and release, plus `setup:telephony`. |
| `TWILIO_TRUNK_SID` | — | Elastic SIP trunk that purchased numbers get attached to. |
| `TWILIO_MAX_NUMBERS_PER_ACCOUNT` | `0` | Numbers each user may buy. **They are billed to your Twilio account.** 0 = nobody can buy. |

### Providers (operator keys; tenants can override with BYOK)

| Variable | Default | Notes |
|---|---|---|
| `DEFAULT_STT_PROVIDER` | `deepgram` | `deepgram` \| `pyai` |
| `GROQ_API_KEY` | — | Operator key for Groq (Llama 3.3/3.1, GPT-OSS, Qwen); tenants can add their own in Settings. |
| `DEFAULT_LLM_PROVIDER` | `openai` | `openai` \| `claude` \| `openrouter` \| `groq`. Also used by the guardrail classifier and post-call analysis, so with `openrouter` those spend the free daily quota too. |
| `LLM_FALLBACK_PROVIDER` | `openai` | Retried when the agent's LLM fails before its first token. Only used if a key for it exists. Empty disables fallback. |
| `OPENROUTER_API_KEY` | — | Operator key; tenants can add their own in Settings. |
| `OPENROUTER_MODEL` | *(free Nemotron 3 Ultra)* | Any OpenRouter model id. |
| `OPENROUTER_REASONING_EFFORT` | `none` | `none`/`minimal`/`low`/`medium`/`high`, or `default` to send nothing (for models whose reasoning is mandatory). |
| `DEFAULT_TTS_PROVIDER` | `openai` | `openai` \| `cartesia` \| `elevenlabs` \| `pyai` \| `rumik` \| `sarvam`. Also the second link in the TTS fallback chain. |
| `DEEPGRAM_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `ELEVENLABS_API_KEY`, `CARTESIA_API_KEY`, `PYAI_API_KEY`, `RUMIK_API_KEY`, `SARVAM_API_KEY` | — | Missing key → simulated or silent output (see PROVIDERS.md). The Rumik key needs the `tts` scope (playground.rumik.ai/api-keys). |

### Provider smoke check

`node scripts/provider-smoke.mjs` makes one tiny real request (about a second of generated
silence for Deepgram, a few output tokens for the LLMs, one short sentence for ElevenLabs and
Cartesia) per provider whose key is in the environment. Providers without a key print
`skipped: no key` and make no call. Exit code 0 = all ok or skipped, 1 = a provider failed,
2 = a provider is out of credit (`OUT OF CREDIT: <provider>`). It never prints keys. It is not
part of `jest` or the CI gate; it is meant for a daily scheduled run.

### Conversation behaviour

| Variable | Default | Notes |
|---|---|---|
| `BARGE_IN_ENABLED` | `false` | Off = half-duplex: caller audio is ignored while the agent speaks, and per-agent `interruptionSensitivity` has **no effect**. |
| `BARGE_IN_MIN_VOICE_MS` | `300` | Speech duration needed to confirm an interruption. |
| `BARGE_IN_START_HOLDOFF_MS` | `400` | Can't interrupt within this long after the agent starts speaking. |
| `BARGE_IN_BACKOFF_MS` | `700` | Agent stays silent this long after being interrupted. |
| `NOISE_GATE_ENABLED` | `true` | Adaptive RMS gate before STT. |
| `CONTACT_EMAIL` | - | Compose only: the address on the privacy and terms pages (`NEXT_PUBLIC_CONTACT_EMAIL` in the web build). |
| `MATURE_CONTENT_ENABLED` | `false` | Off = the per-agent 18+ setting is ignored and hidden. The dashboard needs `NEXT_PUBLIC_MATURE_CONTENT_ENABLED` to match (compose sets it). |
| `MAX_CALL_DURATION_MS` | `3600000` | Hard call cap. `0` disables it. |
| `MAX_HISTORY_MESSAGES` | `40` | Sliding window on the LLM context, not counting the system prompt. Applied in `PromptBuilderService`, and always starts on a user message. `0` disables it. |
| `MAX_SESSIONS_PER_OWNER` | `10` | Concurrent calls per account (in-process counter). |

### Free minutes (accounts mode)

A call that runs any stage (STT, LLM or TTS) on the operator's keys, because the account hasn't
connected its own for that provider, is a **free call**. Calls on the account's own keys for every
stage are not limited. Usage is the sum of free calls' durations this UTC calendar month, read from
`calls` (`agentSnapshot.usesPlatformKeys`). Not enforced in memory mode (no accounts). See
[src/call-logs/free-tier.ts](../src/call-logs/free-tier.ts).

| Variable | Default | Notes |
|---|---|---|
| `FREE_MINUTES_PER_MONTH` | `30` | Per account. With under 30 s left, a free call is refused with "add your own API keys". |
| `FREE_MAX_CALL_MINUTES` | `5` | A free call ends at this cap, or at the minutes left, whichever comes first. |
| `FREE_MAX_CONCURRENT_CALLS` | `1` | Free calls running at once per account. Also what stops two calls spending one balance. |
| `BYOK_ONLY_PROVIDERS` | `elevenlabs,claude` | Never funded: an agent using one needs the account's own key. Also excluded as fallbacks. |

A call on the account's own keys never falls back to an operator-funded provider (LLM or TTS
fallback). Post-call analysis, suggestions, the guardrail classifier, web search, LiveKit and
Twilio still run on operator accounts for every call.
| `ORCHESTRATION_MAX_TOOL_LOOPS` | `3` | LLM↔tool rounds per turn. |
| `ORCHESTRATION_TOOL_TIMEOUT_MS` | `12000` | Per built-in tool call. |
| `ORCHESTRATION_FALLBACK_RESPONSE` | "I'm sorry, I had trouble…" | Spoken when the model replies with no text and no tool result to read out. When every model fails, nothing is spoken: the call ends with the error shown in the console. |

### Tools

| Variable | Default | Notes |
|---|---|---|
| `WEB_SEARCH_PROVIDER` | `tavily` | `tavily` \| `brave` |
| `TAVILY_API_KEY` / `BRAVE_SEARCH_API_KEY` | — | |
| `KNOWLEDGE_RETRIEVAL_BUDGET_MS` | `600` | Most a turn waits for knowledge-base retrieval (embedding + search) before answering without it. Lower it on a server close to OpenAI (US); the embedding call alone is ~550 ms from India. |
| `CUSTOM_TOOL_ALLOWED_HOSTS` | — | Comma-separated host allowlist for custom HTTP tools (also knowledge-base web pages). When empty, a private/reserved-range denylist applies instead. **Set this for untrusted tenants**: the denylist doesn't stop DNS rebinding. |

### Scripts only

| Variable | Used by |
|---|---|
| `SAMPLE_OWNER_ID` | `npm run seed`: which account owns the sample calls. |

## Frontend (`web/.env.local`)

| Variable | Notes |
|---|---|
| `BACKEND_URL` | Server-side only. Base URL of the NestJS API. |
| `NEXT_PUBLIC_APP_NAME` | Display name (default `Yumi`). |

## Hard-coded values worth knowing

These are not configurable today. Change them in code:

- Per agent, not env: LLM model (Voice → LLM), Deepgram model (Voice → STT; `nova-3` forced for
  languages only it transcribes), reply length (Prompt; prompt word budget 20/35/70), max call
  length (Advanced; can only shorten `MAX_CALL_DURATION_MS`).
- Turn-taking waits: per agent (Advanced → Responsiveness), see
  [responsiveness.ts](../src/voice-agent/responsiveness.ts). Normal = Deepgram endpointing 200 ms
  (100 ms for code-switching), 250 ms confirm, 1.5 s hold on an unfinished sentence, speculative
  reply on. Snappy shortens these; Patient lengthens them and turns speculation off.
- At startup, calls still marked `in_progress` after `MAX_CALL_DURATION_MS` + 5 min are closed as `error`. No
  sweep when the cap is `0`.
- LiveKit agent audio queue: 30 s. Output sample rate 24 kHz, STT input 16 kHz.
- Room `emptyTimeout` 300 s, `maxParticipants` 20.
- Guardrail spoken-length cap: 500 characters.
- Streaming idle timeout: 15 s without data aborts an LLM/TTS body (`STREAM_IDLE_TIMEOUT_MS` in `read-body-chunks.ts`).
- `end_call` waits at most 15 s for the farewell to finish playing.
- Throttling, per visitor (`X-Forwarded-For` is trusted only from private-network peers): 120 req/min, signup 5/hour, login 10/min, custom-tool preview 20/min.
