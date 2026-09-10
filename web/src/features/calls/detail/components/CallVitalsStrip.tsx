'use client';

import type { CallSummary, LatencyAnalytics } from '@/lib/api/calls';
import {
  callOutcome,
  costPerMinute,
  formatDuration,
  formatLatencyMs,
  formatUsd,
  latencyColor,
  latencyState,
  latencyStateLabel,
} from '../utils';

/** Fallback response-time target shown until a real per-agent budget loads. */
const DEFAULT_TARGET_MS = 1500;

/**
 * The five numbers an operator checks first, flattened into one strip so the
 * page answers "was this call fine?" before any scrolling. Five neutral
 * cells, thin dividers — no cards, no icons: this is furniture the page
 * leads with, not a dashboard widget grid.
 */
export function CallVitalsStrip({
  call,
  agentBaseline,
}: {
  call: CallSummary;
  agentBaseline?: LatencyAnalytics | null;
}) {
  const medianMs = call.latencyMetrics.p50ResponseLatencyMs ?? call.latencyMetrics.totalResponseLatencyMs;
  const targetMs = agentBaseline?.budget?.thresholdMs ?? DEFAULT_TARGET_MS;
  const medianState = latencyState(medianMs);
  const outcome = call.status === 'completed' || call.status === 'error' || call.status === 'in_progress'
    ? callOutcome(call)
    : null;
  const perMin = call.cost ? costPerMinute(call.cost.totalUsd, call.durationMs) : null;

  const cells: { label: string; value: React.ReactNode; sub?: React.ReactNode }[] = [
    {
      label: 'Duration',
      value: call.durationMs != null ? formatDuration(call.durationMs) : '—',
      sub: `${call.turnCount} ${call.turnCount === 1 ? 'turn' : 'turns'}`,
    },
    {
      label: 'Median latency',
      value: (
        <span className="inline-flex items-center gap-2">
          <span>{medianMs != null ? formatLatencyMs(medianMs) : '—'}</span>
          {medianState && (
            <span className="text-micro" style={{ color: latencyColor(medianMs ?? 0) }}>
              {latencyStateLabel(medianState)}
            </span>
          )}
        </span>
      ),
      sub: `target ${formatLatencyMs(targetMs)}`,
    },
    {
      label: 'Cost',
      value: call.cost ? formatUsd(call.cost.totalUsd) : '—',
      sub: perMin != null ? `${formatUsd(perMin)}/min` : undefined,
    },
    {
      label: 'Sentiment',
      value: call.analysis?.sentiment
        ? call.analysis.sentiment[0].toUpperCase() + call.analysis.sentiment.slice(1)
        : '—',
    },
    {
      label: 'Outcome',
      value: outcome?.label ?? '—',
      sub: outcome?.detail,
    },
  ];

  return (
    <div
      className="flex flex-none overflow-x-auto"
      style={{ border: '1px solid var(--line-hairline)', borderRadius: 'var(--radius-lg)', background: 'var(--surface-card)' }}
    >
      {cells.map((cell, i) => (
        <div
          key={cell.label}
          className="flex min-w-[140px] flex-1 flex-col gap-1 px-4 py-3"
          style={{ borderLeft: i > 0 ? '1px solid var(--line-hairline)' : undefined }}
        >
          <span className="text-overline" style={{ color: 'var(--fg-muted)', letterSpacing: '0.04em' }}>
            {cell.label}
          </span>
          <span className="num text-title-md font-medium" style={{ color: 'var(--fg-ink)' }}>
            {cell.value}
          </span>
          {cell.sub && (
            <span className="text-micro" style={{ color: 'var(--fg-muted)' }}>
              {cell.sub}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
