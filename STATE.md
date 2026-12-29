# State

**Updated:** 2026-12-20 (loop configured) · **Status:** 🟡 loop approved, first cloud run pending.
Master is green, but one suite is flaky (B1).

## Health on `master` (3653d18)

| Check | Result |
|---|---|
| Typecheck (`tsc`) | clean |
| Unit tests | 375/375 pass, 58 suites. **Flaky:** `voice-agent.service.spec.ts` failed to load the LiveKit native binding in 1 of 9 full runs (B1) |
| E2E | 10/10 (8 smoke + 2 scripted conversation) |
| Coverage (unit) | lines 47% · statements 45.7% · branches 40.5% · functions 41.95% |
| Latency (scripted, injected 180 ms) | p50 189 ms · p95 191 ms: the pipeline adds ~9 ms |
| Error log lines in e2e | 0 |
| Lint | 1,073 errors, 108 warnings (backlog; gate blocks increases) |
| Web | not measured by the gate; has no tests (B13). CI's frontend job had been red on `master` since at least #68: `next lint` found no `eslint` in `web/`. PR #73 adds it as a devDependency (D-009) |

Baseline: [REPORTS/baseline.json](REPORTS/baseline.json). Gate: `node scripts/metrics.mjs --gate`.

## Last run

2026-12-29 10h: B6 guardrail classifier timeout, see [REPORTS/2026-12-29-10.md](REPORTS/2026-12-29-10.md). Before that, 2026-12-28 18h: B17 (merged, #81). Before that, 10h: B5 (merged, #80). Setup: [REPORTS/2026-12-19-setup.md](REPORTS/2026-12-19-setup.md).

## In progress

PR auto/20261229-10-cycle adds B6 (awaiting review). PR #77 (B2) open (waiting since 2026-12-23). B3, B4 merged.

PR auto/20261221-10-rebaseline-linux re-records the baseline on Linux (awaiting merge). Owner approved the loop on 2026-12-20: cloud scheduled task, weekdays 10:00–20:00
Asia/Kolkata every 2 hours, owner merges PRs. The first cloud run re-records the latency
baseline on Linux (the current one is from Windows).

## Known issues

Full list with evidence: [KNOWN_ISSUES.md](KNOWN_ISSUES.md). Open and relevant to the loop:
B1 flaky pipeline suite (broken), R4 stale call records, Q3 prompt edit drops language, R6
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
