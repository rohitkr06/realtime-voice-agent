# Orchestration & Guardrail Layer: Research and Phased Plan

What controls agent behavior today, how dograh (real code) and Retell/Vapi/Bland (public docs + one real engineering post) solve the same problems, and a phased plan to close the gap. Researched 2026-09-15.

---

## Part 1 — What we have today

**Orchestration** (`src/orchestration/orchestrator.service.ts`): one unstructured LLM loop. `PromptBuilderService.build()` concatenates the agent's free-text `systemPrompt` with a fixed block of hardcoded voice rules (`prompt-builder.service.ts:48-64` — "keep answers short," "never output raw JSON," "use tools only when needed") and the tool list. A single `while (loops < maxLoops)` loop (default 3) calls the LLM, executes any tool calls in parallel, and repeats. `ConversationState.currentStep` (`orchestration.types.ts:3-8`) is a flat enum (`listening|thinking|tool_running|speaking|ended`) — there's no concept of *which stage of the conversation* the agent is in beyond that.

**Guardrails** (`src/orchestration/guardrail.service.ts`): format-only. Rejects empty responses, rejects/replaces raw JSON, truncates anything over 500 chars for voice. No content policy, no PII handling, no topic restriction, no jailbreak defense, no way to say "this agent must never do X."

**Agent definition**: a mutable DB record (`agentId`, `systemPrompt`, `greeting`, provider defaults, `voiceId`, `voiceSpeed`, `language`, enabled tools). No versioning — editing a live agent's prompt changes it immediately for every call in progress and every call after, with no rollback.

**Reliability**: `fetchWithRetry` does one retry with jittered backoff per HTTP call (provider-level). At the orchestration level, any error just returns a fixed fallback string (`orchestrator.service.ts:370-375`). No escalation concept beyond an `end_call` tool.

**Observability**: `CallLogsService` captures raw events (`llm_response`, tool events, `guardrail_check`, etc.) and `PostCallAnalysisService` writes a fixed `{summary, sentiment}` pair per call via one LLM call (`post-call-analysis.service.ts:42-49`) — no custom extracted fields, no per-turn reasoning trace, no shareable audit view.

**Interruption policy**: real, working barge-in mechanics exist (`minVoiceMs`/`startHoldoffMs`/`backoffMs`, this session's work) — but they're global env config, not exposed per-agent.

---

## Part 2 — Research findings

### dograh (read from actual source, not docs — `%TEMP%\dograh`)

- **Real structured flow, not free text.** `WorkflowGraph` (`api/services/workflow/workflow_graph.py:226`) — typed nodes (`startNode`/`agentNode`/`endNode`/`globalNode`) connected by edges that become LLM-callable transition tools. Each node carries its own prompt, extraction rules, tool/document assignment, and flags like `allow_interrupt`/`delayed_start` (`workflow_graph.py:126-141`). Graph shape is structurally validated (cardinality per node type, no duplicate transition names) via `NodeSpec.graph_constraints`. At runtime the system prompt is still `global_node.prompt + node.prompt` concatenated (`pipecat_engine_context_composer.py:49-83`) — the win is in the *authoring/execution structure*, not in making the prompt itself smarter.
- **"Guardrails" are authoring-time, not runtime.** `api/services/voice_prompting_guide/topics/guardrails.py` is prompting *guidance* shown to whoever writes the agent — telling them to manually write rules like "if abusive, warn then end call" into the prompt — paired with an LLM-as-judge audit of the *authored prompt text* (`judge_question`, e.g. `forbids_fabrication`). There is no runtime content moderation, no PII redaction of conversation content, no jailbreak defense that inspects live LLM output. The only real redaction found is defensive log-hygiene (`_safe_log_value` masks `password`/`token`/`ssn` before logging — `transfer_resolver.py:65-94`), not caller-facing content control.
- **Real state machine.** `PipecatEngine` executes the graph node-by-node; each node's edges are exposed to the LLM as transition tools, so moving to a new conversational stage is a normal tool call the LLM decides to make. A distinct **answer/voicemail supervisor** (`answer_supervisor.py`) gates whether the workflow's LLM inference even runs until the call is classified human-vs-machine — a pre-conversation decision layer we don't have.
- **Real failure taxonomy.** `DograhFailure` (`api/errors/failure.py:139-162`) carries `source`/`type` (CONFIG/QUOTA/PROVIDER/SYSTEM)/`error_owner`/`retryable`. Failed workflow runs are captured structurally (`mark_workflow_run_failed`) rather than silently returning a generic string. No evidence of an in-call turn retrying with a *different strategy* on live-turn LLM failure — that part is about as thin as ours.
- **Real tracing.** A QA subsystem builds a structured per-call conversation trace (node summaries, whole-call metrics) wired into Langfuse/OpenTelemetry, giving each turn's reasoning a shareable trace URL.
- **Real versioning.** `WorkflowDefinitionModel` (draft/published/archived, `version_number`) with `WorkflowModel.released_definition_id` pointing at the live version — full agent-definition version history.

### Retell / Vapi / Bland (public docs) + one real engineering post

- **Every platform converged on node+edge conversation graphs**: Retell's "Conversation Flow" (Conversation/Subagent/Function/Logic/End nodes + Global Nodes reachable from anywhere for "callbacks and human handoff"), Bland's "Pathways" (explicit decision tree), Vapi's "Workflows." Notably, **Vapi is deprecating Workflows for "Squads"** — their own migration notes admit node graphs "aren't yet capable of acting as truly autonomous agents that can maintain awareness of the current node's instructions [and] understand all possible next steps." Squads use explicit stage-based agent handoffs instead, with a shared cross-agent variable bag for the lifetime of the call.
- **Guardrails are thin everywhere, not just for us.** Retell has a named "guardrails" feature (catch prohibited topics/jailbreaks, "replacing them with a safe message instead of ending or transferring the call") — but Retell's own community forum has a thread reporting it ineffective against real jailbreak attempts. No declarative "disallowed topics" schema was found on either platform's docs — it's a toggle, not a policy engine. **This means a real, working content-policy layer is a genuine differentiator, not table stakes we're behind on** — even market leaders haven't nailed it.
- **PII redaction is real and shippable.** Retell redacts PII from both transcripts and recordings with configurable storage level (everything / exclude PII / basic only) and per-agent retention (1 day–2 years).
- **Interruption sensitivity is per-agent configurable, not global.** Retell: a single `interruption_sensitivity` scalar (0–1). Vapi is more granular — a "Stop Speaking Plan" choosing VAD vs. word-count-based detection, a `backoffSeconds` recovery window, and explicit backchannel handling ("acknowledgment phrases that shouldn't trigger a full interrupt"). We already built the underlying mechanics this session (`minVoiceMs`/`startHoldoffMs`/`backoffMs`, content-word vs. speech-duration confirm) — it's just not surfaced per-agent.
- **Tool-call reliability is a real configurable policy on Vapi**: async mode, per-tool timeout (default 20s, configurable to 300s), documented fallback behaviors for 4xx/5xx/timeout/malformed-JSON. Neither platform documents a "confirm before executing this sensitive tool" primitive (that pattern exists on Mistral/AWS Bedrock, not here) — a plausible differentiator.
- **Escalation is graph-native.** Vapi's Squads have a dedicated Handoff Tool with warm transfer (AI-generated context summary to the receiving agent) vs. cold transfer (immediate, predefined message), plus a `fallbackPlan` if the transfer itself fails.
- **Pre-deployment testing is real and CI-relevant.** Retell's "LLM Simulation Testing": an AI plays the caller against saved test cases, each graded pass/fail with a written explanation, with outbound tool calls mockable — an API-accessible regression suite. Vapi's "Evals" do the same (mock conversations, validate tool-call correctness), with documented best practice to "version control evals alongside assistant configs." **We have nothing here at all** — a prompt change ships live with zero regression testing.
- **Observability**: Retell's "Post-Call Analysis" writes structured typed fields (Boolean/Text/Number/Enum, not just summary+sentiment) onto the call record. Both platforms' testing frameworks double as an observability tool for pre-production validation.
- **Versioning is real on Retell**: explicit draft/publish, version numbers, and — notably — the ability to lock a *specific* version to a phone number or environment tag, so a live deployment never moves under you mid-edit.
- **The one genuine engineering deep-dive found** — Vapi's "How we solved latency at Vapi" blog post — is about LLM *provider* reliability, not orchestration/guardrails per se, but it's the most concrete production technique in the whole research pass: they observed real cross-deployment instability ("a model that performs well on a Friday night can be unusable on Monday morning" across 40+ Azure deployments) and solved it with **exploit/explore routing** — send most traffic to the currently-fastest deployment, a small statistically-significant slice to test others, and **cancel-and-refire**: if the fastest deployment's request takes too long, cancel it and immediately fire the same request at the next-fastest deployment, using historical per-deployment stddev rather than a fixed timeout. Result: "over 1000ms P95 latency reduction." This is a reliability technique worth adapting, separate from the guardrail/flow-graph work.

---

## Part 3 — Gap analysis

- **Gap 1: Conversation is one monolithic prompt, not a structured flow.** Current: `prompt-builder.service.ts:35-65`, single LLM loop. Reference: dograh's `WorkflowGraph`, Retell's Conversation Flow, Vapi Workflows/Squads, Bland Pathways — every serious platform converged on this. Why better: stage-scoped prompts and tool sets, explicit transitions, and a structure that's actually testable turn-by-turn, instead of one prompt that has to encode the entire conversation's logic in prose and hope the LLM follows it.

- **Gap 2: No content-policy/guardrail layer beyond format checks.** Current: `guardrail.service.ts` (empty/JSON/length only). Reference: dograh's authoring-time LLM-judge audit + Retell's catch-and-replace guardrail (real, but self-reportedly unreliable) + Retell's PII redaction. Why better: even the market leaders' runtime guardrails are thin and reportedly imperfect — a genuinely working version (disallowed-topic detection before speaking, PII redaction in transcripts, a hardened system-prompt template resistant to common jailbreak patterns) is a real differentiator, not catch-up work.

- **Gap 3: No agent-definition versioning.** Current: agent record is mutable in place, no history, no rollback. Reference: dograh's `WorkflowDefinitionModel` (draft/published/archived + version number), Retell's draft/publish with version-locking to a phone number. Why better: editing a live agent's prompt today changes behavior for in-progress and future calls immediately, with zero rollback path if the new prompt turns out to be broken.

- **Gap 4: No universal/global intent handling.** Current: only an `end_call` tool; nothing reachable from every conversational state for "I want a human," "repeat that," frustration detection. Reference: Retell/dograh Global Nodes, Vapi Squads' Handoff Tool with warm/cold transfer + failure fallback. Why better: these intents can happen at any point in a conversation and shouldn't have to be re-encoded into every stage's prompt individually.

- **Gap 5: Tool-call reliability isn't a configurable policy.** Current: `tool-execution.service.ts` has a fixed timeout + abort composition (solid baseline from earlier work this session) but no per-tool timeout override, no async mode, no "confirm before executing" for sensitive actions. Reference: Vapi's per-tool timeout/async/fallback config. Why better: a weather lookup and a payment-cancellation tool have very different latency and risk profiles; one policy can't serve both.

- **Gap 6: No pre-deployment testing/eval framework.** Current: nothing — a prompt or flow edit ships live untested. Reference: Retell's LLM Simulation Testing (scripted caller, pass/fail grading, mockable tool calls, CI-accessible), Vapi Evals. Why better: this is the difference between finding a broken prompt change in a real customer call versus in a regression suite.

- **Gap 7: Interruption policy is global, not per-agent.** Current: `BARGE_IN_MIN_VOICE_MS` etc. are env-level. Reference: Retell's `interruption_sensitivity`, Vapi's Stop Speaking Plan — both per-agent. Why better: we already built the real mechanics this session (content-word vs. speech-duration confirm, start holdoff); this gap is almost entirely "surface it as per-agent config," reusing the exact pattern already built for `voiceSpeed`.

- **Gap 8: No structured decision trace / rich post-call analysis.** Current: `post-call-analysis.service.ts` writes a fixed `{summary, sentiment}` pair; raw events exist in call logs but aren't assembled into an auditable per-turn trace. Reference: dograh's Langfuse/OTEL trace-per-call, Retell's typed custom-field post-call analysis (Boolean/Text/Number/Enum). Why better: "why did the agent do that on this specific call" currently means manually reading raw JSON logs; a structured, queryable trace is what's actually needed when debugging a live incident.

- **Gap 9: No LLM-provider reliability routing.** Current: one retry with jittered backoff, no cross-deployment awareness. Reference: Vapi's documented exploit/explore routing with cancel-and-refire, addressing real observed provider instability. Why better: this is the single most concrete, evidence-backed reliability technique found in the entire research pass — not a guess, a documented production fix for a real, measured problem (LLM latency variance is often the single biggest contributor to a call "feeling slow").

---

## Part 4 — Phased plan

Sequencing: Phase 1 is standalone and highest-value-to-effort. Phase 2 is small and independent (reuses an existing pattern). Phase 3 (versioning) should land *before* Phase 4 (flow graph) — don't add structural complexity without a rollback safety net first. Phase 5 is graph-dependent (needs Phase 4's node concept for "reachable from anywhere"). Phase 6 depends on Phases 1 and 4 existing (there need to be real guardrail/flow behaviors worth writing regression tests against). Phase 7 is continuous and largely independent — could start alongside Phase 1.

### Phase 1 — Guardrail layer v1 (content policy, not just format)
Real runtime content policy: disallowed-topic detection before an LLM response reaches TTS (catch-and-replace, matching Retell's pattern but aiming to actually work), PII redaction in transcripts/logs (matching Retell's redaction categories), and a hardened system-prompt template resistant to common prompt-injection/jailbreak patterns. Extends `guardrail.service.ts` from a format checker into a real policy checker. This is the most direct answer to "what an agent should/shouldn't say."

### Phase 2 — Per-agent behavioral policy config
Surface the barge-in mechanics already built this session as per-agent settings (interruption sensitivity, following Retell's simple-scalar or Vapi's more granular VAD/word-count model — a decision to make with you), plus per-tool policy fields (timeout override, async mode, confirm-before-execute flag for sensitive tools). Reuses the exact plumbing pattern already proven for `voiceSpeed` this session — low risk, high leverage.

### Phase 3 — Agent definition versioning
Draft/published/archived states for agent definitions, version history, and the ability to lock a specific version to a phone number or deployment so live calls never shift under an in-progress edit. Foundational safety net before Phase 4 adds real structural complexity to what an "agent" is.

### Phase 4 — Structured conversation flow (node/edge graph)
The big one. A conversation modeled as connected nodes (each with its own prompt scope, tool assignment, and transition conditions exposed to the LLM as callable transitions — the pattern every platform researched converged on), replacing the single monolithic system prompt. Needs its own detailed sub-design (node types, backward compatibility with existing free-text agents, authoring surface) — flagged as a decision point, not prescribed here.

### Phase 5 — Universal intent handling + escalation
Global nodes/handlers reachable from any conversation stage for cross-cutting intents (request for a human, repeat, frustration/complaint detection), plus a real transfer-to-human primitive with warm (context-summary) and cold (immediate) modes and a fallback if the transfer itself fails — matching Vapi's Handoff Tool pattern. Depends on Phase 4's node concept.

### Phase 6 — Eval / simulation testing framework
A scripted-conversation regression suite: an LLM plays the caller against saved test scenarios, tool calls are mockable, each run grades pass/fail. Run before shipping a prompt/flow/guardrail change, ideally CI-gated. Matches Retell's LLM Simulation Testing and Vapi's Evals — the single biggest "how do we know we didn't just break this agent" gap we have today.

### Phase 7 — Observability: decision trace + LLM reliability routing
Two related tracks under one observability phase: (a) a structured, queryable per-turn decision trace (why the agent said/did what it did on a specific call — extending call-logs' raw events into an assembled, auditable view, and richer post-call analysis with custom typed fields rather than just summary+sentiment), and (b) LLM-provider reliability routing adapted from Vapi's exploit/explore + cancel-and-refire approach, addressing real measured provider latency variance rather than guessing at a fix.

---

## Open decisions before implementation

These are genuine product/architecture choices the research didn't settle for us — flagging rather than silently deciding:

1. **Phase 4's authoring surface**: visual graph builder, JSON/YAML definition, or both? This has real UI-design implications beyond backend work.
2. **Phase 4's backward compatibility**: do existing single-prompt agents get auto-migrated into a one-node graph, or do the two models coexist?
3. **Phase 2's interruption-sensitivity model**: Retell's single scalar (simple) vs. Vapi's multi-parameter Stop Speaking Plan (more control, more surface area)?
4. **Phase 1's guardrail mechanism**: a second LLM call to classify/screen the response before speaking it (accurate, adds latency) vs. rule/pattern-based checks (fast, less accurate) vs. both, tiered by risk?
