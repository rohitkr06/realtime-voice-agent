# Providers and integrations

Each pipeline stage has a small interface and a service that picks the implementation by name.
Keys come from the caller's BYOK key (Settings → stored encrypted in `users.providerKeys`). If the
caller has none, the operator's env key is used. `assertProvidersConfigured` refuses to start a call
when a stage has neither.

> **Heads-up:** every adapter falls back to a *simulated* response when it has no key: canned STT
> text, a canned LLM reply, silent audio. That's convenient in dev, but in production a missing key
> means the call "works" silently. The startup key check is the only guard.

## Speech-to-text

Interface: `SttProvider.transcribeStream(options, apiKey) → SttStreamHandle`
([src/stt/interfaces](../src/stt/interfaces/stt-provider.interface.ts)). The handle takes 16 kHz mono
PCM through `writeAudio`. It emits `interim` / `final` / `speech_start` / `speech_end` / `status`
events, and signals `onFatalError` when it gives up reconnecting.

| Provider | Name | Transport | Notes |
|---|---|---|---|
| Deepgram | `deepgram` | WebSocket `v1/listen`, per-agent `nova-2` or `nova-3` | `endpointing=200` (`100` for code-switching), `utterance_end_ms=1000`, `vad_events`. Boosting: `keyterm` on nova-3, `keywords` on nova-2. KeepAlive every 5 s. Up to 5 reconnects with backoff (1–8 s). Audio sent during a reconnect is **dropped**. `speech_final` maps to `speech_end`. |
| PyAI Hear | `pyai` | WebSocket | Same event contract. |

**Deepgram model and languages.** The agent picks the model in Voice → STT (`sttModel`).
`deepgramModelFor` runs the saved model if it transcribes the agent's language, otherwise the
first that does. So an agent switched to Tamil runs nova-3 even with nova-2 saved, rather than
opening a stream Deepgram would reject.
- **nova-2:** en, es, fr, de, pt, hi, ja, ko, zh.
- **nova-3 adds:** Bengali, Tamil, Telugu, Marathi, Gujarati, Kannada, Punjabi, Assamese, Nepali,
  Urdu, and **Hinglish**. Malayalam and Odia are on neither.
- **Hinglish** (`hinglish`, not an ISO code) is Deepgram code-switching: `language=multi` on
  nova-3. TTS speaks it with Hindi voices (`voiceLanguage`), and the LLM is told to mix Hindi (in
  Devanagari) and English. Providers without code-switching hear it as Hindi.
- **Cost:** nova-3 is $0.0077/min and code-switching $0.0092/min (regular pay-as-you-go), keyed
  `deepgram:nova-3[:multi]` in `cost-rates.ts`.

## LLM

Interface: `LlmProvider.generateResponse(request, apiKey, signal, onToken)`. When `onToken` is
passed, the provider streams, and text deltas go to the sentence chunker. If a tool call shows up in
the stream, the rest of the response is buffered.

| Provider | Name | Model | Notes |
|---|---|---|---|
| OpenAI | `openai` | Per agent: `gpt-4.1-nano` (default), `gpt-4.1-mini`, `gpt-4o-mini`, `gpt-4.1`*, `gpt-4o`* | Chat Completions SSE, `max_tokens 400`, `temperature 0.7`. |
| Anthropic | `claude` | Per agent: `claude-haiku-4-5-20251001` (default), `claude-sonnet-4-5`* | Messages API over raw `fetch`, `max_tokens 512`, maps `tool_use`/`tool_result`. |
| OpenRouter | `openrouter` | `OPENROUTER_MODEL`, default `nvidia/nemotron-3-ultra-550b-a55b:free` | Subclass of the OpenAI provider (same protocol). Sends `reasoning.effort` = `OPENROUTER_REASONING_EFFORT` (default `none`: reasoning models otherwise think before the first spoken word). Keep-alive `: OPENROUTER PROCESSING` lines are skipped, and in-stream errors (HTTP 200) throw. Cost is keyed on the *requested* id, so `:free` prices at $0. **Free-model limits: 20 req/min, 50 req/day per account (1,000/day after $10 of credits), then 429.** Every turn is at least one request. |

**LLM fallback.** When the agent's LLM fails *before its first token* (429, 5xx, stalled stream,
empty reply), the turn is retried on `LLM_FALLBACK_PROVIDER` (default `openai`), if a key for it
exists (BYOK, else operator). Once a token has streamed it does not fall back, because that text may
already be spoken. It's never retried after a barge-in abort. The console gets a `notice`. The
runner is shared with TTS (`src/common/utils/provider-fallback.ts`). Empty replies from OpenAI,
Claude and OpenRouter now throw instead of speaking "Sorry, I could not generate a response.", so
they can fall back.

Requests go through [fetch-with-retry.ts](../src/common/utils/fetch-with-retry.ts): one retry on a
network error, 429 or 5xx, and an 8 s timeout until the response headers arrive; after that,
bodies abort on 15 s of silence (`readWithIdleTimeout`).

**Model per agent.** The models above are listed in `LLM_PROVIDERS` (voice catalog), each priced
from `cost-rates.ts`. `llmModelFor` resolves the agent's choice at call start (unknown ids → the
provider's default), and the id is sent as `LlmRequest.model`. A fallback provider gets no model and
runs its own default. \* = `ownKeyOnly`: never run on the operator's keys, so a free call using
one is refused. OpenRouter has one model, `OPENROUTER_MODEL`, set globally.

## Text-to-speech

Interface: `TtsProvider.synthesizeSpeech(request, apiKey, signal, onChunk, onWordTimestamps)`. The
pipeline always asks for raw PCM at 24 kHz. `onChunk` streams the audio. `onWordTimestamps` enables
exact caption sync.

| Provider | Name | Transport | Word timestamps | Notes |
|---|---|---|---|---|
| Cartesia | `cartesia` | WebSocket (one connection per sentence) | ✅ | `sonic-3.x`, speed 0.6–1.5. Lowest latency. |
| ElevenLabs | `elevenlabs` | HTTP `/stream`, `pcm_24000` | ❌ | stability / similarity options, speed 0.7–1.2, `language_code` on multilingual models. |
| OpenAI | `openai` | HTTP `audio/speech`, `pcm` | ❌ | Default platform TTS. |
| PyAI Speak | `pyai` | HTTP | ❌ | No published price, so cost is marked `estimated`. |
| Rumik Silk | `rumik` | HTTP `POST silk-api.rumik.ai/v1/tts`, `audio_format: pcm` (24 kHz, fixed) | ❌ | Expressive Indian voices. Three models: **Mulberry 1.5** (default, lowest latency, Hindi/English/Hinglish, steered by a free-text *voice description*), **Muga 1** (most expressive, Hindi/English, steered by a `[tone]` tag the adapter prefixes to each sentence; a tag already in the text wins, and `<laugh>`/`<chuckle>`/`<sigh>` pass through), **Mulberry 1.6** (22 Indian languages chosen by script, steered by style + pace). 12 preset speakers (4 on 1.6). No speed control. No published per-character price, so cost is `estimated` (the response's `X-Usage-Cost-Nanos` header carries the real cost but isn't read yet). |

Providers, models, voices, languages, speed ranges and extra options are all declared in
[src/tts/voice-catalog.ts](../src/tts/voice-catalog.ts). The same catalog validates `PUT /agents`
through `reconcileVoiceConfig`, is served to the UI at `GET /voice-catalog`, and supplies each
adapter's defaults.

**Fallback.** `synthesizeWithFallback` tries the configured provider, then the platform default,
then any other registered provider (at most 3), re-resolving a valid voice for each one. It never
retries after an abort or after audio has already started. When it does fall back, it publishes a
`notice` to the UI.

## Cost estimate in the agent editor

The agent header and the Voice tab show an estimated cost per call minute (STT + LLM + TTS), which
updates as the draft changes. The server prices every option from `cost-rates.ts`, and all the
assumptions live in [src/cost/cost-estimate.ts](../src/cost/cost-estimate.ts):
- **TTS:** the agent speaks half the call, about 450 characters a minute.
- **LLM:** a reply every ~15 s, each resending the system prompt and history, averaged over a
  3-minute call. The catalog sends a base price plus a price per 1,000 prompt tokens, and the
  editor adds the prompt's share (length / 4 characters per token).
- **STT:** priced per model, with Hinglish at the code-switching rate.

Not included:
- Telephony and LiveKit minutes.
- Tool schemas and the injected rules in the prompt.
- The guardrail classifier and post-call analysis.

A stage without a published rate (Rumik, PyAI Speak, an unknown OpenRouter model) shows as "not
published" and is named after the total (`~$0.0045/min + TTS`). Measured per-call cost is still
`CostService`.

## Telephony

- **Inbound only.** Twilio DID → Twilio Elastic SIP trunk (origination URI
  `sip:<project>.sip.livekit.cloud`) → LiveKit inbound SIP trunk → dispatch rule, which creates the
  room `call-<...>` → `participant_joined` webhook → agent lookup by `sip.trunkPhoneNumber`.
- `npm run setup:telephony` creates or reuses both trunks and the dispatch rule, and writes their
  IDs into `.env`. Numbers bought in the UI (`POST /twilio/numbers/purchase`) are attached to
  `TWILIO_TRUNK_SID` and added to the LiveKit trunk (`LIVEKIT_SIP_TRUNK_ID`).
- Number ownership is recorded as `friendlyName = "owner:<userId>"` in Twilio.
- Missing: outbound calls, transfer (SIP REFER), DTMF, voicemail detection, other carriers.

## Tools

The registry is [tool-registry.service.ts](../src/orchestration/tool-registry.service.ts). The UI
catalogue is [built-in-tools.catalogue.ts](../src/orchestration/tools/catalogue/built-in-tools.catalogue.ts).
Per-agent enablement and config live in `agent_tools`.

| Tool | Backing service |
|---|---|
| `get_weather` | Open-Meteo geocoding + forecast (no key). |
| `get_current_datetime` | Local clock and time zones. |
| `web_search` | Tavily (`TAVILY_API_KEY`) or Brave (`BRAVE_SEARCH_API_KEY`), chosen by `WEB_SEARCH_PROVIDER`. |
| `end_call` | Signals the turn loop to hang up after playback. |
| `get_user_details` | **Demo**: fetches `dummyjson.com/users/1`. |
| custom HTTP | Operator-defined: method, URL template, JSON-schema args, headers (secrets masked in reads). Redirects are re-validated per hop. Private, metadata and CGNAT ranges are blocked unless `CUSTOM_TOOL_ALLOWED_HOSTS` is set. |

Each tool can set `speakDuringExecution` + `executionMessage` to speak a filler while it runs.

## Adding a provider

**TTS**
1. Implement `TtsProvider` in `src/tts/providers/<name>-tts.provider.ts`, returning 16-bit PCM.
   Call `onChunk` as audio arrives, and honour `signal`.
2. Add a `TTS_CATALOG` entry in `voice-catalog.ts` (models, voices, languages, speed, options).
   Options can be `number`, `enum`, `boolean` or `text`, and a `models` list restricts where an
   option applies (the Voice tab shows it only for those models). The UI renders them all with no
   frontend change, except `boolean`, which has no control yet.
3. Register it in `TtsModule` and in the `TtsService` constructor map.
4. Add its key path to `PROVIDER_CONFIG_PATH` in `voice-agent.service.ts`, an env var in
   `configuration.ts` and `.env.example`, and a rate in `src/cost/cost-rates.ts`.
5. For BYOK in Settings: add the name to `PROVIDER_NAMES` in `src/account/account.service.ts`,
   a field in `UpdateKeysDto`, and `PROVIDER_NAMES`/`PROVIDER_LABELS`/`PROVIDER_ROLES` in
   `web/src/lib/api/account.ts`. Also blank its env key in `test/setup-e2e.ts`.

**STT**: implement `SttProvider` (emit the same event contract, and implement `onFatalError`),
register it in `SttModule`/`SttService`, then add the config key and a cost rate.

**LLM**: implement `LlmProvider` (map `LlmMessage` including `tool` roles, stream text through
`onToken`, return `usage`), register it in `LlmModule`/`LlmService`, then add the config key and
`LLM_RATES`.

**Built-in tool**: implement `AgentTool` (`name`, `description`, JSON `schema`, `execute`), add it to
`OrchestrationModule` providers and to `onModuleInit` registration, and add a catalogue entry if it
should be assignable in the UI.
