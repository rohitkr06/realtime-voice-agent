'use client';

import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { motion } from 'motion/react';
import { AlertCircle, ChevronDown, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/Section';
import { AreaChart } from '@/components/charts/AreaChart';
import { ChartCard, EmptyChart, SampleBadge } from '@/components/charts/ChartCard';
import { CompositionBar } from '@/components/charts/HBarList';
import { HeroKPI } from '@/components/charts/HeroKPI';
import { Donut } from '@/components/charts/Donut';
import {
  formatCount,
  formatDuration,
  formatMs,
  formatPct,
  formatUsd,
  LINE_COMPARE,
  LINE_STROKE,
  OUTCOME_COLORS,
  OUTCOME_LABELS,
  SENTIMENT_COLORS,
  STAGE_COLORS,
} from '@/components/charts/format';
import { fetchAgents, type Agent } from '@/lib/api/agents';
import {
  fetchLatencyAnalytics,
  fetchStats,
  fetchToolAnalytics,
  type CallStats,
  type LatencyAnalytics,
  type ToolAnalytics,
} from '@/lib/api/calls';

type Period = 7 | 30 | 90;
const PERIODS: Period[] = [7, 30, 90];

const ENDED_BY_LABELS: Record<string, string> = {
  participant: 'User hung up',
  agent: 'Agent ended',
  timeout: 'Timed out',
  error: 'Error',
  unknown: 'Unknown',
};

const PAGE_STYLE = { '--page-max': '1200px' } as CSSProperties;

interface AnalyticsData {
  stats: CallStats;
  latency: LatencyAnalytics;
  tools: ToolAnalytics;
}

export default function AnalyticsPage() {
  const [period, setPeriod] = useState<Period>(7);
  const [agentId, setAgentId] = useState<string>('');
  const [agents, setAgents] = useState<Agent[]>([]);
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (p: number, agent: string) => {
    setLoading(true);
    setError(null);
    try {
      const opts = { period: p, agentId: agent || undefined };
      const [stats, latency, tools] = await Promise.all([
        fetchStats(opts),
        fetchLatencyAnalytics(opts),
        fetchToolAnalytics(opts),
      ]);
      setData({ stats, latency, tools });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load analytics');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(period, agentId);
  }, [load, period, agentId]);

  // The agent filter is a nicety — a failure here must not blank the page.
  useEffect(() => {
    void fetchAgents()
      .then(setAgents)
      .catch(() => setAgents([]));
  }, []);

  return (
    <div style={PAGE_STYLE}>
      <header className="page__header">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="page__title">Analytics</h1>
          <p className="page__meta m-0">
            Conversation outcomes, latency decomposition, cost and tool usage.
          </p>
        </div>
        <div className="flex flex-shrink-0 flex-wrap items-center justify-end gap-2">
          {agents.length > 0 && (
            <span className="select-wrap">
              <select
                className="select"
                value={agentId}
                onChange={(e) => setAgentId(e.target.value)}
                aria-label="Filter analytics by agent"
                style={{ width: 'auto', minWidth: 140 }}
              >
                <option value="">All agents</option>
                {agents.map((agent) => (
                  <option key={agent.agentId} value={agent.agentId}>
                    {agent.name}
                  </option>
                ))}
              </select>
              <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
            </span>
          )}
          <div className="segmented" role="group" aria-label="Time period">
            {PERIODS.map((p) => (
              <button
                key={p}
                type="button"
                className="segmented__item"
                data-active={period === p || undefined}
                aria-pressed={period === p}
                onClick={() => setPeriod(p)}
              >
                {p}d
              </button>
            ))}
          </div>
          <Button
            variant="secondary"
            onClick={() => void load(period, agentId)}
            disabled={loading}
            aria-label="Reload analytics"
          >
            <RefreshCw size={14} strokeWidth={2} aria-hidden="true" className={loading ? 'animate-spin' : ''} />
            Refresh
          </Button>
        </div>
      </header>

      <div className="page__body">
        <div className="flex flex-col gap-4" aria-live="polite" aria-busy={loading}>
          {loading ? (
            <AnalyticsSkeleton />
          ) : error ? (
            <ErrorPanel message={error} onRetry={() => void load(period, agentId)} />
          ) : data ? (
            <AnalyticsContent data={data} period={period} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main content
// ---------------------------------------------------------------------------

function AnalyticsContent({ data, period }: { data: AnalyticsData; period: number }) {
  const { stats, latency, tools } = data;
  const window = `last ${period} days`;

  const volumePoints = stats.series.points.map((p) => ({
    date: p.date,
    values: { engaged: p.engaged, noInteraction: p.noInteraction, failed: p.failed },
  }));

  const engagementRatePoints = stats.series.points.map((p) => {
    const total = p.engaged + p.noInteraction + p.failed;
    return { date: p.date, values: { rate: total > 0 ? (p.engaged / total) * 100 : null } };
  });

  const errorRatePoints = stats.series.points.map((p) => {
    const total = p.engaged + p.noInteraction + p.failed;
    return { date: p.date, values: { rate: total > 0 ? (p.failed / total) * 100 : null } };
  });

  const latencyPoints = latency.overTime.map((p) => ({
    date: p.date,
    values: { p50: p.p50, p95: p.p95 },
  }));

  const outcomeMix = stats.outcomeMix.map((o) => ({
    label: OUTCOME_LABELS[o.outcome] ?? o.outcome,
    count: o.count,
    color: OUTCOME_COLORS[o.outcome] ?? 'var(--mut)',
  }));

  const endedTotal = stats.endedByMix.reduce((sum, m) => sum + m.count, 0);

  return (
    <motion.div
      className="flex flex-col gap-4"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
    >
      <div className="stat-row mb-2">
        <HeroKPI
          label="Total calls"
          value={formatCount(stats.totalCalls)}
          delta={stats.deltas.totalCalls}
          formatDeltaFn={(d) => String(Math.round(d))}
          sub={`vs previous ${period} days`}
        />
        <HeroKPI
          label="Avg duration"
          value={formatDuration(stats.avgDurationMs)}
          delta={stats.deltas.avgDurationMs}
          lowerIsBetter
          formatDeltaFn={(d) => formatDuration(d)}
          sub={stats.avgTurnCount != null ? `Avg turns: ${stats.avgTurnCount.toFixed(1)}` : undefined}
        />
        <HeroKPI
          label="p50 latency"
          value={formatMs(stats.p50LatencyMs)}
          delta={stats.deltas.p50LatencyMs}
          lowerIsBetter
          formatDeltaFn={(d) => formatMs(d)}
          sub={stats.p95LatencyMs != null ? `p95 ${formatMs(stats.p95LatencyMs)}` : undefined}
        />
        <HeroKPI
          label="Cost per call"
          value={formatUsd(stats.avgCostUsd)}
          delta={stats.deltas.avgCostUsd}
          lowerIsBetter
          formatDeltaFn={(d) => formatUsd(d)}
          sub={`${formatUsd(stats.totalCostUsd)} total`}
        />
        <HeroKPI
          label="Error rate"
          value={formatPct(stats.errorRate, 1)}
          delta={stats.deltas.errorRate}
          lowerIsBetter
          formatDeltaFn={(d) => `${(d * 100).toFixed(1)}pp`}
          sub={`${stats.errorCalls} failed`}
        />
      </div>

      {/* Latency reliability warning */}
      {!stats.samples.latencyReliable && stats.samples.latencyTurns > 0 && (
        <Notice>
          Latency percentiles are computed from{' '}
          <strong>
            {stats.samples.latencyTurns} turn{stats.samples.latencyTurns === 1 ? '' : 's'}
          </strong>
          , below the {stats.samples.minLatencySample}-turn threshold for a stable distribution.
          Treat p50 and p95 as indicative, not as a measured SLO.
        </Notice>
      )}

      {/* Row 1: volume by outcome (2 cols) + outcomes */}
      <div className="chart-grid">
        <ChartCard
          className="span-2"
          title="Call volume by outcome"
          sub={`Calls per ${stats.series.bucket}, ${window}`}
          footnote="Engaged means the call produced at least one agent response turn."
        >
          <AreaChart
            height={180}
            points={volumePoints}
            series={[
              { key: 'engaged', label: 'Engaged', color: OUTCOME_COLORS.engaged },
              { key: 'noInteraction', label: 'No interaction', color: OUTCOME_COLORS.no_interaction, area: 'none' },
              { key: 'failed', label: 'Failed', color: OUTCOME_COLORS.failed, area: 'none' },
            ]}
          />
        </ChartCard>
        <ChartCard title="Outcomes" sub={`${formatCount(stats.totalCalls)} calls`}>
          <Donut
            centerLabel="engaged"
            centerValue={formatPct(stats.engagementRate)}
            segments={outcomeMix}
            stacked
            size={150}
          />
        </ChartCard>
      </div>

      {/* Row 2: latency by stage, response latency, sentiment */}
      <div className="chart-grid">
        <ChartCard
          title="Latency by stage"
          sub="Average time per stage"
          trailing={<SampleBadge n={latency.samples.turns} reliable={latency.samples.reliable} />}
          footnote="Stages stream in parallel, so their sum is longer than end-to-end response time. Shares are of total stage time."
        >
          <CompositionBar
            emptyLabel="No instrumented turns in this period"
            segments={[
              { label: 'STT', value: latency.stages.stt.avg ?? 0, color: STAGE_COLORS.stt, display: formatMs(latency.stages.stt.avg) },
              { label: 'LLM', value: latency.stages.llm.avg ?? 0, color: STAGE_COLORS.llm, display: formatMs(latency.stages.llm.avg) },
              { label: 'TTS', value: latency.stages.tts.avg ?? 0, color: STAGE_COLORS.tts, display: formatMs(latency.stages.tts.avg) },
            ]}
          />
        </ChartCard>

        <ChartCard
          title="Response latency"
          sub={`p50 and p95, ${window}`}
          trailing={<SampleBadge n={latency.samples.turns} reliable={latency.samples.reliable} />}
        >
          <AreaChart
            points={latencyPoints}
            series={[
              { key: 'p50', label: 'p50', color: LINE_STROKE, area: 'none' },
              { key: 'p95', label: 'p95', color: LINE_COMPARE, area: 0.08 },
            ]}
            height={150}
            format={formatMs}
            maxTicks={4}
          />
        </ChartCard>

        <ChartCard
          title="Sentiment"
          sub={`${stats.samples.analyzedCalls} of ${stats.samples.calls} calls analyzed`}
        >
          <div className="flex flex-col gap-4">
            <CompositionBar
              emptyLabel="No calls have been scored yet"
              segments={stats.sentimentMix.map((m) => ({
                label: m.key.charAt(0).toUpperCase() + m.key.slice(1),
                value: m.count,
                color: SENTIMENT_COLORS[m.key] ?? 'var(--mut)',
                display: String(m.count),
              }))}
            />
            <div className="flex flex-col gap-1.5 border-t pt-3.5" style={{ borderColor: 'var(--line)' }}>
              <span className="text-[13px] font-medium" style={{ color: 'var(--tx)' }}>
                How calls ended
              </span>
              {endedTotal === 0 ? (
                <span className="text-[13px]" style={{ color: 'var(--mut)' }}>
                  No ended calls in this period
                </span>
              ) : (
                stats.endedByMix.map((m) => (
                  <div key={m.key} className="legend-row">
                    {ENDED_BY_LABELS[m.key] ?? m.key}
                    <span className="legend-row__value">{m.count}</span>
                    <span className="legend-row__pct">{Math.round((m.count / endedTotal) * 100)}%</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </ChartCard>
      </div>

      {/* Row 3: cost by stage, tool usage, agent comparison */}
      <div className="chart-grid">
        <ChartCard title="Cost by stage" sub={`${formatUsd(stats.totalCostUsd)} total`}>
          <CompositionBar
            emptyLabel="No cost data yet"
            segments={[
              { label: 'STT', value: stats.costBreakdown.sttUsd, color: STAGE_COLORS.stt, display: formatUsd(stats.costBreakdown.sttUsd) },
              { label: 'LLM', value: stats.costBreakdown.llmUsd, color: STAGE_COLORS.llm, display: formatUsd(stats.costBreakdown.llmUsd) },
              { label: 'TTS', value: stats.costBreakdown.ttsUsd, color: STAGE_COLORS.tts, display: formatUsd(stats.costBreakdown.ttsUsd) },
            ]}
          />
        </ChartCard>

        <ChartCard
          title="Tool usage"
          sub={
            tools.totals.invocations > 0
              ? `${formatCount(tools.totals.invocations)} invocation${tools.totals.invocations === 1 ? '' : 's'} across ${tools.totals.callsWithTools} call${tools.totals.callsWithTools === 1 ? '' : 's'}`
              : 'Actual executions, not enabled configuration'
          }
          trailing={
            tools.totals.adoptionRate != null && tools.totals.invocations > 0 ? (
              <span className="whitespace-nowrap text-[12.5px]" style={{ color: 'var(--mut)' }}>
                {formatPct(tools.totals.adoptionRate)} of calls used a tool
              </span>
            ) : undefined
          }
          footnote="Counts come from tool_call and tool_result events. Tool arguments and outputs are never aggregated here."
        >
          {tools.tools.length > 0 ? <ToolTable tools={tools} /> : <EmptyChart height={80} label="No tools invoked in this period" />}
        </ChartCard>

        <ChartCard
          title="Agent comparison"
          sub={`Per-agent performance, ${window}`}
          footnote="Agents are identified from the snapshot taken at call start."
        >
          {stats.topAgents.length > 0 ? <AgentTable agents={stats.topAgents} /> : <EmptyChart height={80} label="No calls in this period" />}
        </ChartCard>
      </div>

      {/* Existing trend charts, kept in the same card style */}
      <div className="chart-grid">
        <ChartCard title="Engagement rate" sub={`% calls with an agent response, ${window}`}>
          <AreaChart
            points={engagementRatePoints}
            series={[{ key: 'rate', label: 'Engagement %', color: OUTCOME_COLORS.engaged }]}
            height={150}
            format={(v) => (v == null ? '—' : `${v.toFixed(0)}%`)}
          />
        </ChartCard>
        <ChartCard title="Error rate" sub={`% calls that failed, ${window}`}>
          <AreaChart
            points={errorRatePoints}
            series={[{ key: 'rate', label: 'Error %', color: OUTCOME_COLORS.failed }]}
            height={150}
            format={(v) => (v == null ? '—' : `${v.toFixed(0)}%`)}
          />
        </ChartCard>
      </div>
    </motion.div>
  );
}

function ToolTable({ tools }: { tools: ToolAnalytics }) {
  return (
    <div className="overflow-x-auto">
      <table className="data-table" aria-label="Tool usage" style={{ tableLayout: 'fixed' }}>
        <colgroup>
          <col />
          <col style={{ width: 56 }} />
          <col style={{ width: 70 }} />
          <col style={{ width: 64 }} />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">Tool</th>
            <th scope="col" className="data-table__right">Calls</th>
            <th scope="col" className="data-table__right">Success</th>
            <th scope="col" className="data-table__right">p95</th>
          </tr>
        </thead>
        <tbody>
          {tools.tools.map((tool) => (
            <tr key={tool.name}>
              {/* Mono marks this as an API identifier rather than a display name. */}
              <td className="truncate font-mono" style={{ color: 'var(--cy)' }} title={tool.name}>{tool.name}</td>
              <td className="data-table__right font-mono">{tool.invocations}</td>
              <td className="data-table__right font-mono" style={{ color: 'var(--ok)' }}>
                {formatPct(tool.successRate)}
              </td>
              <td className="data-table__right font-mono">{formatMs(tool.p95LatencyMs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AgentTable({ agents }: { agents: CallStats['topAgents'] }) {
  return (
    <div className="overflow-x-auto">
      {/* Fixed layout so a long model id truncates instead of pushing the
          figure columns out of the card. */}
      <table className="data-table" aria-label="Agent comparison" style={{ tableLayout: 'fixed' }}>
        <colgroup>
          <col />
          <col style={{ width: 48 }} />
          <col style={{ width: 64 }} />
          <col style={{ width: 64 }} />
          <col style={{ width: 64 }} />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">Agent</th>
            <th scope="col" className="data-table__right">Calls</th>
            <th scope="col" className="data-table__right">Engaged</th>
            <th scope="col" className="data-table__right">Cost</th>
            <th scope="col" className="data-table__right">Dur.</th>
          </tr>
        </thead>
        <tbody>
          {agents.map((agent) => (
            <tr key={agent.agentId}>
              <td className="data-table__strong">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate">{agent.name ?? agent.agentId}</span>
                  {agent.llmModel && (
                    <span className="truncate font-mono text-[11px] font-normal" style={{ color: 'var(--faint)' }} title={agent.llmModel}>
                      {agent.llmModel}
                    </span>
                  )}
                </span>
              </td>
              <td className="data-table__right font-mono">{agent.calls}</td>
              <td className="data-table__right font-mono">{formatPct(agent.engagementRate)}</td>
              <td className="data-table__right font-mono">{formatUsd(agent.avgCostUsd)}</td>
              <td className="data-table__right font-mono">{formatDuration(agent.avgDurationMs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Caveat about a statistic the reader must discount. */
function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="card flex items-start gap-3" role="note">
      <AlertCircle
        size={16}
        strokeWidth={2}
        aria-hidden="true"
        style={{ color: 'var(--acc-tx)', flexShrink: 0, marginTop: 1 }}
      />
      <p className="m-0 text-[13px] leading-[1.55]" style={{ color: 'var(--tx2)' }}>
        {children}
      </p>
    </div>
  );
}

function ErrorPanel({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <EmptyState
      icon={AlertCircle}
      title="Could not load analytics"
      description={message}
      action={
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      }
    />
  );
}

/* Heights are reserved with flat fills — no shimmer. */
function AnalyticsSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-hidden="true">
      <div className="stat-row mb-2">
        {[...Array(5)].map((_, i) => (
          <div key={i} className="stat" style={{ height: 108 }} />
        ))}
      </div>
      {[260, 240, 240].map((h, row) => (
        <div key={row} className="chart-grid">
          {[...Array(3)].map((_, i) => (
            <div key={i} className="card" style={{ height: h }} />
          ))}
        </div>
      ))}
    </div>
  );
}
