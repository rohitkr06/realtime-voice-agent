# State

**Updated:** 2026-12-19 (first-time setup) · **Status:** 🟡 setup done, waiting for owner approval
before the hourly loop starts. Master is green, but one suite is flaky (B1).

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

First-time setup: see [REPORTS/2026-12-19-setup.md](REPORTS/2026-12-19-setup.md).

## In progress

Nothing. The loop has not started.

## Known issues

Full list with evidence: [KNOWN_ISSUES.md](KNOWN_ISSUES.md). Open and relevant to the loop:
B1 flaky pipeline suite (broken), R4 stale call records, Q3 prompt edit drops language, R6
keyless fallback, X3 tool secrets persisted, L5 guardrail classifier timeout (needs decision).

## Escalated / needs owner

- Approval of this setup (loop not started).
- Decisions listed in BACKLOG "Blocked / needs your decision" and B6.

## Reporting

Channel: **not set yet** (waiting for owner). Reports are saved in `REPORTS/` regardless.

## Budget

Real STT/LLM/TTS calls per run: **0** (all tests use mocks) until the owner sets a number.

## Running totals (today)

Tasks merged 0 · tests added 2 (conversation e2e) · bugs fixed 0
