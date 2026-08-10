# LiveKit Voice Agent Platform (POC)

A minimal, production-structured NestJS backend for a LiveKit-based voice agent flow. Providers (STT, LLM, TTS) are swappable via interfaces, with structured call logging and latency measurement built in.

## Architecture

```
┌─────────────┐     POST /livekit/token      ┌──────────────────┐
│   Client    │ ───────────────────────────► │  LiveKit Module  │
│  (browser/  │     POST /livekit/webhook    │  - tokens        │
│   SIP)      │ ◄─────────────────────────── │  - rooms         │
└──────┬──────┘                              │  - webhooks      │
       │                                     └────────┬─────────┘
       │ joins room via LiveKit                       │
       ▼                                              ▼
┌─────────────┐     POST /voice-agent/start  ┌──────────────────┐
│  LiveKit    │ ◄─────────────────────────── │ Voice Agent Mod  │
│    Room     │                              │  - orchestration │
└─────────────┘                              │  - turn detect   │
                                             └────────┬─────────┘
                                                      │
                    ┌─────────────────────────────────┼─────────────────────────┐
                    ▼                                 ▼                         ▼
             ┌──────────┐                    ┌──────────┐              ┌──────────┐
             │   STT    │                    │   LLM    │              │   TTS    │
             │ Deepgram │                    │ OpenAI/  │              │ ElevenLabs│
             │ (swap)   │                    │ Claude   │              │ OpenAI/  │
             └──────────┘                    └──────────┘              │ Cartesia │
                                                                        └──────────┘
                    │
                    ▼
             ┌──────────────┐     ┌──────────────────┐
             │  Call Logs   │     │   Performance    │
             │ (in-memory)  │     │  latency metrics │
             └──────────────┘     └──────────────────┘
```

### Module overview

| Module | Responsibility |
|--------|----------------|
| `livekit` | Access tokens, room create/get, webhook routing, SIP-ready config |
| `voice-agent` | Session lifecycle, STT turn detection, TTS + LiveKit playback |
| `orchestration` | Retell-style brain: prompt, tools, state, guardrails (see [implementation doc](./LIVEKIT_AGENT_ORCHESTRATION_IMPLEMENTATION.md)) |
| `stt` | `transcribeStream()` provider interface (Deepgram) |
| `llm` | `generateResponse()` with optional tool calling (OpenAI) |
| `tts` | `synthesizeSpeech()` provider interface (ElevenLabs, OpenAI, Cartesia) |
| `call-logs` | Per-call event log + in-memory repository (swap for Mongo/Postgres) |
| `performance` | Milestone timestamps and end-to-end latency calculation |

## Setup

### Prerequisites

- Node.js 18+
- npm
- A [LiveKit Cloud](https://cloud.livekit.io/) project (or self-hosted LiveKit server)

### Install

```bash
cp .env.example .env
# Fill in your environment variables in .env

npm install
npm run build
npm run start:dev
```

The server starts on `http://localhost:3000` by default.

## Environment variables

See [`.env.example`](.env.example) for all placeholders.

| Variable | Description |
|----------|-------------|
| `LIVEKIT_URL` | LiveKit server URL (e.g. `wss://your-project.livekit.cloud`) |
| `LIVEKIT_API_KEY` | LiveKit API key |
| `LIVEKIT_API_SECRET` | LiveKit API secret |
| `LIVEKIT_WEBHOOK_SECRET` | Optional webhook signing secret |
| `DEEPGRAM_API_KEY` | Deepgram API key for STT |
| `OPENAI_API_KEY` | OpenAI API key for LLM/TTS |
| `ANTHROPIC_API_KEY` | Anthropic API key for Claude LLM |
| `ELEVENLABS_API_KEY` | ElevenLabs API key for TTS |
| `CARTESIA_API_KEY` | Cartesia API key for TTS |
| `DEFAULT_STT_PROVIDER` | `deepgram` (default) |
| `DEFAULT_LLM_PROVIDER` | `openai` or `claude` |
| `DEFAULT_TTS_PROVIDER` | `elevenlabs`, `openai`, or `cartesia` |
| `ORCHESTRATION_MAX_TOOL_LOOPS` | Max tool-calling rounds per turn (default `3`) |
| `ORCHESTRATION_TOOL_TIMEOUT_MS` | Per-tool timeout in ms (default `5000`) |
| `ORCHESTRATION_FALLBACK_RESPONSE` | Spoken fallback when orchestration fails |
| `PERSISTENCE_PROVIDER` | `memory` (default) or `mongodb` |
| `MONGODB_URI` | MongoDB connection string (required when provider is `mongodb`) |
| `MONGODB_DB_NAME` | Database name (default `livekit_voice_agent`) |

See [LIVEKIT_MONGODB_PERSISTENCE_IMPLEMENTATION.md](./LIVEKIT_MONGODB_PERSISTENCE_IMPLEMENTATION.md) for persistence setup.

## API usage

### 1. Generate a LiveKit token

```bash
curl -X POST http://localhost:3000/livekit/token \
  -H "Content-Type: application/json" \
  -d '{
    "roomName": "support-room-1",
    "participantName": "user-123",
    "metadata": { "callId": "call-abc" }
  }'
```

Response:

```json
{
  "token": "<jwt>",
  "roomName": "support-room-1",
  "participantName": "user-123",
  "livekitUrl": "wss://your-project.livekit.cloud"
}
```

Use the token with the [LiveKit client SDK](https://docs.livekit.io/client-sdk-js/) to join the room.

### 2. Start a voice agent session

```bash
curl -X POST http://localhost:3000/voice-agent/start \
  -H "Content-Type: application/json" \
  -d '{
    "roomName": "support-room-1",
    "callId": "call-abc",
    "agentConfig": {
      "systemPrompt": "You are a helpful support agent.",
      "sttProvider": "deepgram",
      "llmProvider": "openai",
      "ttsProvider": "elevenlabs",
      "turnSilenceMs": 700,
      "agentId": "support-agent",
      "dynamicVariables": { "company": "Acme" },
      "enabledTools": ["get_user_details"]
    }
  }'
```

The agent session will:
1. Initialize call logs and performance tracking
2. Connect RTC + STT stream
3. On user turn complete → **Orchestrator** (LLM + optional tools) → TTS → LiveKit playback

Say **"I want my user details"** to exercise the example `get_user_details` tool. Details: [LIVEKIT_AGENT_ORCHESTRATION_IMPLEMENTATION.md](./LIVEKIT_AGENT_ORCHESTRATION_IMPLEMENTATION.md).

### 3. Get session state and logs

```bash
curl http://localhost:3000/voice-agent/session/support-room-1
```

### 4. Get call logs by call ID

```bash
curl http://localhost:3000/call-logs/call-abc
```

### 5. LiveKit webhooks

Configure your LiveKit project to send webhooks to:

```
POST http://your-server/livekit/webhook
```

Events (`participant_joined`, `participant_left`, `room_finished`) are logged and routed to the voice agent.

## Placeholders (not yet production-ready)

The following are **structured stubs** with `TODO` comments for real implementation:

| Area | Status |
|------|--------|
| LiveKit RTC agent join | Logs only — needs `@livekit/rtc-node` or LiveKit Agents worker |
| Audio subscription | Placeholder — needs track subscription + PCM decode |
| TTS playback to room | Placeholder — needs local audio track publish |
| Deepgram STT | Simulated interim/final transcripts |
| OpenAI / Claude LLM | Simulated text responses |
| ElevenLabs / OpenAI / Cartesia TTS | Returns silent PCM buffers |
| POC audio simulation | `simulateAudioPipeline()` auto-runs on session start for demo |

Without API keys, the POC still runs end-to-end using simulated provider responses.

## Latency metrics

The performance module records these milestones per call:

- `user_speech_start` / `user_speech_end`
- `stt_final_transcript`
- `llm_start` / `llm_end`
- `tts_start` / `tts_end`
- `agent_playback_start`
- `totalResponseLatencyMs` (user speech end → agent playback start)

View metrics via `GET /call-logs/:callId` or `GET /voice-agent/session/:roomName`.

## Project structure

```
src/
├── config/              # Environment configuration
├── common/types/        # Shared TypeScript interfaces
├── livekit/             # Tokens, rooms, webhooks, RTC
├── voice-agent/         # Session lifecycle + turn detection
├── orchestration/       # Prompt, tools, state, guardrails
├── stt/                 # STT providers
├── llm/                 # LLM providers (tool calling)
├── tts/                 # TTS providers
├── call-logs/           # In-memory call log repository
└── performance/         # Latency measurement
```

## Next steps: SIP inbound calling

1. **Enable LiveKit SIP** — create an inbound trunk and dispatch rule in LiveKit Cloud.
2. **Set env vars** — `LIVEKIT_SIP_ENABLED=true`, `LIVEKIT_SIP_TRUNK_ID`, `LIVEKIT_SIP_DISPATCH_RULE_ID`.
3. **Webhook on `participant_joined`** — SIP calls create a participant; the existing webhook handler calls `onParticipantJoined`.
4. **Auto-start agent** — extend webhook routing to call `POST /voice-agent/start` with the SIP room name and a generated `callId`.
5. **Wire real RTC** — deploy a LiveKit Agents worker (or `rtc-node` process) that subscribes to SIP participant audio and publishes agent TTS.
6. **Persist logs** — replace `InMemoryCallLogsRepository` with MongoDB or Postgres.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run start` | Start server |
| `npm run start:dev` | Start with hot reload |
| `npm run build` | Compile TypeScript |
| `npm run lint` | Run ESLint |

## License

UNLICENSED — private POC.
