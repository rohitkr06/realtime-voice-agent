# State

**Updated:** 2026-12-29 20h · **Status:** 🟡 loop approved, first cloud run pending.
Master is green, but one suite is flaky (B1).

## Health on `master` (3653d18)

| Check | Result |
|---|---|
| Typecheck (`tsc`) | clean |
| Unit tests | 400/400 on the B2 branch (375 on master) |
| E2E | 10/10 (8 smoke + 2 scripted conversation) |
| Coverage (unit) | lines 47% · statements 45.7% · branches 40.5% · functions 41.95% |
| Latency (scripted, injected 180 ms) | p50 189 ms · p95 191 ms: the pipeline adds ~9 ms |
| Error log lines in e2e | 0 |
| Lint | 1,073 errors, 108 warnings (backlog; gate blocks increases) |
| Web | not measured by the gate; has no tests (B13). CI's frontend job had been red on `master` since at least #68: `next lint` found no `eslint` in `web/`. PR #73 adds it as a devDependency (D-009) |

Baseline: [REPORTS/baseline.json](REPORTS/baseline.json). Gate: `node scripts/metrics.mjs --gate`.

## Last run

2027-01-01 14h: B19 getEnabledToolConfig 404 for foreign/missing agent, see [REPORTS/2027-01-01-14.md](REPORTS/2027-01-01-14.md). Before that: 2026-12-30 20h: B9 livekit-rtc.service playback invariant tests, see [REPORTS/2026-12-30-20.md](REPORTS/2026-12-30-20.md). Before that, 2026-12-30 10h: B8 STT reconnect replay buffer, see [REPORTS/2026-12-30-10.md](REPORTS/2026-12-30-10.md). Before that: 2026-12-29, owner-requested launch blockers (interactive session, no REPORTS file): PRs #83 to #87. Before that, 2026-12-29 10h: B6 guardrail classifier timeout (merged, #82), see [REPORTS/2026-12-29-10.md](REPORTS/2026-12-29-10.md). Setup: [REPORTS/2026-12-19-setup.md](REPORTS/2026-12-19-setup.md).

## In progress

Waiting for the owner to merge:

- auto/20261229-20-agents-tenant-tests: B7, tenant-scoping tests for agents.service

- auto/20261229-stale-calls: B2, calls left `in_progress` after a crash (replaces #77)
- #83: security updates
- #84: rate limits per visitor (after #83)
- #85: homepage claims, privacy and terms, recording notice, 18+ off by default
- #86: cap on phone-number purchases
- #87: password reset by email (after #85)
- #91: B8 STT reconnect audio replay buffer (merged)
- auto/20261230-20-livekit-tests: B9 livekit-rtc.service invariants tests
- #92: Free Railway demo guide
- #94: B11 webhook reads only call header
- auto/20270101-14-tool-config-404: B19 tenant 404 on tool test

The GitHub ruleset "thanos" covers all branches, so a pushed branch can't be updated: fixes to an open PR need a
new branch and PR until the owner limits the rule to master.

Owner approved the loop on 2026-12-20: cloud scheduled task, weekdays 10:00–20:00 Asia/Kolkata every 2 hours, owner merges PRs.

## Known issues

Full list with evidence: [KNOWN_ISSUES.md](KNOWN_ISSUES.md). Open and relevant to the loop:
Q3 prompt edit drops language, R6
keyless fallback, X3 tool secrets persisted, L5 guardrail classifier timeout (needs decision).

## Escalated / needs owner

- Add the provider API keys to the cloud environment, so the daily real-provider check (B17) can
  run. Until then it reports "no keys" and makes no calls.

## Reporting

Email to the owner via the Gmail connector (the address is in the scheduled task's prompt, kept
out of the repo), only when something needs the owner
(see LOOP.md "Reporting"), plus a daily summary from the 20:00 run. Every report is also saved in
`REPORTS/`.

## Budget

Real STT/LLM/TTS calls: the minimum, which is one daily smoke check (B17), one short request per
provider. Out-of-credit or over-quota answers are emailed to the owner at once.

## Running totals (today)

Tasks merged 0 · tests added 2 (conversation e2e) · bugs fixed 0
