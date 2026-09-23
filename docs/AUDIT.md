# Platform Audit — LiveKit Voice Agent vs Retell, Vapi, Dograh

**Date:** 2026-09-20 · **Commit:** `d6af44f` on `fix/caption-sync-and-voice-speed` · **Scope:** whole repo, read-only

This audit maps the repo, compares it against Retell AI, Vapi and Dograh, and ranks what to fix
first by impact on real calls and users. No source was modified.

---

## 1. Method and evidence quality

| Source | How it was verified |
|---|---|
| **Our repo** | Direct file reads. Every claim cites `path:line`. Tests, ESLint and `tsc` were actually run. One runtime probe against the locally running server. |
| **Retell** | `docs.retellai.com/api-references/create-agent` and `/list-voices` were fetched first-hand early in the session. Remaining fields come from the official Stainless-generated TypeScript SDK (`RetellAI/retell-typescript-sdk`, `src/resources/*.ts`), which is the literal OpenAPI field set. A few prose topics are search-only and flagged. |
| **Vapi** | `docs.vapi.ai/voice-fallback-plan` and `/customization/multilingual` were fetched first-hand. The rest comes from `github.com/VapiAI/docs` (`fern/**.mdx`), the official docs source repo. |
| **Dograh** | Source read directly. I read `api/services/configuration/registry.py`, `resolve.py`, `api/schemas/ai_model_configuration.py`, `api/routes/user.py`, `docs/configurations/voice.mdx` via the GitHub API, and independently re-verified `api/errors/failure.py` and `api/schemas/answer_supervisor.py` via `raw.githubusercontent.com`. A delegated agent read ~124 further files by raw URL; its claims on the two files I re-checked matched exactly, which is the basis for trusting the rest. |

**Sourcing caveat:** both vendor doc domains became unreachable partway through (rate-limiting after
repeated fetches), and `api.github.com` egress dropped later still. Claims fetched first-hand are
marked ✔ in §8; the rest rest on first-party SDK / docs-source repos, which are strong but secondary.
Nothing here is from a blog or aggregator except the pricing figures, which are explicitly flagged.

---

## 2. Repo map

**Shape:** NestJS backend (`src/`, 165 files, ~17.2k LOC) + Next.js App Router frontend
(`web/`, 132 files, ~18.5k LOC). 53 commits, one contributor, 2026-08-11 → 2026-09-15. No CI, no
Dockerfile.

**Backend modules:** `auth` · `account` (BYOK keys) · `agents` (+ tool assignment) · `session`
· `voice-agent` (the pipeline core) · `orchestration` (LLM loop, tools, guardrails, prompt builder)
· `stt` / `llm` / `tts` (provider adapters) · `livekit` (+ RTC) · `twilio` · `call-logs`
(+ analytics, post-call analysis) · `performance` · `cost` · `recording` · `suggestions`
· `persistence` (Mongo + in-memory repositories behind interfaces).

**Call lifecycle (web path):**

```
POST /session/start  (session.controller.ts:17, the only owner-scoped route in that file)
  └─ SessionService.startSession            session.service.ts:27
       ├─ callId = uuid, roomName = `voice-${callId}`          :32-33
       ├─ LivekitService.generateToken → room created + user token   :42
       └─ void VoiceAgentService.startSession(...)  (fire-and-forget)  :50
            ├─ AgentToolResolverService.resolve → merges agent record + per-call overrides
            ├─ reconcileVoiceConfig(...) against the voice catalog     voice-agent.service.ts:188
            ├─ assertProvidersConfigured → BYOK key or operator env key  :585
            ├─ SessionConcurrencyService.acquire(ownerId)              :214
            ├─ RecordingService.startRecording / CallLogsService.initCall
            └─ connectAgentToRoom → SttService.transcribeStream + LiveKit RTC join  :562
```

**Turn loop:** Deepgram/PyAI WS → `handleSttEvent` → `TurnDetectionService` (provider endpointing or
silence timeout) → `OrchestratorService` (prompt build → LLM stream → tool loop → guardrail →
response plan) → `SentenceChunker` → `TtsService` → `LivekitRtcService.enqueuePcm` →
`SentenceCaptionScheduler` drives captions off Cartesia word timestamps.

**Frontend → backend:** 13 pages, 32 BFF proxy routes under `web/src/app/api/**/route.ts`. The JWT
lives in an httpOnly cookie and is attached server-side (`web/src/lib/api/backend.ts`) — it never
reaches the client bundle. Live call state reaches the browser over the LiveKit data channel on
topic `agent.transcript`, branched by `kind` (`transcript` / `tool` / `state` / `latency` / `notice`).

**Inbound telephony:** Twilio DID → SIP trunk → LiveKit → `POST /livekit/webhook` → agent lookup by
`phoneNumber` → same `VoiceAgentService.startSession`. **There is no outbound calling.**

---

## 3. Comparison table

Legend: ✅ solid · 🟡 partial · ❌ absent · `?` unverified

### Agent configuration

| Capability | Us | Retell | Vapi | Dograh |
|---|---|---|---|---|
| Provider model | ✅ `VoiceConfig {provider, voiceId, model, speed, options}` + catalog (`src/tts/voice-catalog.ts`) | 🟡 normalized knobs, provider implied by `voice_id` | ✅ explicit `{provider,...}` on transcriber/model/voice | ✅ typed per-provider Pydantic registry, discriminated union |
| TTS providers | 🟡 4 (openai, cartesia, elevenlabs, pyai) | ✅ 7+ | ✅ 18 | ✅ 17 |
| STT providers | 🟡 2 (deepgram, pyai) | 🟡 4 via `custom_stt_config` | ✅ 12 | ✅ ~10 |
| LLM providers | 🟡 2 (openai, claude) | 🟡 fixed model enum + custom-LLM websocket | ✅ 18 + custom | ✅ several + BYOK |
| Voice catalog served to UI | ✅ `GET /voice-catalog` | ✅ `/list-voices` w/ accent, gender, age, preview | 🟡 docs-level | ✅ `/configurations/voices/{provider}` faceted by model/language/gender/accent |
| Language | 🟡 single ISO-639-1, fanned out to STT/TTS/prompt | ✅ single **or array** of ~62 locales | 🟡 no assistant-level field; transcriber + prompt | ✅ per-provider, default `multi` |
| Tuning params | 🟡 speed + ElevenLabs stability/similarity | ✅ speed, temperature, emotion, volume, expressive tags | ✅ provider passthrough | ✅ per-provider with per-provider bounds |
| Pronunciation dictionary | ❌ | ✅ IPA/CMU/pinyin/jyutping | ✅ provider-specific | `?` |
| Voice cloning | ❌ | ✅ first-class | 🟡 via provider | 🟡 custom voice IDs |
| Config versioning / publish | ❌ | ✅ `createVersion`/`publish`/rollback | ✅ assistant + tool versioning | 🟡 per-workflow overrides |
| UI metadata in schema | ✅ catalog drives the form | — | — | ✅ `json_schema_extra: {examples, allow_custom_input, model_options}` |

### Call flow & conversation quality

| Capability | Us | Retell | Vapi | Dograh |
|---|---|---|---|---|
| Barge-in | ✅ `interruptionSensitivity` 0-1 → 3 knobs (`barge-in-policy.ts`) | ✅ `interruption_sensitivity` | ✅ `stopSpeakingPlan {numWords, voiceSeconds, backoffSeconds}` | ✅ Pipecat interruption |
| Turn-taking / endpointing | ✅ provider-endpointing + silence-timeout strategies | 🟡 `stt_mode` + `endpointing_ms` | ✅ `startSpeakingPlan` + smart endpointing (5 providers) | ✅ Pipecat/Silero VAD |
| **Max call duration** | ❌ **none** | ✅ `max_call_duration_ms` (def 60 min) | ✅ `maxDurationSeconds` (def 600) | ✅ ≤1200 s (`WorkflowConfigurationDefaults`) |
| Silence timeout / nudges | ❌ | ✅ `end_call_after_silence_ms`, reminders | ✅ `silenceTimeoutSeconds`, idle messages | ✅ idle timeout in workflow config |
| **Voicemail detection** | ❌ | ✅ `voicemail_option` + `in_voicemail` | ✅ `voicemailDetection` (4 providers) | ✅ **best-in-class** 3-layer: regex → budgeted LLM → duration shortcut |
| **Call transfer** | ❌ | ✅ `transfer_call` + warm, 4 webhook events | ✅ blind + 3 warm modes, dynamic destinations | ✅ static/dynamic/context-mapping **+ agent→agent** |
| **DTMF** | ❌ | ✅ send + collect + interrupt | ✅ `keypadInputPlan` | ❌ none found (`?` — may live in their pipecat fork) |
| Backchanneling | ❌ | ✅ `enable_backchannel` + words + frequency | ✅ | ❌ (`FILLER_SOUND_PROBABILITY = 0.0`); has ambient noise instead |
| Tool-execution filler | ✅ `speakDuringExecution` (`execution-filler.ts`) | ✅ `speak_during_execution` | ✅ `request-start` messages | 🟡 transfer `wait_message` only |
| IVR navigation / call screening | ❌ | ✅ `ivr_option`, `call_screening_option` | 🟡 prompting guide | ✅ `SCREENER`/`IVR`/`SCREENING_WAIT` subtypes + re-arm |
| Multi-agent handoff | ❌ | ✅ `agent_swap` | ✅ squads/handoff | 🟡 workflow nodes |

### Tools, webhooks, knowledge base

| Capability | Us | Retell | Vapi | Dograh |
|---|---|---|---|---|
| Custom HTTP tools | ✅ w/ JSON-schema args, masked secret headers, timeout clamp | ✅ | ✅ | ✅ |
| Tool retry / backoff | ❌ timeout only | ❌ timeout only | ✅ `backoffPlan` | 🟡 timeout + degrade-to-unavailable |
| MCP | ❌ | ✅ | ✅ (+ official MCP server) | ✅ **both directions** — client on calls, and an MCP *server* so agents author workflows |
| **Outbound webhooks** | ❌ **none** | ✅ `webhook_events[]`, HMAC-signed, 3 retries | ✅ `serverMessages[]`, Bearer/OAuth2/HMAC | ✅ **durable DB rows** + ARQ retries + 5-min cron sweeper |
| **Knowledge base / RAG** | ❌ **none** | ✅ managed, chunk-size control, daily refresh | 🟡 Google/Gemini only + BYO-RAG hook | ✅ real pgvector RAG, docling HybridChunker, full-doc + chunked mixed |
| Guardrails | ✅ rules + LLM classifier + prompt layer (`guardrail.service.ts`) | ✅ input/output topic policies | 🟡 | 🟡 prompting-guide topics, no runtime classifier |

### Telephony

| Capability | Us | Retell | Vapi | Dograh |
|---|---|---|---|---|
| Inbound | ✅ Twilio → SIP → LiveKit | ✅ | ✅ | ✅ |
| **Outbound** | ❌ **none** | ✅ `createPhoneCall` | ✅ | ✅ |
| **Batch / campaigns** | ❌ | ✅ `batchCall` w/ scheduling + call windows | ✅ Outbound Campaigns product | ❌ |
| Number provisioning | ✅ search/purchase/release (**unscoped — see P0-4**) | ✅ + weighted agent routing per number | ✅ | ✅ trunk + number + config models, inbound routing to workflow |
| Provider count | 🟡 1 (Twilio) | 🟡 2 + BYO SIP | 🟡 3 + BYO SIP | ✅ **9** incl. Asterisk ARI + ViciDial, behind a registry |
| Concurrency | 🟡 per-owner in-process counter | ✅ API w/ burst, reserved, overflow `fallback_number` | ✅ per-package lines, queueing | ✅ org-wide Redis limiter + 20-min stale purge + campaign circuit breaker |

### Logs, analytics, evals

| Capability | Us | Retell | Vapi | Dograh |
|---|---|---|---|---|
| Transcript + recording | ✅ (recording to **local disk**) | ✅ + multi-channel + scrubbed | ✅ + custom S3/GCS/R2 + pcap | ✅ |
| Latency breakdown | ✅ 11 milestones incl. first-token/first-chunk | ✅ p50/p90/p95/p99 per stage | 🟡 dashboard-level | ✅ + Noveum/tuner integrations |
| Cost tracking | ✅ per-call per-provider (`cost.service.ts`) | ✅ `product_costs[]` | ✅ | ✅ |
| Post-call analysis | 🟡 summary + 3-way sentiment only | ✅ custom typed extractors, re-runnable | ✅ structured outputs + rubrics | ✅ `call_status` (mechanism) **vs** `call_disposition` (outcome), LLM-refined |
| **Eval / simulation harness** | ❌ **none** | ✅ `tests` API w/ tool mocks | ✅ Evals + Simulations + Scorecards | ✅ QA node (LLM judge, **sample-rate knob**) + `evals/` STT bench + visualizer + Tuner SIP simulation |

### Security, reliability, DX

| Capability | Us | Retell | Vapi | Dograh |
|---|---|---|---|---|
| Multi-tenancy | 🟡 correct in `call-logs`/`agents`; **broken in `session`, `livekit`, `twilio`, `suggestions`** | ✅ org | ✅ orgs, purchasable | ✅ org scoping as a written, tested rule (`api/AGENTS.md` + boundary test) |
| Secrets at rest | ✅ **AES-256-GCM** (better than Dograh) | `?` | ✅ credential vault | 🟡 **masking only** — `credential_data` is plain JSON despite an "Encrypted" comment |
| BYOK | ✅ encrypted per-user keys | `?` | ✅ broad, direct billing | ✅ first-class `byok` mode w/ validator rejecting managed providers |
| Compliance controls | ❌ no PII scrub, no retention policy | ✅ per-agent PII + retention 1-730d + signed URLs | ✅ HIPAA/PCI/ZDR org modes | ❌ (log redaction only) |
| Auth on by default | ❌ **`PERSISTENCE_PROVIDER=memory` default = no auth at all** | ✅ | ✅ | ✅ (CORS even **fails startup** if misconfigured outside OSS) |
| Rate limiting | ❌ | ✅ | ✅ | ✅ `rate_limiter.py` + campaign circuit breaker |
| **Provider fallback** | ❌ none (STT/LLM/TTS all single) | 🟡 TTS only | ✅ **STT + TTS + auto**, LLM `?` | 🟡 no provider fallback, but **graceful degradation** everywhere (MCP down → tool unavailable, classifier timeout → fail-open, KB error → empty) |
| Tracing / APM | ❌ | `?` | ✅ Langfuse `observabilityPlan` | ✅ per-org Langfuse routing + OTel→Prometheus + Sentry + PostHog |
| Error taxonomy | 🟡 free-text messages | ✅ ~35 `disconnection_reason` | ✅ `endedReason` w/ vapifault vs providerfault | ✅ **3-axis**: `ErrorSource` × `ErrorType` × `ErrorOwner` (user vs operator) + redaction ✔ |
| CI / container | ❌ **neither** | — | — | ✅ GH Actions w/ pg+redis services, Docker Compose, **Helm chart**, KEDA |
| SDKs | ❌ | ✅ TS (+ others `?`) | ✅ 6 client + CLI + MCP | ✅ TS + Python, **generated from OpenAPI** |
| Test suite | 🟡 120 tests, 21.76% cov, e2e broken | `?` | `?` | ✅ ~265 test files incl. pipeline integration tests |
| Self-host | ✅ (this is the product) | ❌ | ❌ | ✅ |

---

## 4. Issues

> **Remediation status (2026-09-20).** All five P0s are fixed, plus P1-1, P1-2,
> P1-3, P1-4, P1-6 and P2-1/P2-2. Each is marked **[FIXED]** below with what
> changed. Verified: `tsc` clean on both projects, **151 unit tests in 25
> suites** (was 120/22), **6 e2e tests** (the suite previously did not run at
> all), web lint clean, web build OK.
>
> P1-7 and P1-8 have since landed too, the latter with a required migration
> ([scripts/migrate-agent-scoping.mjs](../scripts/migrate-agent-scoping.mjs) —
> **run it before deploying**).
>
> Still open: **P1-5** (0% coverage on `voice-agent.service.ts`, lint backlog),
> **P1-9** (outbound webhooks), **P1-10** (recordings on local disk), per-owner
> spend caps, and LLM/STT fallback.

### P0 — fix before any real traffic

---

**P0-1 · Default configuration ships with authentication completely disabled** — **[FIXED]**

*Evidence:* `PERSISTENCE_PROVIDER` defaults to `memory`
([persistence.config.ts:4](../src/persistence/persistence.config.ts#L4)), and auth is only wired in
Mongo mode: `...(isMongoPersistence() ? [AuthModule, AccountModule] : [])`
([app.module.ts:41](../src/app.module.ts#L41)). `.env.example:PERSISTENCE_PROVIDER=memory`.
In memory mode `APP_GUARD` is never registered, so **every** route is public.

*Impact:* Anyone who deploys with the shipped defaults exposes every agent, call log, transcript,
recording and the Twilio number API to the internet with no credential. The code comment says "local
dev only", but nothing enforces that — no startup warning, no refusal to bind a non-loopback
interface.

*Fixed:* `assertSafePersistenceMode` in [main.ts](../src/main.ts) refuses to boot when
`NODE_ENV=production` and persistence is `memory` (escape hatch:
`ALLOW_UNAUTHENTICATED_MEMORY_MODE=true`), and warns loudly otherwise. `bootstrap()` now exits 1 on a
failed boot instead of resolving 0, so an orchestrator sees the refusal.

Two related bugs surfaced while fixing this and were fixed too:
- `@CurrentUser()` returned `request.user`, which memory mode never populates — so `/agents`,
  `/calls` and `/session/start` were already returning 500 there. It now falls back to a single
  `LOCAL_DEV_USER` in memory mode (keeping that mode genuinely single-tenant) and throws
  `Unauthorized` in Mongo mode, where a missing user means a route escaped the guard.
- `resolvePersistenceProvider()` re-read `process.env` on every call. `AppModule` reads it at
  import time to decide whether to load `AuthModule`; `ConfigModule.forRoot()` then loads `.env`
  afterwards. A later reader could therefore see `mongodb` in an app that had been wired with **no
  guard at all**. It is now decided once per process. **Effort: S**

---

**P0-2 · Custom-tool SSRF: redirects bypass the denylist, reachable from an unauthenticated-ish preview endpoint** — **[FIXED]**

*Evidence:* `assertUrlAllowed(url.toString(), ...)` at
[custom-http-tool.service.ts:65](../src/orchestration/tools/custom/custom-http-tool.service.ts#L65),
then `fetch(url, {method, headers, body, signal})` at
[:84](../src/orchestration/tools/custom/custom-http-tool.service.ts#L84) — Node's `fetch` defaults to
`redirect: 'follow'`, so only the *first* hop is validated. The response body is returned verbatim to
the caller by `POST /agents/tools/custom/test`
([agents.controller.ts:173-195](../src/agents/agents.controller.ts#L173-L195)), which takes **no**
`@CurrentUser()`.

Two compounding weaknesses in the same guard
([custom-tool.util.ts:104-150](../src/orchestration/tools/custom/custom-tool.util.ts#L104)):
- The allowlist is empty by default (`.env.example: CUSTOM_TOOL_ALLOWED_HOSTS=`), so the weaker
  denylist path is what actually runs.
- The denylist is string-prefix matching. `http://[::ffff:169.254.169.254]/` strips to host
  `::ffff:169.254.169.254`, fails the dotted-quad `isIpv4` regex, matches no `fc`/`fd`/`fe8`-`feb`
  prefix, and is **allowed**. Same for `[::ffff:127.0.0.1]`. `100.64.0.0/10` (CGNAT, used by some
  metadata proxies) is also uncovered.

*Impact:* Any account holder reads cloud instance metadata (IAM credentials), internal admin
services, and anything else reachable from the pod — and gets the response body back. This is the
highest-severity finding in the audit.

*Fixed:* all three parts.
- `fetchFollowingSafeRedirects` in
  [custom-http-tool.service.ts](../src/orchestration/tools/custom/custom-http-tool.service.ts) sends
  `redirect: 'manual'` and walks hops itself, re-running `assertUrlAllowed` on every `Location`
  (cap 3). It also strips `Authorization`/`Cookie` on a cross-origin hop, so a redirect cannot
  exfiltrate the tool's own credentials, and applies the standard 303/301/302-POST → GET downgrade.
- `isBlockedHost` now uses `net.isIP` plus numeric range checks instead of string prefixes, covering
  IPv4-mapped IPv6 in both dotted (`::ffff:169.254.169.254`) and hex (`::ffff:a9fe:a9fe`) forms,
  CGNAT `100.64/10`, `198.18/15`, multicast, and digits-and-dots hosts that are not valid IPs
  (`0177.0.0.1`).
- The preview route now requires `@CurrentUser()`.

19 tests cover this across
[custom-tool.util.spec.ts](../src/orchestration/tools/custom/custom-tool.util.spec.ts) and
[custom-http-tool.service.spec.ts](../src/orchestration/tools/custom/custom-http-tool.service.spec.ts),
including "redirect into metadata is refused" and "auth header dropped cross-origin". One of them
caught a regression I introduced mid-fix: `net.isIP` rejects `999.1.1.1`, so it fell through to
"hostname" where the old loose regex had blocked it.

*Still open:* DNS rebinding. `assertAddressAllowed` exists for the resolved-address check but is not
yet wired to a pinning agent — the allowlist remains the real defence for untrusted operators.
**Effort: M**

---

**P0-3 · Live-call control plane has no ownership check** — **[FIXED]**

*Evidence:* [session.controller.ts:29-70](../src/session/session.controller.ts#L29-L70) —
`DELETE /session/:roomName`, `POST :roomName/interrupt`, `POST :roomName/text-turn`,
`PATCH :roomName/prompt` all take only `@Param('roomName')`. Only `POST /session/start` takes
`@CurrentUser()`. `VoiceAgentService` looks up purely by `roomName` in its in-process map and never
compares `context.ownerId`.

*Impact:* An authenticated tenant who learns a room name can kill another tenant's live call, inject
utterances into it as if they were the caller, or **rewrite the running system prompt** — i.e.
control what the agent says to a third party's customer, mid-call.

*Mitigating factor (stated honestly):* room names are `voice-<uuidv4>`
([session.service.ts:33](../src/session/session.service.ts#L33)), so they are not guessable. The
exposure is via leakage — they appear on call records, in logs, and in the `/session/start` response.
This lowers likelihood but not severity, and the fix is small.

*Fixed:* all four routes now take `@CurrentUser()` and thread `ownerId` through `SessionService`
into `VoiceAgentService`, where one shared `ownedContext(roomName, ownerId)` compares
`context.ownerId` and throws **NotFound** (not Forbidden — confirming someone else's room exists is
itself a leak) on a mismatch, logging the rejection. Internal callers (LiveKit webhooks, teardown,
error paths) pass no `ownerId` and skip the check, since they have no user to check against.
**Effort: S**

---

**P0-4 · `POST /livekit/token` mints a join token for any room, and Twilio numbers are shared-account** — **[FIXED]**

*Evidence:* [livekit.controller.ts:11-27](../src/livekit/livekit.controller.ts#L11-L27) — no
`@CurrentUser()`, no room-ownership check; `generateToken` grants
`roomJoin/canPublish/canSubscribe` for a caller-supplied room name and creates the room if absent.
Separately, [twilio.controller.ts:32-58](../src/twilio/twilio.controller.ts#L32-L58) has no
`@CurrentUser()` on any route and `TwilioService` has no `ownerId` concept at all — `listOwned()`
returns every number on the operator account and `release(sid)` permanently deletes any of them.

*Impact:* Cross-tenant live-audio eavesdropping and audio injection (with P0-3, full call takeover);
plus tenant A can enumerate and irreversibly destroy tenant B's phone numbers, and purchase numbers
billed to the shared account with no quota.

*Fixed:*
- `POST /livekit/token` is **deleted**, along with its now-orphaned DTO. It was dead code — the web
  app never called it, and `/session/start` mints the token server-side via the unchanged
  `LivekitService.generateToken`. README updated, including why it went.
- Twilio routes now take `@CurrentUser()`. Ownership is recorded in Twilio's own `friendlyName` as
  `owner:<userId>` at purchase time; `listOwned` filters on it and `release` calls
  `assertOwnedSid()` first, throwing NotFound for a SID the caller doesn't own.

*Tradeoff, marked with a `ponytail:` comment in the code:* `friendlyName` **is** the ownership
record. That avoids a phone-number collection (Mongo schema + in-memory twin + repository interface
+ module wiring for one string), but an operator renaming a number in the Twilio console orphans it
— it stops being listed or releasable by its owner. That is the safe direction to fail, and the
upgrade path is noted inline. Pre-existing untagged numbers are visible to nobody until tagged.
**Effort: M**

---

**P0-5 · Unmasked third-party API secrets are logged to stdout and persisted in call events** — **[FIXED]**

*Evidence:* [voice-agent.service.ts:248](../src/voice-agent/voice-agent.service.ts#L248)
`this.logger.log(\`Session created: ${JSON.stringify(session)}\`)` and
[:251-254](../src/voice-agent/voice-agent.service.ts#L251) `appendLog(callId, 'session_start',
{ data: { agentConfig: config } })`. `config` carries `toolConfigs`, which for custom HTTP tools is
the full definition **with unmasked secret headers** — deliberately unmasked at this layer because it
feeds the runtime ([agents.service.ts:322-330](../src/agents/agents.service.ts#L322)). Masking only
happens on the UI read path ([agents.service.ts:182-192](../src/agents/agents.service.ts#L182)).

*Impact:* Every tenant's third-party bearer tokens land in plaintext in log aggregation and in the
`call_events` Mongo collection, retained indefinitely, readable by anyone with log or DB access.

*Fixed:* a `redactAgentConfig()` helper strips `toolConfigs` (replacing it with a count) before the
config reaches `appendLog`, and the `Session created: ${JSON.stringify(session)}` line is now a
terse field list — it was also dumping the full system prompt and greeting, which are customer
content. `agent_config_loaded` already recorded `enabledTools`, so nothing diagnostic was lost.

*Still open:* conversation state also persists `toolConfigs`
(`in-memory-conversation-state.repository.ts:40` and the Mongo equivalent). Storing only tool names
there and resolving definitions at execution time is the follow-up. **Effort: S**

---

### P1 — fix before you can call this production

**P1-1 · LiveKit webhook is blocked by the JWT guard, so inbound SIP never bootstraps** — **[FIXED]**
`POST /livekit/webhook` ([livekit.controller.ts:29](../src/livekit/livekit.controller.ts#L29)) is not
marked `@Public()`, and the global guard requires a `Bearer ` prefix
([jwt-auth.guard.ts:31-36](../src/auth/guards/jwt-auth.guard.ts#L31)). **Empirically confirmed:** a
probe against the running server returned `401 {"message":"Missing bearer token"}`. Both header
shapes fail — LiveKit sends a bare JWT (no token extracted → 401), and a `Bearer`-prefixed LiveKit JWT
would be verified against *our* `JWT_SECRET` and rejected. Signature verification via
`WebhookReceiver` is correctly implemented but never executes. Consequence: in production mode inbound
calls never start, and `participant_left`/`room_finished` never fire — so concurrency slots and
in-process session contexts leak until the owner is locked out. *Fixed:* `@Public()` added, with a
comment recording why — authenticity still comes from `WebhookReceiver.receive()` verifying the
signature over the raw body. **Effort: S**

**P1-2 · No provider fallback anywhere** — **[FIXED for TTS]**
`TtsService.getProvider` ([tts.service.ts:35-43](../src/tts/tts.service.ts#L35)) and
`LlmService.getProvider` ([llm.service.ts:28-36](../src/llm/llm.service.ts#L28)) resolve one provider
and throw. A Deepgram/ElevenLabs/OpenAI blip kills the turn or the call. Vapi has STT + TTS fallback
plans with an auto mode; Retell has `fallback_voice_ids[]`. We have neither, despite the
`VoiceConfig` type already reserving a `fallback` field
([voice-config.types.ts](../src/common/types/voice-config.types.ts)). *Fixed for TTS:* both synthesis call sites now go through `synthesizeWithFallback`, which walks an
ordered chain (configured provider → platform default → any other registered provider, deduped and
capped at 3). Each fallback re-resolves a valid voice for that provider through
`reconcileVoiceConfig`, since a voiceId means nothing outside its own provider, and surfaces a
`notice` to the UI so a degraded call is visible rather than silent.

The retry policy lives in [tts-fallback.ts](../src/voice-agent/tts-fallback.ts), extracted from the
service so it is testable on its own — the two guards in it are what stop fallback making things
worse, and both are easy to get wrong:
- **Never retry an abort.** Barge-in and superseded turns cancel via AbortSignal; retrying would
  speak something the caller just interrupted.
- **Never retry once a chunk has been emitted.** On the live path the listener already heard it; on
  the prefetch path the caller accumulates chunks in its own array, so a second attempt splices two
  takes together. A truncated take beats a corrupted one.

Most real failures (connection refused, 401, 429, model error) happen before the first byte, which
is exactly when falling back is both safe and useful. 12 tests in
[tts-fallback.spec.ts](../src/voice-agent/tts-fallback.spec.ts).

*Still open:* **LLM fallback** (mid-stream token handover needs care) and **STT fallback**
(re-establishing a persistent stream against a different vendor mid-call). Dograh's cheaper
complement is also still worth taking: graceful degradation rather than only failover — a dead tool
server marking itself unavailable instead of failing the call. **Effort: M**

**P1-3 · No max call duration and no spend controls** — **[FIXED, except spend caps]**
Nothing bounds a call's wall-clock length (grep: no `maxDuration`/`MAX_CALL`), and
`state.llmMessages` grows unbounded per turn (`orchestrator.service.ts:138,245,276,320`). There are
no budget/quota primitives anywhere. Combined with `assertProvidersConfigured` falling back to the
**operator's** env keys when a tenant has no BYOK key
([voice-agent.service.ts:585-591](../src/voice-agent/voice-agent.service.ts#L585)), a stuck or
malicious call bills the platform indefinitely. Retell defaults to 60 min, Vapi to 10 min.
*Fixed:*
- `armMaxDurationTimer` sets a per-session timer at `call.maxDurationMs`
  (`MAX_CALL_DURATION_MS`, default 60 min matching Retell; `0` disables). On expiry it publishes a
  fatal notice so the caller learns why, then ends the call with `endedBy: 'timeout'`. Cleared on
  teardown alongside the other session timers, and `unref()`'d so a call timer never holds the
  process open.
- `trimConversationHistory` keeps a sliding window of `call.maxHistoryMessages` (default 40),
  pinning the system prompt and dropping oldest turns first. Called once per turn at the single
  point every turn passes through, so the four `conversationHistory.push` sites don't each need it.
  **Correction (2026-09-23):** that trim had no effect. `session.conversationHistory` is never sent
  to the LLM; the prompt is built from `state.llmMessages`. The window now lives in
  `PromptBuilderService` (see KNOWN_ISSUES T3).

*Still open:* **per-owner spend caps.** The duration cap bounds a single call; it does not bound
a tenant running many. That plus the operator-key fallback is the remaining billing exposure, and
it pairs with the now-fixed signup throttle (P1-6). **Effort: M**

**P1-4 · The e2e suite does not run at all** — **[FIXED]**
`npm run test:e2e` fails immediately: `SyntaxError: Unexpected token 'export'` from untransformed
`uuid` ESM, via `src/livekit/livekit.service.ts:9` → `app.module.ts` → `test/app.e2e-spec.ts`.
Zero integration coverage existed. *Fixed:* `uuid` v14 and `@nestjs/jwt` are ESM-only, so
`transformIgnorePatterns` now lets ts-jest transpile them (a `moduleNameMapper` to a CJS build was
tried first and does not work — uuid 14 ships no CJS). Config moved to `test/jest-e2e.js` so the
non-obvious entries can carry their reasons, plus `setupFiles` pinning `PERSISTENCE_PROVIDER=memory`
before `AppModule` is imported (otherwise a developer's `.env` decides), and `forceExit` because
`@livekit/rtc-node` registers a native GC handle at import that app code cannot release (confirmed
with `--detectOpenHandles`).

The obsolete test — which POSTed `/voice-agent/start` and expected 200, needing real LiveKit
credentials — is replaced by 5 hermetic tests that need no network: the app boots, `/voice-catalog`
serves, global validation rejects unknown fields, unknown routes 404 without a stack trace, and
**the SSRF guard refuses a metadata URL through the real controller stack** in both IPv4 and
IPv4-mapped-IPv6 form. **Effort: S**

**P1-5 · The pipeline core is untested and lint is effectively disabled**
Coverage is **21.76%** overall; `voice-agent.service.ts` (1,889 lines — the entire call pipeline) is
at **0%**, as are `analytics.service.ts` (719), `livekit-rtc.service.ts` (696), `agents.service.ts`
(507), `twilio.service.ts`, and all of `auth/` and `account/`. `npx eslint "src/**/*.ts"` reports
**711 problems (646 errors)**; `npm run lint` runs with `--fix`, which masks the 238 non-autofixable
ones. Real defects inside that noise: `@typescript-eslint/no-misused-promises` at
[voice-agent.service.ts:1211](../src/voice-agent/voice-agent.service.ts#L1211) (a promise passed where
a void callback is expected — caption-stream errors are silently dropped),
`@typescript-eslint/await-thenable` at
[:1735](../src/voice-agent/voice-agent.service.ts#L1735), a floating promise at
[main.ts:34](../src/main.ts#L34), 69 `require-await`, 15 unused vars. *Fix:* CI running
`tsc --noEmit && eslint (no --fix) && jest`; characterization tests for the turn loop.
**Effort: L**

**P1-6 · No rate limiting; signup is open** — **[FIXED]**
No `@nestjs/throttler`, no lockout, no failed-attempt counter
([auth.controller.ts:18](../src/auth/auth.controller.ts#L18),
[auth.service.ts:34-44](../src/auth/auth.service.ts#L34)). Brute-forceable login, and unlimited
account creation defeats the per-owner concurrency cap (P1-3's billing exposure scales with it).

*Fixed:* `@nestjs/throttler` added with a global 120 req/min per-IP baseline, registered in
`AppModule` (not `AuthModule`) so it applies in **both** persistence modes — an unguarded memory-mode
app is precisely the one that should not also be unthrottled. Tighter limits where they matter:
signup **5/hour**, login **10/min**, and the custom-tool preview route **20/min** since it is the one
endpoint that makes an arbitrary outbound request on demand. The LiveKit webhook is `@SkipThrottle()`
— it bursts from a few IPs and dropping events desynchronizes session state. Verified end-to-end by
an e2e test that hammers the preview route until it gets a 429.

*Known limit, commented in code:* storage is in-memory, so limits are per-process and multiply by
replica count. Swap in the Redis storage provider when this runs on more than one instance.
**Effort: S**

**P1-7 · Suggestions module has no owner scoping** — **[FIXED]**
[suggestions.controller.ts:20-31](../src/suggestions/suggestions.controller.ts#L20) takes no
`@CurrentUser()`; `listForAgent` filters on `{ agentId }` alone. With another tenant's `agentId` a
user reads their call-derived suggestions, mutates status, and triggers billed LLM synthesis.

*Fixed:* all five routes take `@CurrentUser()`. Suggestions carry no `ownerId` of their own, so
`SuggestionsService.assertAgentOwned()` resolves it through the owning agent via
`AgentsService.get(agentId, ownerId)` — the pattern the agents module already uses. `updateStatus`
reads the row first to learn its agent, authorizes, *then* writes; a `findOneAndUpdate` on
`suggestionId` alone would have mutated another tenant's row before anyone checked.
Verified live: tenant B gets 404 on all five routes against tenant A's agent, while A gets 200.
**Effort: S**

**P1-8 · Globally-unique `agentId` causes cross-tenant squatting and 500s** — **[FIXED]**
[agent.schema.ts:17-18](../src/persistence/mongo/schemas/agent.schema.ts#L17) has
`@Prop({unique: true})` on `agentId`, but the disambiguation loop is owner-scoped
([agents.service.ts:123](../src/agents/agents.service.ts#L123)). Slugs derive from the display name,
so the first tenant to create "Support" owns `support` platform-wide; every later tenant gets an
unhandled Mongo E11000 → HTTP 500, which also leaks which slugs exist. **Important caveat on the
obvious fix:** `agent_tools` rows are keyed by `agentId` alone by explicit design
(`mongo-agent.repository.ts:106-119`, cascade delete at `:102`). Moving to a compound
`{ownerId, agentId}` key **without migrating `agent_tools` in the same change would turn every tool
query cross-tenant.**

*Fixed, as one change — that trap was real and was avoided:*
- `agents` unique index is now compound `{ownerId, agentId}`.
- `agent_tools` gains a required, indexed `ownerId`; its unique index becomes
  `{ownerId, agentId, toolName}`; and **all five tool queries** (list, upsert, findEnabled,
  deleteTool, plus the cascade `deleteMany`) now filter on it. The in-memory repository had the same
  flaw — both its maps are now keyed owner-first, so one owner's create can no longer silently
  overwrite another's agent.
- Duplicate key on create → **409** with an actionable message, instead of a 500 that also revealed
  the slug was taken by someone else.
- [scripts/migrate-agent-scoping.mjs](../scripts/migrate-agent-scoping.mjs) backfills
  `agent_tools.ownerId` from the owning agent and drops both superseded unique indexes — Mongoose
  creates new indexes but never removes old ones, so a leftover `agentId_1` would keep rejecting
  per-owner slugs that are now legal. It must run **before** the code deploys: the backfill is only
  unambiguous while `agentId` is still globally unique. Idempotent, supports `--dry-run`, and it
  fails loudly if any `(ownerId, agentId)` pair is already duplicated.

*Verified live against MongoDB:* dry-run, then applied (11 agents; 15 tool rows backfilled; both
indexes dropped), then re-ran as a clean no-op. Two tenants each created an agent with slug
`support`; tenant A's tool assignment on a same-named agent was invisible to tenant B.
**Effort: M**

**P1-9 · No outbound webhooks**
Retell and Vapi both post `call_started` / `call_ended` / `call_analyzed` (HMAC-signed, with retries).
We have inbound webhooks only (`grep webhook` → LiveKit receiver + a call-log step). Customers cannot
integrate a CRM without polling. Copy Dograh's shape rather than Retell's: deliveries are **durable DB
rows** driven by a queue job with bounded backoff plus a 5-minute cron sweeper that re-enqueues
overdue pending rows (`api/tasks/webhook_delivery.py`) — inline fire-and-forget HTTP loses events on
every restart. **Effort: M**

**P1-10 · Recordings go to local disk**
`writeFile(join(recordingsDir, callId + '.wav'))`
([recording.service.ts:129,141](../src/recording/recording.service.ts#L129)). Lost on container
restart, scattered across replicas, no retention policy, no lifecycle. Vapi supports S3/GCS/R2/Supabase;
Retell serves signed URLs with configurable expiry. **Effort: M**

### P2 — quality, parity and hygiene

- **P2-1 · No CI** — **[FIXED]** `.github/workflows/ci.yml` runs backend `tsc` + unit + e2e and frontend `tsc` + lint + build, on push to master and every PR, with concurrency cancellation. All six steps verified green locally. Lint is deliberately **report-only** for now (`|| true`): it carries ~640 pre-existing violations, and the note in the workflow says to drop that once the backlog clears so new violations start blocking. Crucially it does **not** use `npm run lint`, which passes `--fix` and exits 0. *Still open: no Dockerfile.* **S**
- **P2-2 · README was materially stale** — **[FIXED]** The "Placeholders (not yet production-ready)" table claimed LiveKit RTC join, STT, LLM and TTS were simulated stubs; all are real. Replaced with an accurate status table, a "Known gaps" section pointing here, and a rewritten API section (the documented `POST /livekit/token` no longer exists). **S**
- **P2-3 · BYOK ciphertext has no AAD.** AES-256-GCM with per-encrypt random IV and boot-time 32-byte validation is correct ([key-encryption.service.ts:26-36](../src/auth/crypto/key-encryption.service.ts#L26)), but nothing binds ciphertext to a user or provider — anyone with DB write access can transplant user A's key blob into user B's document. Add `setAAD(userId:provider)` and a version field. **S**
- **P2-4 · 30-day non-revocable JWTs.** `expiresIn: '30d'` ([auth.module.ts:24](../src/auth/auth.module.ts#L24)), no `jti`, no refresh, no invalidation on password change. `JWT_SECRET` is presence-checked but not strength-checked (contrast `ENCRYPTION_KEY`, which is length-validated). bcrypt cost is 10. **M**
- **P2-5 · Post-call analysis is summary + 3-way sentiment only** ([post-call-analysis.service.ts:42-44](../src/call-logs/post-call-analysis.service.ts#L42)). No custom structured extraction, no success criteria, not re-runnable. Both competitors have typed extractors. **M**
- **P2-6 · No eval/simulation harness.** Retell has `tests` with tool mocks; Vapi has Evals + Simulations + Scorecards. We have zero. For a voice agent this is the difference between shipping confidently and shipping blind. **L**
- **P2-7 · Missing conversation-quality features:** voicemail detection, call transfer, DTMF, backchanneling, silence nudges, IVR navigation. Table-stakes for outbound/telephony use cases. **L**
- **P2-8 · No outbound calling or batch campaigns.** Inbound-only today. **L**
- **P2-9 · No knowledge base / RAG.** No embeddings, no vector store. **L**
- **P2-10 · No tracing/APM and a free-text error taxonomy.** No OTel/Langfuse/Sentry. Competitors expose enumerated failure reasons (`disconnection_reason`, `endedReason` with fault attribution) — ours are free-text strings, so failures can't be aggregated or alerted on. The best model of the three is Dograh's `api/errors/failure.py` (verified first-hand): three orthogonal axes — `ErrorSource` {LLM, TTS, STT, TELEPHONY, TRANSPORT, WEBHOOK, INTEGRATION, TOOL, KNOWLEDGE_BASE, PLATFORM} × `ErrorType` {CONFIG, QUOTA, PROVIDER, SYSTEM} × **`ErrorOwner` {USER, OPERATOR}**, plus `redact_failure_message` at the log boundary and idempotent "already reported" marking. `ErrorOwner` is the high-value bit: it makes "our bug or the customer's bad API key?" answerable from a dashboard. We already have `classify-provider-error.ts` as the seam to grow this into. **M**
- **P2-16 · Voicemail detection, when built, should not be LLM-first.** Dograh's design (`answer_classification.py` + `AnswerSupervisor`) is regex-first over a `MachineSubtype` precedence chain, LLM only on `UNKNOWN` under a hard `classify_budget_ms: 3000` budget, plus a duration shortcut that releases any sub-2500 ms first turn as human with no LLM call at all. Verified defaults: `listening_window_ms 1200`, `human_utterance_max_ms 2500`, `machine_utterance_cap_ms 25000`, `screening_wait_ms 30000`, `max_screening_rearms 2`. They also persist the regex verdict alongside the final one so misses become new patterns. Relevant to P2-7. **L**
- **P2-11 · Tool response fully buffered before the size cap** (`response.text()` at [custom-http-tool.service.ts:159](../src/orchestration/tools/custom/custom-http-tool.service.ts#L159), cap applied after) — heap exhaustion from a hostile endpoint. `read-body-chunks.ts` already exists for streaming. **S**
- **P2-12 · No compliance controls.** No PII redaction, no retention policy, no signed artifact URLs. Both competitors treat these as first-class. **L**
- **P2-13 · No tool retry/backoff, no config versioning, no SDK.** **M each**
- **P2-14 · `Range` header parsing can 500** — `parseInt` of a malformed range yields `NaN` into `createReadStream` ([call-logs.controller.ts:262-266](../src/call-logs/call-logs.controller.ts#L262)). **S**
- **P2-15 · No `helmet`, no explicit CORS, no `enableShutdownHooks()`** ([main.ts:18-31](../src/main.ts#L18)). Missing shutdown hooks means in-flight calls are killed abruptly on deploy. **S**

---

## 5. Fix these first

> **Status: steps 1-4 done, step 5 partly done.** P1-2 (TTS fallback), P1-3 (duration cap +
> history window) and P1-6 (rate limiting) have since landed too. What remains, in order:
> **P1-5** coverage on `voice-agent.service.ts` and the lint backlog · **P1-7** suggestions IDOR
> (small) · **P1-8** `agentId` uniqueness, which must migrate `agent_tools` in the same change ·
> **P1-9** outbound webhooks · **P1-10** recordings off local disk · then per-owner spend caps and
> LLM/STT fallback.

Ordered so each step makes the next safe, and so the two cheap-but-catastrophic items land before anything slow.

**1. P0-1 — make insecure-by-default impossible (S).**
One boot-time assertion. Until this lands, every other security fix is theatre: the shipped default
config has no auth at all, so a misconfigured deploy bypasses all of it. Cheapest fix in the audit
with the largest blast radius.

**2. P0-2 — close the SSRF (M).**
Highest severity: reads cloud IAM credentials and returns them in the HTTP response. Independent of
the others, so it can run in parallel. Do the redirect loop, the CIDR rewrite, and the missing
`@CurrentUser()` together — they're one code path.

**3. P0-3 + P0-4 — put `ownerId` on the control plane (S + M).**
Batch these: they're the same class of bug (missing tenant scoping) in three controllers, and the fix
is the same shape. P0-3 is a handful of lines. Do P0-3 first, then delete `/livekit/token`, then map
Twilio numbers to owners.

**4. P0-5 + P1-1 — secrets out of logs, webhook unblocked (S + S).**
Both one-liners, both currently causing damage on every call: P0-5 writes customer secrets to your log
store continuously, and P1-1 means inbound SIP is simply broken in production while silently leaking
concurrency slots. Pairing them gives one small, high-value PR.

**5. P1-4 + P1-5 — get a CI gate up (S, then L).**
Fix the e2e transform first (small), then wire CI running `tsc --noEmit`, `eslint` *without* `--fix`,
and `jest`. This is last in order but not in importance: everything above is a one-time fix, and
without a gate the repo drifts straight back. Start the gate accepting current lint debt as a
baseline and ratchet, rather than blocking on 646 errors. The 0%-covered `voice-agent.service.ts` is
the long tail — begin with characterization tests on the turn loop.

**Deliberately *not* in the top 5:** provider fallback (P1-2), max call duration (P1-3) and outbound
webhooks (P1-9) are the most valuable *feature* work, and P1-3 has real billing exposure — but every
item above is either a live security hole, a currently-broken production path, or the gate that keeps
them fixed. Correctness and security before capability, as instructed.

---

## 6. What is already good

Worth stating so it doesn't get refactored away:

- **`call-logs` is exemplary multi-tenancy** — every route takes `@CurrentUser()`, every service
  method takes `ownerId`, the repo filters on it, and transcript/recording re-verify before serving.
  Use it as the template for fixing P0-3/P0-4.
- **NoSQL injection is explicitly defended** (`cleanAgentId`, `call-logs.controller.ts:302-318`).
- **Frontend security is the strongest layer**: httpOnly cookie, server-side BFF proxy, no token in
  the client bundle, no XSS sinks, `sameSite=lax`.
- **Latency instrumentation beats Vapi's** — 11 milestones including LLM first-token and TTS
  first-chunk, which is exactly the right granularity for a voice agent.
- **BYOK secrets are encrypted at rest with AES-256-GCM** (`key-encryption.service.ts`), with a
  boot-time 32-byte key check. This is genuinely **better than Dograh**, whose `credential_data` is a
  plain JSON column protected only by presentation-layer masking, despite a code comment claiming
  otherwise. Add AAD (P2-3) and this is the strongest secret handling of the four.
- **The voice-config catalog** (`src/tts/voice-catalog.ts`) is closer to Dograh's registry pattern
  than to Retell's flat model, and is the right foundation. The two things Dograh does on top, both
  cheap and both directly applicable to the existing catalog: `model_options` as schema metadata
  (`{model → allowed voices/languages}`) instead of frontend conditionals, and shipping the config
  schema itself to the UI so adding a provider needs zero frontend change.
- **Guardrails are layered properly** — prompt instruction + rules + LLM classifier, with an explicit
  comment that neither layer is trusted alone.
- **Per-call resource cleanup is thorough** (7 services released on session end) and there's a
  conversation-orphan sweeper.

---

## 7. Assumptions

1. **Production runs `PERSISTENCE_PROVIDER=mongodb`.** Every severity above assumes this. In memory
   mode there is no auth and all IDOR findings collapse into "everything is public" (P0-1).
2. **The deployment is multi-tenant**, i.e. mutually untrusting accounts share an instance. If this is
   single-tenant/internal, P0-3, P0-4, P1-7 and P1-8 drop to P2 — but P0-1, P0-2 and P0-5 do not.
3. **`.env` was not read.** Actual `JWT_SECRET` strength, `CUSTOM_TOOL_ALLOWED_HOSTS` and
   `PERSISTENCE_PROVIDER` in the real deployment are unknown; findings assume documented defaults.
4. **No reverse proxy is assumed** to supply rate limiting, CSP or HSTS. If one does, P1-6 and P2-15
   soften.
5. The server probed on `localhost:3000` was a pre-existing dev process, not one I started (mine
   failed to bind). It was running current code and an active auth guard.
6. Effort sizes are S ≈ <½ day, M ≈ 1-3 days, L ≈ >1 week, for someone familiar with the codebase.
7. **Measured against the working tree, not clean `HEAD`.** At audit time the tree carried
   uncommitted changes from earlier in the same session (the `VoiceConfig`/voice-catalog redesign and
   the live error-notice feature). So the 120 tests / 22 suites include `voice-catalog.spec.ts`,
   `tts.service.spec.ts` and `deepgram-stt.provider.spec.ts`, which are not yet committed, and the
   21.76% coverage figure is *with* those. Coverage against committed `HEAD` is slightly lower. The
   ESLint count and the broken e2e suite are unaffected — both predate those changes.

## 8. Verified vs unverified

**Verified first-hand (fetched or executed by me):**
✔ Retell `create-agent` and `list-voices` field sets (fetched from `docs.retellai.com`).
✔ Vapi `voice.fallbackPlan.voices[]` structure and the multilingual model (fetched from `docs.vapi.ai`).
✔ Dograh `registry.py` / `resolve.py` / `ai_model_configuration.py` / `routes/user.py` (source read),
plus `errors/failure.py` and `schemas/answer_supervisor.py` re-verified independently via
`raw.githubusercontent.com` — both matched the delegated agent's report exactly, including the
`AnswerSupervisorConfig` defaults quoted in P2-16.
✔ All of our-repo claims (file reads).
✔ Test results (120 pass / 22 suites), coverage 21.76%, ESLint 711 problems, e2e `SyntaxError`.
✔ LiveKit webhook 401 (live probe).

**Unverified — treat with caution:**
- **Most of the Dograh column beyond the six files above** comes from a delegated source-read of
  ~124 files. I spot-checked two of its load-bearing claims and both held, so I rate it reliable —
  but individual `path::symbol` citations for pipeline, telephony and campaign internals were not
  personally re-read.
- **Dograh DTMF: recorded as ❌ but genuinely uncertain.** The only hit was an aspirational comment
  (`api/enums.py:234`, "future: dtmf_input"). It may exist in their vendored Pipecat fork, which was
  not read. Do not treat the ❌ as established.
- **Dograh secrets-at-rest being plaintext** is likely-but-unconfirmed: the column is plain JSON and
  no encryption was found on the paths read, but `routes/credentials.py` was not read. This matters
  because §6 cites it as a point where we are ahead.
- Dograh's `ui/` app, `service_factory.py` and `pipecat_engine.py` in full, quota/billing internals,
  and the ARI/Asterisk provider were not read.
- Retell: warm-transfer schema, LLM/STT fallback, BYOK modelling, PCI posture, sub-org tenancy,
  self-hosting, webhook retry policy and signature format (search-only), compliance list (search-only),
  all pricing figures (third-party aggregators, indicative only).
- Vapi: webhook retry policy, `model.fallbackModels[]` (search-only), SOC 2, KB chunking params,
  per-call latency percentiles, exact `transferPlan.mode` and `voicemailDetection` enum literals.
- Whether live Mongo indexes actually match the schema decorators (`autoIndex` behaviour not inspected).
- Whether `web/next.config.*` adds security headers — the file was not located.
- The exact `Authorization` header format LiveKit Cloud sends. This does **not** affect P1-1's
  conclusion: both possible formats fail the guard, and the 401 was reproduced live.
