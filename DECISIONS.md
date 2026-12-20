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

### D-006 · 2026-12-19, decided 2026-12-20 · The owner merges every PR
Work happens on `auto/<id>-<slug>` branches, pushed, with a PR to `master`. The loop opens the PR
once the local gate passes and the Reviewer approved, emails the owner, and never merges itself.
Never push to `master`, never force-push, never rebase published branches. Because PRs wait for
review, the loop stops starting tasks while 2 of its PRs are open, and picks tasks that don't touch
an open PR's files.

### D-007 · 2026-12-19 · The loop works in its own git worktree (superseded by D-008: cloud runs)
`..\LiveKit-POC-auto`, not the owner's checkout, which has uncommitted work and untracked
design hand-off folders. Each cycle is one PR carrying code, tests and the updated memory files;
a cycle with no code still opens a memory-only PR, so nothing ever lands on `master` without a
PR.

### D-008 · 2026-12-19, decided 2026-12-20 · Cloud schedule, email reports
A cloud scheduled task, weekdays 10:00–20:00 Asia/Kolkata every 2 hours, so the owner's laptop
can stay off while they're at the office. Every 2 hours rather than hourly because the owner
reviews each PR; hourly would pile PRs up. Runs are Linux, so D-007's worktree no longer applies
(each run has its own checkout) and the latency baseline is re-recorded there (`metrics.mjs` now
stores the platform and refuses to compare across platforms). Reports: always in `REPORTS/`,
emailed only when something needs the owner, plus a daily summary from the 20:00 run. The email
address lives in the scheduled task's prompt, not the repo.

### D-009 · 2026-12-19 · `eslint` added to `web/` devDependencies
CI's frontend job runs `npx next lint --dir src`. `web/` had an `eslint.config.mjs` but no `eslint`
package, so the job failed on every `master` merge from #68 on (`ESLint must be installed`).
Dropping the lint step would weaken a check, so we added `eslint@^9` instead. The config still
has no rules and `eslint-config-next` isn't added: that's a lint-policy change for its own task,
not part of fixing CI.

### D-010 · 2026-12-20 · Owner's product decisions
- Guardrail classifier timeout (B6): **fail-closed**, speak the refusal line.
- Web test runner (B13): **approved**, Vitest as a `web/` devDependency.
- Barge-in default (B15): **stays off**. Revisit with the owner once noise and echo tests exist.
- Retention (B16): **keep everything** for now. No TTL, no deletion. Revisit before real customers.
- Paid API calls: **the minimum**, one daily smoke check (B17). Tell the owner at once when a
  provider is out of credit.
