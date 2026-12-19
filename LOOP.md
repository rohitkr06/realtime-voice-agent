# Autonomous loop: operating manual

Every scheduled run starts with no memory. Read this file, then `STATE.md`, the newest file in
`REPORTS/`, `BACKLOG.md`, and `CLAUDE.md` (project rules). Then run one cycle.

## Where to work

- A dedicated worktree, never the owner's checkout (it has their uncommitted work):
  `git worktree add ..\LiveKit-POC-auto origin/master` once, then reuse it.
- Each cycle: `git fetch origin`, new branch `auto/<YYYYMMDD-HH>-<slug>` from `origin/master`.
- Exactly one PR per cycle. It carries the task's code + tests **and** the updated memory files.
  A cycle that ships no code still opens a PR with just the memory files (report, STATE).

## The cycle

1. **Health check.** `node scripts/metrics.mjs` on fresh `origin/master`. If anything fails
   (typecheck, unit, e2e, conversation, latency over the gate), the task this cycle is fixing
   it: the Debugger goes first.
2. **Planner** (subagent). Input: STATE.md, last report, BACKLOG.md, failing tests. Picks ONE
   small task: broken > regression > top unblocked backlog item. Skips `needs-decision` and
   `blocked`. Writes the plan into the report draft: task, acceptance criteria, test plan,
   files expected to change. If a task needs an architectural change: write a **PROPOSAL** in
   DECISIONS.md, mark it `needs-decision`, stop.
3. **Builder** (subagent). Implements only the plan on the cycle branch. Small commits. Tests
   with the code (pipeline changes get a scenario in `voice-agent.service.spec.ts`). Follows
   CLAUDE.md invariants.
4. **Tester** (subagent, fresh: gets the acceptance criteria and `git diff origin/master`, NOT
   the Builder's reasoning). Runs `node scripts/metrics.mjs --gate`. Writes extra edge-case tests
   the Builder missed, where relevant: silence, barge-in, noise (gate/interim patterns), accents
   (Hindi/Hinglish/Devanagari transcripts), network drops, STT errors, LLM timeouts/5xx, long
   calls. Reports pass/fail with the output as evidence.
5. **Debugger** (subagent, only on failure). Root cause, not symptom. Fix, hand back to the
   Tester. **Max 3 attempts per issue.** After the 3rd: revert the branch to `origin/master`
   (new commit, no history rewrite), log the issue in STATE.md "Escalated", flag it in the
   report.
6. **Reviewer** (subagent, fresh). Reviews the diff for bugs, security (secrets, unsafe input,
   tenant scoping, SSRF), performance (nothing awaited on the turn's critical path), quality, and
   whether it meets the acceptance criteria. Approve or reject with reasons. Reject → back to
   the Builder (counts toward the 3 attempts).
7. **Merge gate.** All of: `metrics.mjs --gate` passes (tests, coverage, latency, lint
   ratchet, conversation e2e), Reviewer approved, GitHub CI green on the PR. Then
   `gh pr merge --merge`. Otherwise do not merge: fix or revert.
8. **Update memory.** STATE.md, BACKLOG.md (status, new items), DECISIONS.md (anything decided),
   `REPORTS/<YYYY-MM-DD-HH>.md`. If a KNOWN_ISSUES entry was fixed: tag `[FIXED <date>]`,
   update ROADMAP.md.
9. **Send the report** (see STATE.md "Reporting" for channel).

## Hard rules

- Never push to `master`, never force-push, never rewrite history, never `--no-verify`.
- Never deploy, touch billing/paid plans, rotate or expose secrets, delete data, or change
  anything outside the repo. Prepare it and ask in the report.
- Never commit `.env`, keys, tokens. Tests use mocks; real STT/LLM/TTS calls per run: see
  STATE.md "Budget" (default 0).
- Never disable, skip, weaken or delete a test to get green. Never lower a gate threshold.
- One task per cycle. Small diffs. No new dependencies without the owner's OK.
- Unsure about product direction: question in the report, take the safest option or skip.
- Same failure 3 runs in a row: stop work on it, mark it escalated, move on.
- The Improver runs once a day (first cycle after 09:00 local): reads the day's reports,
  metrics trend and failures, adds proposals to BACKLOG.md with reasons. It never implements.
  That cycle also sends the daily summary.

## Report format (phone-readable)

```
<🟢|🟡|🔴> <date hour> · <one-line headline>
Done: <task> · branch <name> · <merged PR #n | not merged: why>
Tests: unit <p>/<t> · e2e <p>/<t> · cov L<x>% (Δ) · latency p50 <a> / p95 <b> ms (base <c>/<d>)
Self-healed: <issue → fix> | none
Needs you: <question / escalation> | none
Next: <task id + title>
Today: <n> merged · <n> tests added · <n> bugs fixed
```
🟢 all gates green on master · 🟡 something degraded or escalated but master green ·
🔴 master broken (tests/typecheck/e2e fail).
