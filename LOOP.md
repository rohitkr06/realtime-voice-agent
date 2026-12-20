# Autonomous loop: operating manual

Every scheduled run starts with no memory. Read this file, then `STATE.md`, the newest file in
`REPORTS/`, `BACKLOG.md`, and `CLAUDE.md` (project rules). Then run one cycle.

## Where it runs

A cloud scheduled task, Monday to Friday, 10:00–20:00 Asia/Kolkata, every 2 hours (D-008).
Each run gets a fresh Linux checkout of the repo. Ignore what CLAUDE.md says about PowerShell:
the cloud shell is bash. `npm ci` first (root; `web/` too if the task touches it).

Memory files only reach `master` when the owner merges a PR, so `STATE.md` can be behind. Before
planning, list the loop's open PRs (`auto/*` branches) and read their reports: that is the work
still waiting for review. Never redo or contradict a task that is in an open PR.

## Where to work

- Each cycle: `git fetch origin`, new branch `auto/<YYYYMMDD-HH>-<slug>` from `origin/master`.
- Exactly one PR per cycle. It carries the task's code + tests **and** the updated memory files.
  A cycle that ships no code still opens a PR with just the memory files (report, STATE).
- **The owner merges, not the loop** (D-006). If 2 or more loop PRs are already open, don't
  start a task: save a short report saying so, email it only if the oldest PR has waited more
  than a day, and stop.
- Pick tasks that don't touch files an open loop PR touches, so PRs never conflict.

## The cycle

1. **Health check.** `node scripts/metrics.mjs --gate` on fresh `origin/master`.
   - If the gate says the baseline was recorded on another platform: this cycle's task is
     re-recording it (`node scripts/metrics.mjs --baseline` on unchanged `origin/master`, three
     runs first to check the numbers are stable), in a memory-only PR. Nothing else that cycle.
   - If anything else fails (typecheck, unit, e2e, conversation, latency over the gate), the
     task this cycle is fixing it: the Debugger goes first.
2. **Planner** (subagent). Input: STATE.md, last report, open loop PRs, BACKLOG.md, failing
   tests. Picks ONE small task: broken > regression > top unblocked backlog item. Skips
   `needs-decision` and `blocked`. Writes the plan into the report draft: task, acceptance
   criteria, test plan, files expected to change. If a task needs an architectural change:
   write a **PROPOSAL** in DECISIONS.md, mark it `needs-decision`, stop.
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
7. **Gate, then hand over.** All of: `metrics.mjs --gate` passes (tests, coverage, latency, lint
   ratchet, conversation e2e) and the Reviewer approved. Then push the branch, open the PR with
   the report as its description, and leave it for the owner. Never merge. If the gate fails:
   fix or revert, never open a PR that fails it.
8. **Update memory** (in the same PR). STATE.md, BACKLOG.md (status, new items), DECISIONS.md
   (anything decided), `REPORTS/<YYYY-MM-DD-HH>.md`. If a KNOWN_ISSUES entry was fixed: tag
   `[FIXED <date>]`, update ROADMAP.md.
9. **Send the report** (see "Reporting" below).

## Reporting

- Always saved as `REPORTS/<YYYY-MM-DD-HH>.md` in the cycle's PR.
- **Emailed** to the owner with the Gmail connector only when there is something for them:
  a PR is ready to review (subject `PR ready: <title>`, with the link), master is broken, a
  decision is needed, an issue was escalated, or a provider is out of credit. Quiet cycles are
  not emailed. The address is in the scheduled task's prompt; never write it into the repo.
- The **20:00 run** also writes and emails the daily summary: the day's reports, trends (tests,
  coverage, latency, lint), what's waiting on the owner, and the Improver's proposals.

## Paid API calls

Tests use fakes. Real STT/LLM/TTS calls are allowed only as the daily real-provider smoke check
(BACKLOG B17, once built), at most once per day, at the 20:00 run, with the keys the owner added
to the cloud environment. If a provider answers that the account is out of credit or over quota,
email the owner straight away (subject `Out of credit: <provider>`) and don't retry that
provider until the next day. Never put keys in the repo, a log, a report or an email.

## Hard rules

- Never push to `master`, never force-push, never rewrite history, never `--no-verify`.
- Never merge PRs: the owner does.
- Never deploy, touch billing/paid plans, rotate or expose secrets, delete data, or change
  anything outside the repo. Prepare it and ask in the report.
- Never commit `.env`, keys, tokens.
- Never disable, skip, weaken or delete a test to get green. Never lower a gate threshold.
- One task per cycle. Small diffs. No new dependencies without the owner's OK (Vitest for
  `web/` is approved, B13).
- Unsure about product direction: question in the report, take the safest option or skip.
- Same failure 3 runs in a row: stop work on it, mark it escalated, move on.
- The Improver runs once a day, in the 20:00 run: reads the day's reports, metrics trend and
  failures, adds proposals to BACKLOG.md with reasons. It never implements.

## Report format (phone-readable)

```
<🟢|🟡|🔴> <date hour> · <one-line headline>
Done: <task> · branch <name> · <PR #n ready for review | no PR: why>
Tests: unit <p>/<t> · e2e <p>/<t> · cov L<x>% (Δ) · latency p50 <a> / p95 <b> ms (base <c>/<d>)
Self-healed: <issue → fix> | none
Needs you: <PRs waiting / question / escalation> | none
Next: <task id + title>
Today: <n> PRs opened · <n> tests added · <n> bugs fixed
```
🟢 all gates green on master · 🟡 something degraded or escalated but master green ·
🔴 master broken (tests/typecheck/e2e fail).
