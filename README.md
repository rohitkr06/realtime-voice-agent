# Voice Agent Platform

A self-hostable platform for building, running and monitoring real-time AI voice agents, in the same
category as Retell, Vapi and [Dograh](https://github.com/dograh-hq/dograh). You configure an agent
(prompt, voice, language, tools, guardrails) in a web dashboard. The platform then answers calls
from a browser (WebRTC) or a phone number (Twilio SIP), runs the STT → LLM → TTS loop, and records
the transcript, recording, per-turn latency and cost for every call.

> **Status: advanced prototype, not production-ready yet.** The whole pipeline is real and runs
> against live provider APIs. Security holes from the last audit are closed. What's still missing
> is covered in [KNOWN_ISSUES.md](KNOWN_ISSUES.md). The main gaps: the process keeps call state in
> memory and can't scale past one instance, there's no outbound calling, no call transfer and no
> knowledge base.

## Features

| Area | What exists today |
|---|---|
| **Channels** | Browser (WebRTC via LiveKit) and inbound phone calls (Twilio DID → Elastic SIP trunk → LiveKit SIP). |
| **STT** | Deepgram (`nova-2`, streaming WebSocket, auto-reconnect), PyAI Hear. |
| **LLM** | OpenAI (`gpt-4.1-nano`), Anthropic Claude (`claude-haiku-4-5`). Streaming, tool calling, up to 3 tool rounds per turn. |
| **TTS** | Cartesia (WebSocket, per-word timestamps), ElevenLabs (streaming PCM), OpenAI, PyAI Speak. A voice catalog feeds the UI, and synthesis falls back to another provider if the first one fails. |
| **Turn-taking** | Uses the provider's endpointing, with a silence-timeout fallback. Starts the LLM speculatively when the provider signals end of speech. Optional barge-in with per-agent interruption sensitivity. Adaptive noise gate in front of STT. |
| **Latency** | Replies are spoken sentence by sentence while the LLM is still streaming. Later sentences are synthesized in parallel with earlier ones playing. Captions are revealed word by word, in sync with the audio. |
| **Tools** | Built-in: weather, date/time, web search (Tavily/Brave), end call, a demo user lookup. Custom HTTP tools with a JSON-schema for arguments, masked secret headers and an SSRF guard. A filler phrase can be spoken while a tool runs. |
| **Guardrails** | Rules for disallowed topics and jailbreak patterns, plus an LLM classifier for risky advice (see the limitation in KNOWN_ISSUES). |
| **Observability** | Per-call event log, 11 latency milestones per turn, p50/p95 per call, cost per call broken down by provider, WAV recording, post-call summary and sentiment, analytics dashboard. |
| **Multi-tenancy** | Accounts (JWT), every resource scoped to its owner, bring-your-own provider keys encrypted with AES-256-GCM, per-owner cap on concurrent calls, per-IP rate limits. |
| **Dashboard** | Next.js app: agent studio (prompt, voice, tools, variables, guardrails), live voice console, call history and call detail, analytics, phone numbers, settings. |

## Quick start (local, no database)

Prerequisites: Node 22, a [LiveKit Cloud](https://cloud.livekit.io) project (the free tier is
enough), and at least an OpenAI key. A Deepgram key is needed for real speech recognition.

```bash
# Backend (port 3000)
cp .env.example .env         # fill LIVEKIT_*, OPENAI_API_KEY, DEEPGRAM_API_KEY
npm install
npm run start:dev

# Frontend (port 3001), in a second terminal
cd web
cp .env.local.example .env.local   # BACKEND_URL=http://localhost:3000
npm install
npm run dev
```

Open http://localhost:3001 and start a call from the voice console.

In the default `PERSISTENCE_PROVIDER=memory` mode, **authentication is off**, nothing survives a
restart, and the server refuses to boot with `NODE_ENV=production`. That's intended: this mode is
only for local development.

### With MongoDB (accounts, history, analytics)

```bash
# .env
PERSISTENCE_PROVIDER=mongodb
MONGODB_URI=mongodb://localhost:27017
JWT_SECRET=<long random string>
ENCRYPTION_KEY=<openssl rand -hex 32>
```

Sign up at `/signup`. Optionally run `npm run seed` to load sample calls.

## Configuration

All backend settings are environment variables, read once in
[src/config/configuration.ts](src/config/configuration.ts). The full reference, with defaults and
which settings are dead, is in [docs/CONFIGURATION.md](docs/CONFIGURATION.md). The ones you need:

| Variable | Purpose |
|---|---|
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Required for any call. |
| `DEEPGRAM_API_KEY`, `OPENAI_API_KEY` | Operator keys. Tenants can bring their own in Settings. |
| `PERSISTENCE_PROVIDER` | `memory` (dev, no auth) or `mongodb`. |
| `BARGE_IN_ENABLED` | Set `true` so callers can interrupt the agent. The code default is `false` (half-duplex). |
| `MAX_CALL_DURATION_MS` | Hard cap on call length (default 60 minutes). |

## Phone calls (Twilio)

Set the `TWILIO_*` keys, then run:

```bash
npm run setup:telephony -- --livekit-number=+15551234567
```

This creates the Twilio Elastic SIP trunk, the LiveKit inbound trunk and the dispatch rule, and
writes their IDs into `.env`. Point LiveKit's webhook at `https://<host>/livekit/webhook`, then
assign the number to an agent in the dashboard. The full flow is in
[docs/PROVIDERS.md](docs/PROVIDERS.md#telephony).

## Deployment

The backend has a [Dockerfile](Dockerfile), which CI builds on every PR. The web app has no image
yet (see [ROADMAP.md](ROADMAP.md)).

1. Build and run the backend: `docker build -t voice-agent-api .` and run it with your `.env` and
   `PERSISTENCE_PROVIDER=mongodb`. Or run it without Docker:
   `npm ci && npm run build && NODE_ENV=production node dist/main`.
2. `cd web && npm ci && npm run build && npm start`, with `BACKEND_URL` pointing at the backend.
3. Run **exactly one backend instance.** Live sessions, the concurrency counter and rate limits all
   live in process memory. A second replica would receive LiveKit webhooks for calls it doesn't own.
4. Give the process a persistent disk: recordings are written to `./recordings` (`/app/recordings`
   in the image, so mount a volume there).
5. Put TLS in front of both services. The LiveKit webhook must be reachable over HTTPS.
   Point load-balancer probes at `GET /health` (liveness) and `GET /health/ready`.
   On SIGTERM, live calls are ended cleanly and their records finalized. They are *not* kept
   alive, so deploys drop in-progress calls.
6. Before upgrading an existing database, run `npm run migrate:agent-scoping -- --dry-run`, then run
   it without the flag.

## Development

| Command | What it does |
|---|---|
| `npm run start:dev` | Backend with hot reload. |
| `npx tsc --noEmit` | Type-check the backend (CI gate). |
| `npx jest` | Unit tests (`src/**/*.spec.ts`). |
| `npm run test:e2e` | Boots the app in memory mode, with no network. |
| `npx eslint "src/**/*.ts"` | Lint without `--fix`. The current backlog is large (see KNOWN_ISSUES). |
| `cd web && npx tsc --noEmit && npx next lint && npx next build` | Frontend gates. |

CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs all of these on every PR.

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md): components, the call flow end to end, design decisions.
- [docs/PROVIDERS.md](docs/PROVIDERS.md): STT/LLM/TTS/telephony/tools, and how to add a provider.
- [docs/CONFIGURATION.md](docs/CONFIGURATION.md): every environment variable.
- [docs/PROJECT_STRUCTURE.md](docs/PROJECT_STRUCTURE.md): where things live, and the API surface.
- [KNOWN_ISSUES.md](KNOWN_ISSUES.md): bugs, gaps and tech debt, ranked.
- [ROADMAP.md](ROADMAP.md): prioritized improvements.
- [docs/AUDIT.md](docs/AUDIT.md): dated comparison against Retell, Vapi and Dograh (2026-09-20).
- [CLAUDE.md](CLAUDE.md): short context file for AI coding sessions.
- `docs/archive/`: older planning notes. Historical and partly stale; don't trust them over the code.

## License

UNLICENSED, private.
