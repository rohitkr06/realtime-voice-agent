# Decisions

Newest last. Each entry: what, why, what it costs. Proposals that need the owner's approval are
marked **PROPOSAL** and nothing is built until they are approved.

---

### D-001 · 2026-12-19 · Memory files live in the repo root
`STATE.md` (status), `BACKLOG.md` (tasks + acceptance criteria), `DECISIONS.md` (this file),
`REPORTS/` (one report per run, `REPORTS/metrics/*.json` raw numbers, `REPORTS/baseline.json`).
Every run starts cold, so these files are the only memory between runs.

### D-002 · 2026-12-19 · End-to-end conversation test fakes only the network edges
`test/conversation.e2e-spec.ts` boots the real `AppModule` (memory persistence) and goes
through `POST /session/start` → turn detection → orchestrator → OpenAI LLM/TTS adapters → tools →
guardrails → call logs. Faked: LiveKit (room + RTC), STT (events emitted directly) and `fetch`
(api.openai.com answered from a script; **any other host throws**, so a test can never reach a
paid API). Scripted *text* turns, not audio: STT is a third-party model and its accuracy isn't
ours to test; feeding audio would only test the fake.
*Cost:* accents/background noise can't be exercised end to end; they are covered at the
STT-event level (noise gate, interim/final patterns) in the unit harness.

### D-003 · 2026-12-19 · Latency metric and gate
Measured: per-turn `totalResponseLatencyMs` (caller stopped → first audio handed to LiveKit) over
8 turns of the scripted conversation, with injected provider delays (LLM first token 120 ms, TTS
first byte 60 ms). That isolates what *our* pipeline adds (confirm window, orchestration, DB on
the path), which is what a code change can regress. Real provider latency is not measured in CI
(costs money, needs keys, varies by the minute).
Gate: p50 and p95 each ≤ max(baseline × 1.05, baseline + 15 ms). The +15 ms floor exists
because Windows timers tick at ~15 ms, so a pure 5% band on a ~400 ms wall-clock number fails on
noise.

### D-004 · 2026-12-19 · Coverage and lint gates
Coverage = Jest unit coverage (lines/statements/branches/functions), must not drop by more than
0.05 pp (deleting dead code can shift a ratio by a hair). Lint has a backlog of ~1,000 errors, so
the gate is a ratchet: the error count may not rise (BACKLOG B10 brings it down).

### D-005 · 2026-12-19 · The loop's roles run as subagents
Planner, Builder, Tester, Debugger, Reviewer, Improver are separate subagent runs with their own
brief. The Tester gets the task's acceptance criteria and the diff, never the Builder's
reasoning. The Reviewer gets the diff + acceptance criteria and can reject. The orchestrating run
only routes between them and enforces the gate.

### D-006 · 2026-12-19 · Merging (pending owner approval)
Work happens on `auto/<id>-<slug>` branches, pushed, with a PR to `master` (repo history merges
PRs). Merge only via `gh pr merge --merge` after the local gate passes, GitHub CI is green and the
Reviewer approved. Never push to `master`, never force-push, never rebase published branches.

### D-007 · 2026-12-19 · The loop works in its own git worktree
`..\LiveKit-POC-auto`, not the owner's checkout, which has uncommitted work and untracked
design hand-off folders. Each cycle is one PR carrying code, tests and the updated memory files;
a cycle with no code still opens a memory-only PR, so nothing ever lands on `master` without a
PR.

### D-008 · 2026-12-19 · Scheduling and reporting (pending owner answers)
Options: a local scheduled task (this PC must be on, Claude app open, Windows-native test run)
or a cloud routine (runs without the PC, Linux, needs GitHub access). Reports go to `REPORTS/`
always, plus the owner's chosen channel (Gmail connector or push notification).

### D-009 · 2026-12-19 · `eslint` added to `web/` devDependencies
CI's frontend job runs `npx next lint --dir src`. `web/` had an `eslint.config.mjs` but no `eslint`
package, so the job failed on every `master` merge from #68 on (`ESLint must be installed`).
Dropping the lint step would weaken a check, so we added `eslint@^9` instead. The config still
has no rules and `eslint-config-next` isn't added: that's a lint-policy change for its own task,
not part of fixing CI.
