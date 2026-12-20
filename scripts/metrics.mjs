#!/usr/bin/env node
/**
 * One command for the health check, the baseline and the merge gate.
 *
 *   node scripts/metrics.mjs              run everything, print + save REPORTS/metrics/<stamp>.json
 *   node scripts/metrics.mjs --baseline   ...and save it as REPORTS/baseline.json
 *   node scripts/metrics.mjs --gate       ...and exit 1 unless it passes the merge gate vs the baseline
 *
 * Runs: tsc, eslint (counted, not fixed), unit tests with coverage, e2e
 * (app smoke + scripted conversation, which writes latency samples).
 * Backend only; the web app's checks are `cd web; npx tsc --noEmit; npx next lint; npx next build`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = new Set(process.argv.slice(2));
const tmp = join(tmpdir(), `metrics-${process.pid}`);
mkdirSync(tmp, { recursive: true });
mkdirSync('REPORTS/metrics', { recursive: true });

function run(cmd, env = {}) {
  const t = Date.now();
  const r = spawnSync(cmd, {
    shell: true,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    maxBuffer: 1 << 28,
  });
  return {
    ok: r.status === 0,
    out: `${r.stdout}\n${r.stderr}`,
    secs: Math.round((Date.now() - t) / 1000),
  };
}
const readJson = (p) =>
  existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;

const m = {
  at: new Date().toISOString(),
  commit: run('git rev-parse --short HEAD').out.trim().split('\n')[0],
  // Latency and timing differ by machine, so a baseline only gates runs on
  // the same platform. The first baseline predates this field (Windows).
  platform: process.platform,
};

const tsc = run('npx tsc --noEmit -p tsconfig.json');
m.typecheck = { ok: tsc.ok };

run(`npx eslint "src/**/*.ts" -f json -o "${join(tmp, 'eslint.json')}"`);
const lint = readJson(join(tmp, 'eslint.json')) ?? [];
m.lint = {
  errors: lint.reduce((s, f) => s + f.errorCount, 0),
  warnings: lint.reduce((s, f) => s + f.warningCount, 0),
};

const unit = run(
  `npx jest --ci --silent --coverage --coverageReporters=json-summary --coverageDirectory="${tmp}" --json --outputFile="${join(tmp, 'unit.json')}"`,
);
const u = readJson(join(tmp, 'unit.json'));
const cov = readJson(join(tmp, 'coverage-summary.json'))?.total;
m.unit = {
  ok: unit.ok,
  passed: u?.numPassedTests ?? 0,
  failed: u?.numFailedTests ?? 0,
  suitesFailed: u?.numFailedTestSuites ?? 0,
  total: u?.numTotalTests ?? 0,
  secs: unit.secs,
  failures: (u?.testResults ?? [])
    .filter((t) => t.status !== 'passed')
    .map((t) => t.name.replace(/.*[\\/]src[\\/]/, 'src/')),
};
m.coverage = cov
  ? Object.fromEntries(
      ['lines', 'statements', 'branches', 'functions'].map((k) => [
        k,
        cov[k].pct,
      ]),
    )
  : null;

const latencyFile = join(tmp, 'latency.json');
const e2e = run(
  `npx jest --config ./test/jest-e2e.js --ci --json --outputFile="${join(tmp, 'e2e.json')}"`,
  {
    LATENCY_OUT: latencyFile,
  },
);
const e = readJson(join(tmp, 'e2e.json'));
m.e2e = {
  ok: e2e.ok,
  passed: e?.numPassedTests ?? 0,
  failed: e?.numFailedTests ?? 0,
  total: e?.numTotalTests ?? 0,
  conversationOk: (e?.testResults ?? []).some(
    (t) => t.name.includes('conversation') && t.status === 'passed',
  ),
  // Server-side errors logged during the e2e run (pipeline error rate proxy).
  errorLogLines: (e2e.out.match(/\bERROR\b \[/g) ?? []).length,
};
const lat = readJson(latencyFile);
m.latency = lat
  ? {
      p50Ms: lat.p50Ms,
      p95Ms: lat.p95Ms,
      turns: lat.samples.length,
      injected: lat.injected,
    }
  : null;

const stamp = m.at.replace(/[:.]/g, '-');
writeFileSync(`REPORTS/metrics/${stamp}.json`, JSON.stringify(m, null, 2));
if (args.has('--baseline'))
  writeFileSync('REPORTS/baseline.json', JSON.stringify(m, null, 2));

const pct = (c) =>
  c
    ? `L ${c.lines}% S ${c.statements}% B ${c.branches}% F ${c.functions}%`
    : 'n/a';
console.log(`
commit       ${m.commit}
typecheck    ${m.typecheck.ok ? 'clean' : 'FAIL'}
lint         ${m.lint.errors} errors, ${m.lint.warnings} warnings
unit         ${m.unit.passed}/${m.unit.total} passed, ${m.unit.suitesFailed} suites failed (${m.unit.secs}s)${m.unit.failures.length ? `\n             failing: ${m.unit.failures.join(', ')}` : ''}
coverage     ${pct(m.coverage)}
e2e          ${m.e2e.passed}/${m.e2e.total} passed, conversation ${m.e2e.conversationOk ? 'ok' : 'FAIL'}, ${m.e2e.errorLogLines} ERROR log lines
latency      p50 ${m.latency?.p50Ms ?? '?'} ms, p95 ${m.latency?.p95Ms ?? '?'} ms (injected LLM ${m.latency?.injected.llmTtftMs} + TTS ${m.latency?.injected.ttsTtfbMs} ms)`);

if (args.has('--gate')) {
  const base = readJson('REPORTS/baseline.json');
  if (!base) {
    console.error('\nGATE: no REPORTS/baseline.json');
    process.exit(1);
  }
  const fails = [];
  const basePlatform = base.platform ?? 'win32';
  if (basePlatform !== m.platform)
    fails.push(
      `baseline was recorded on ${basePlatform}, this is ${m.platform}: re-record it with --baseline on fresh origin/master`,
    );
  if (!m.typecheck.ok) fails.push('typecheck');
  if (!m.unit.ok || m.unit.failed || m.unit.suitesFailed)
    fails.push('unit tests');
  if (m.unit.total < base.unit.total)
    fails.push(`unit test count dropped ${base.unit.total} -> ${m.unit.total}`);
  if (!m.e2e.ok || !m.e2e.conversationOk) fails.push('e2e / conversation');
  for (const k of ['lines', 'statements', 'branches', 'functions']) {
    // 0.05 pp slack: deleting dead code can shift a ratio by a hair.
    if (m.coverage && base.coverage && m.coverage[k] < base.coverage[k] - 0.05)
      fails.push(`coverage ${k} ${base.coverage[k]} -> ${m.coverage[k]}`);
  }
  // +5% or +15 ms, whichever is larger: Windows timers tick at ~15 ms, so a
  // pure 5% band on a ~400 ms wall-clock number would fail on noise alone.
  for (const k of ['p50Ms', 'p95Ms']) {
    const limit = Math.max(base.latency[k] * 1.05, base.latency[k] + 15);
    if (!m.latency || m.latency[k] > limit)
      fails.push(
        `latency ${k} ${base.latency[k]} -> ${m.latency?.[k]} (limit ${Math.round(limit)})`,
      );
  }
  if (m.lint.errors > base.lint.errors)
    fails.push(`lint errors ${base.lint.errors} -> ${m.lint.errors}`);
  console.log(
    fails.length
      ? `\nGATE: FAIL\n - ${fails.join('\n - ')}`
      : '\nGATE: PASS (reviewer approval still required)',
  );
  process.exit(fails.length ? 1 : 0);
}
