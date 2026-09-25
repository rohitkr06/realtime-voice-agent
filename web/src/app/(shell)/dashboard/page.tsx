'use client';

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion } from 'motion/react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/Section';
import { HeroKPI } from '@/components/charts/HeroKPI';
import { formatCount, formatMs, formatPct, formatUsd } from '@/components/charts/format';
import { fetchAgents, fetchAgentTools, type Agent } from '@/lib/api/agents';
import {
  fetchCalls,
  fetchLatencyAnalytics,
  fetchStats,
  type CallStats,
  type CallSummary,
  type LatencyAnalytics,
} from '@/lib/api/calls';
import { callSource, sentimentTag } from '@/features/calls/history/components/CallRow';
import { formatDuration, getAgentLabel, getContactLabel } from '@/features/calls/history/utils';

const PAGE_STYLE = { '--page-max': '1200px' } as CSSProperties;

/* ponytail: an in_progress call older than this is assumed orphaned (its
   session died without finalizing) and is left out of "Live now". Replace with
   a server-side liveness check if sessions ever run this long. */
const LIVE_MAX_AGE_MS = 6 * 60 * 60 * 1000;

interface DashboardData {
  stats: CallStats;
  latency: LatencyAnalytics;
  live: CallSummary[];
  recent: CallSummary[];
  agents: Agent[];
  /** agentId → enabled tool count; undefined when it couldn't be read. */
  toolCounts: Record<string, number | undefined>;
}

interface Alert {
  key: string;
  tone: 'bad' | 'acc';
  title: string;
  body: string;
  cta: string;
  href: string;
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [stats, latency, liveRes, recentRes, agents] = await Promise.all([
        fetchStats({ period: 1 }),
        fetchLatencyAnalytics({ period: 7 }),
        fetchCalls({ status: 'in_progress', limit: 20, sortBy: 'createdAt', order: 'desc' }),
        fetchCalls({ limit: 5, sortBy: 'createdAt', order: 'desc' }),
        fetchAgents(),
      ]);
      const toolEntries = await Promise.all(
        agents.map(async (a) => {
          try {
            const tools = await fetchAgentTools(a.agentId);
            return [a.agentId, tools.filter((t) => t.enabled).length] as const;
          } catch {
            return [a.agentId, undefined] as const;
          }
        }),
      );
      const now = Date.now();
      setData({
        stats,
        latency,
        live: liveRes.calls.filter((c) => now - c.createdAt < LIVE_MAX_AGE_MS),
        recent: recentRes.calls,
        agents,
        toolCounts: Object.fromEntries(toolEntries),
      });
      setLoadedAt(now);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load the dashboard');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const updated = useRelative(loadedAt);

  return (
    <div style={PAGE_STYLE}>
      <header className="page__header">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="page__title">Dashboard</h1>
          <p className="page__meta m-0">What is happening across your agents right now.</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-[13px]" style={{ color: 'var(--mut)' }} role="status">
            Last 24 hours{updated ? ` · updated ${updated}` : ''}
          </span>
          <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={14} strokeWidth={2} aria-hidden="true" className={loading ? 'animate-spin' : ''} />
            Refresh
          </Button>
        </div>
      </header>

      <div className="page__body">
        <div aria-live="polite" aria-busy={loading}>
          {loading && !data ? (
            <DashboardSkeleton />
          ) : error ? (
            <EmptyState
              icon={AlertCircle}
              title="Could not load the dashboard"
              description={error}
              action={
                <Button variant="secondary" size="sm" onClick={() => void load()}>
                  Try again
                </Button>
              }
            />
          ) : data ? (
            <DashboardContent data={data} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function DashboardContent({ data }: { data: DashboardData }) {
  const { stats } = data;
  const engaged = stats.outcomeMix.find((o) => o.outcome === 'engaged')?.count ?? 0;
  const alerts = useMemo(() => buildAlerts(data), [data]);

  return (
    <motion.div
      className="flex flex-col gap-6"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
    >
      <div className="stat-row">
        <HeroKPI
          label="Calls"
          value={formatCount(stats.totalCalls)}
          delta={stats.deltas.totalCalls}
          formatDeltaFn={(d) => String(Math.round(d))}
          sub="vs previous 24h"
        />
        <HeroKPI
          label="Engaged"
          value={formatPct(stats.engagementRate)}
          delta={stats.deltas.engagementRate}
          formatDeltaFn={(d) => `${(d * 100).toFixed(1)}pp`}
          sub={`${engaged} conversed`}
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
          label="Spend"
          value={formatUsd(stats.totalCostUsd)}
          sub={stats.avgCostUsd != null ? `${formatUsd(stats.avgCostUsd)} per call` : undefined}
        />
      </div>

      <div
        className="grid items-start gap-4"
        style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))' }}
      >
        <div className="flex min-w-0 flex-col gap-4">
          <LiveNow calls={data.live} />
          <RecentCalls calls={data.recent} />
        </div>
        <NeedsAttention alerts={alerts} />
      </div>
    </motion.div>
  );
}

function LiveNow({ calls }: { calls: CallSummary[] }) {
  const router = useRouter();
  const live = calls.length > 0;

  return (
    <section className="card card--list" aria-labelledby="live-now">
      <div className="card__head">
        {live ? <span className="live-dot" aria-hidden="true" /> : <span className="h-[7px] w-[7px] rounded-full" style={{ background: 'var(--faint)' }} aria-hidden="true" />}
        <h2 id="live-now" className="card__title m-0">
          Live now
        </h2>
        <span className="card__count">{calls.length}</span>
      </div>
      {live ? (
        calls.map((call) => <LiveRow key={call.callId} call={call} />)
      ) : (
        <div className="flex flex-wrap items-center gap-4 px-5 py-[18px]">
          <span className="text-[14px]" style={{ color: 'var(--mut)' }}>
            No calls in progress.
          </span>
          <Button variant="secondary" size="sm" className="ml-auto" onClick={() => router.push('/voice')}>
            Open Voice Console
          </Button>
        </div>
      )}
    </section>
  );
}

function LiveRow({ call }: { call: CallSummary }) {
  const agent = getAgentLabel(call);
  const source = callSource(call);
  const timer = useTicker(call.createdAt);

  return (
    <Link
      href={`/calls/${encodeURIComponent(call.callId)}`}
      className="flex items-center gap-3.5 px-5 py-4 transition-colors duration-[120ms] hover:bg-[var(--hov)]"
    >
      <span className="agent-tile" aria-hidden="true">
        {agent.charAt(0).toUpperCase()}
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-[14px] font-medium" style={{ color: 'var(--tx)' }}>
          {agent}
        </span>
        <span className="truncate text-[12px]" style={{ color: 'var(--mut)' }}>
          {source === 'Console' ? 'Voice Console · browser mic' : source}
        </span>
      </span>
      <span className="ml-auto font-mono text-[13px] font-medium" style={{ color: 'var(--ok)' }}>
        {timer}
      </span>
    </Link>
  );
}

function RecentCalls({ calls }: { calls: CallSummary[] }) {
  return (
    <section className="card card--list" aria-labelledby="recent-calls">
      <div className="card__head">
        <h2 id="recent-calls" className="card__title m-0">
          Recent calls
        </h2>
        <Link href="/calls" className="ml-auto text-[13px] hover:text-[var(--acc-tx)]" style={{ color: 'var(--mut)' }}>
          All calls →
        </Link>
      </div>
      {calls.length === 0 ? (
        <p className="m-0 px-5 py-[18px] text-[14px]" style={{ color: 'var(--mut)' }}>
          No calls yet. Start one from the Voice Console.
        </p>
      ) : (
        calls.map((call) => (
          <Link
            key={call.callId}
            href={`/calls/${encodeURIComponent(call.callId)}`}
            className="grid items-center gap-4 px-5 py-3 transition-colors duration-[120ms] hover:bg-[var(--hov)] [&:not(:last-child)]:border-b"
            style={{ gridTemplateColumns: 'minmax(0,1fr) auto auto', borderColor: 'var(--line)' }}
          >
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate text-[14px] font-medium" style={{ color: 'var(--tx)' }}>
                {call.analysis?.summary ?? getContactLabel(call)}
              </span>
              <span className="truncate text-[12px]" style={{ color: 'var(--mut)' }}>
                {getAgentLabel(call)} · {relative(call.createdAt)}
              </span>
            </span>
            <span className="font-mono text-[12.5px]" style={{ color: 'var(--mut)' }}>
              {formatDuration(call.durationMs)}
            </span>
            {call.analysis?.sentiment ? (
              <span className={`${sentimentTag(call.analysis.sentiment)} capitalize`}>
                {call.analysis.sentiment}
              </span>
            ) : (
              <span className="tag" style={{ color: 'var(--faint)' }}>
                {call.status === 'in_progress' ? 'Live' : 'Not scored'}
              </span>
            )}
          </Link>
        ))
      )}
    </section>
  );
}

function NeedsAttention({ alerts }: { alerts: Alert[] }) {
  const router = useRouter();
  return (
    <section className="card card--list" aria-labelledby="needs-attention">
      <div className="card__head">
        <h2 id="needs-attention" className="card__title m-0">
          Needs attention
        </h2>
        <span className="card__count">{alerts.length}</span>
      </div>
      {alerts.length === 0 ? (
        <p className="m-0 border-b px-5 py-[18px] text-[14px]" style={{ color: 'var(--mut)', borderColor: 'var(--line)' }}>
          Nothing needs attention right now.
        </p>
      ) : (
        alerts.map((a) => (
          <div key={a.key} className="flex gap-3.5 border-b px-5 py-4" style={{ borderColor: 'var(--line)' }}>
            <span
              className="mt-1.5 h-2 w-2 flex-shrink-0 rounded-full"
              style={{ background: a.tone === 'bad' ? 'var(--bad)' : 'var(--acc)' }}
              aria-hidden="true"
            />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-[14px] font-medium" style={{ color: 'var(--tx)' }}>
                {a.title}
              </span>
              <span className="text-[13px] leading-[1.5]" style={{ color: 'var(--mut)' }}>
                {a.body}
              </span>
            </div>
            <Button variant="secondary" size="sm" className="self-center" onClick={() => router.push(a.href)}>
              {a.cta}
            </Button>
          </div>
        ))
      )}
      <Link href="/analytics" className="card__link">
        Full analytics →
      </Link>
    </section>
  );
}

/**
 * Actionable alerts, each generated from a rule over real data. Order is
 * severity: failures, then reachability, then quality, then setup gaps.
 */
function buildAlerts({ stats, latency, agents, toolCounts }: DashboardData): Alert[] {
  const out: Alert[] = [];

  if (stats.errorCalls > 0) {
    out.push({
      key: 'failed',
      tone: 'bad',
      title: `${stats.errorCalls} failed call${stats.errorCalls === 1 ? '' : 's'}`,
      body: 'Calls in the last 24 hours ended with a pipeline error.',
      cta: 'Review calls',
      href: '/calls',
    });
  }

  if (agents.length > 0 && !agents.some((a) => a.phoneNumber)) {
    out.push({
      key: 'no-numbers',
      tone: 'acc',
      title: 'No phone numbers',
      body: 'Inbound callers can’t reach any agent until a number is attached.',
      cta: 'Buy a number',
      href: '/phone-numbers',
    });
  }

  const noInteraction = stats.outcomeMix.find((o) => o.outcome === 'no_interaction')?.count ?? 0;
  if (noInteraction > 0) {
    out.push({
      key: 'no-interaction',
      tone: 'acc',
      title: `${noInteraction} call${noInteraction === 1 ? '' : 's'} with no interaction`,
      body: 'Connected in the last 24 hours, but the caller never spoke.',
      cta: 'Review calls',
      href: '/calls',
    });
  }

  // A stage that takes most of the measured stage time is where latency work pays off.
  if (latency.samples.turns > 0) {
    const stages = [
      { name: 'STT', avg: latency.stages.stt.avg ?? 0 },
      { name: 'LLM', avg: latency.stages.llm.avg ?? 0 },
      { name: 'TTS', avg: latency.stages.tts.avg ?? 0 },
    ];
    const total = stages.reduce((s, x) => s + x.avg, 0);
    const top = stages.reduce((a, b) => (b.avg > a.avg ? b : a));
    const share = total > 0 ? top.avg / total : 0;
    if (share >= 0.6) {
      out.push({
        key: 'latency-stage',
        tone: 'acc',
        title: `${top.name} dominates response latency`,
        body: `${top.name} averages ${formatMs(top.avg)}, ${Math.round(share * 100)}% of stage time over the last 7 days.`,
        cta: 'View latency',
        href: '/analytics',
      });
    }
  }

  const toolless = agents.filter((a) => toolCounts[a.agentId] === 0);
  if (toolless.length === 1) {
    out.push({
      key: 'no-tools',
      tone: 'acc',
      title: `${toolless[0].name} has no tools`,
      body: 'It can only talk — it can’t look anything up or take an action.',
      cta: 'Add tools',
      href: `/agents/${encodeURIComponent(toolless[0].agentId)}`,
    });
  } else if (toolless.length > 1) {
    out.push({
      key: 'no-tools',
      tone: 'acc',
      title: `${toolless.length} agents have no tools`,
      body: `${toolless.map((a) => a.name).slice(0, 3).join(', ')}${toolless.length > 3 ? '…' : ''} can only talk.`,
      cta: 'Open agents',
      href: '/agents',
    });
  }

  return out;
}

/* ── time helpers ──────────────────────────────────────────────────────────── */

function relative(epochMs: number): string {
  const m = Math.round((Date.now() - epochMs) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return new Date(epochMs).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** Re-renders every 30s so "updated 3m ago" stays true. */
function useRelative(epochMs: number | null): string | null {
  const [, tick] = useState(0);
  useEffect(() => {
    if (epochMs == null) return;
    const id = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, [epochMs]);
  return epochMs == null ? null : relative(epochMs);
}

/** Live mm:ss (or h:mm:ss) since `since`, ticking every second. */
function useTicker(since: number): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const s = Math.max(0, Math.floor((now - since) / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-hidden="true">
      <div className="stat-row">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="stat" style={{ height: 108 }} />
        ))}
      </div>
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))' }}>
        <div className="card" style={{ height: 320 }} />
        <div className="card" style={{ height: 320 }} />
      </div>
    </div>
  );
}
