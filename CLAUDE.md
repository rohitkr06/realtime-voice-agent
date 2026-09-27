# CLAUDE.md

A self-hosted voice-agent platform (Retell/Vapi/Dograh category). NestJS backend in `src/` (it *is*
the agent: it joins LiveKit rooms via `@livekit/rtc-node`) and a Next.js 15 dashboard in `web/`
(BFF proxy, JWT kept in an httpOnly cookie). Read [ARCHITECTURE.md](ARCHITECTURE.md) before touching
the pipeline. Check [KNOWN_ISSUES.md](KNOWN_ISSUES.md) before "fixing" something that looks odd:
it may be listed with context.

## Commands

```bash
npm run start:dev                 # backend :3000 (memory mode = no auth)
npx tsc --noEmit -p tsconfig.json # must stay clean (CI gate)
npx jest                          # unit tests, src/**/*.spec.ts
npm run test:e2e                  # boots AppModule in memory mode, no network
npx eslint "src/**/*.ts"          # NOT `npm run lint` (that one runs --fix); large backlog exists
cd web && npm run dev             # dashboard :3001; npx tsc --noEmit && npx next lint && npx next build
```

The shell is Windows PowerShell 5.1: no `&&`, use `;` or `if ($?) {}`.

## Where things are

- Call pipeline: `src/voice-agent/voice-agent.service.ts` (big). Its behaviour is pinned by
  `voice-agent.service.spec.ts`, a harness with faked network edges on Jest fake timers. **Add a
  scenario there for any pipeline change.** Helpers were pulled
  out into small tested files: `turn-detection.service.ts` + `turn-strategies/`, `barge-in-policy.ts`,
  `caption-scheduler.ts`, `tts-fallback.ts`. Put new testable logic in files like these, not in the
  service.
- LLM turn: `src/orchestration/orchestrator.service.ts` → `prompt-builder`, `tool-execution`,
  `response-planner`, `guardrail`.
- Providers: `src/{stt,llm,tts}/providers/*`. The voice catalog `src/tts/voice-catalog.ts` is the
  single source of truth for TTS providers, voices and ranges (the API, the UI and the adapters all
  read it).
- Persistence: repository interfaces, with `persistence/mongo/*` and `*/repositories/in-memory-*`
  implementations. **Change both** when you change an interface.
- Env config: `src/config/configuration.ts` only. Document new vars in `docs/CONFIGURATION.md` and
  `.env.example`.

## Invariants: don't break these

- **Two histories exist.** `session.conversationHistory` (voice-agent) is bookkeeping only. The LLM
  sees `state.llmMessages` (orchestrator / conversation state). Change LLM context there.
- **Generation ids + `currentTurnAbort`.** Every async step in a turn re-checks
  `generationId === context.responseGenerationId` before it has side effects. Keep that pattern in
  new code paths.
- **Orchestrator turns are serialized per call** (`handleUserTurn` chain). Don't load or save
  conversation state outside that chain. Anything the agent says outside a turn (e.g. the
  greeting) goes in via `recordAgentUtterance`, or it's missing from both the transcript and the
  LLM's history. To change committed history after the fact, pass a fix-up to
  the *next* turn (`reconcilePrevious`), as barge-in does.
- **Streamed sentences go through `speakCheckedChunk`** (per-sentence guardrail rules). Never call
  `speakChunk` directly with LLM text.
- **Clear the playback queue only via `LivekitRtcService.clearQueue`.** It also truncates the
  recording, which models the queue (audio is recorded when queued, so an unreported clear leaves
  unheard audio in the call recording).
- **`enqueuePcm` returns once audio is queued, not when it's heard.** Use the computed
  `realEndAtMs` / `pendingEndSpeechTimer` for anything that needs "audio finished".
- **Never retry TTS after an abort, or after a chunk has been emitted** (`tts-fallback.ts`).
- **Tenant scoping.** Every externally reachable read and write takes `@CurrentUser()` and filters by
  `ownerId`. Live-session controls go through `ownedContext()`. Answer a cross-tenant request with
  404, never 403. `call-logs` is the reference implementation.
- **Secrets.** `toolConfigs` carries unmasked custom-tool headers. Strip it before logging
  (`redactAgentConfig`). BYOK keys are decrypted only into `context.providerKeys`.
- **Fire-and-forget logging.** `callLogsService.appendLog` must never throw into a `void` caller:
  an unhandled rejection kills every live call in the process.
- Memory persistence mode has **no auth**. `main.ts` refuses to boot it with `NODE_ENV=production`.

## Conventions

- Match the surrounding style: long explanatory comments on non-obvious *why*, none on the obvious.
- Deliberate shortcuts are marked `// ponytail: <ceiling + upgrade path>`.
- No new dependencies for things a few lines can do (providers use raw `fetch`/`ws`, not SDKs).
- Tests sit next to the code as `*.spec.ts`, and the pure logic gets extracted so it's testable
  without Nest.
- When you fix a KNOWN_ISSUES entry, change its tag to `[FIXED <date>]`, say what changed, and update
  ROADMAP.md.

## Gotchas

- `.env` is loaded at the very top of `main.ts`. `isMongoPersistence()` runs while module imports
  are being evaluated, and the answer is cached for the life of the process.
- `uuid` v14 and `@nestjs/jwt` are ESM-only. The e2e jest config transpiles them
  (`test/jest-e2e.js`).
- `@livekit/rtc-node` holds a native handle, so e2e uses `forceExit`.
- `BARGE_IN_ENABLED` defaults to false, which means half-duplex. Per-agent `interruptionSensitivity`
  does nothing unless it's on.
- Running a migration on an existing DB: `npm run migrate:agent-scoping -- --dry-run` first.
- `docs/archive/` is historical. Trust the code over those notes.
