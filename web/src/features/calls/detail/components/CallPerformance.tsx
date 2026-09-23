'use client';

import { DeltaChip } from '@/components/charts/StatTile';
import { Badge } from '@/components/ui/Badge';
import type { AgentSnapshot, CallSummary, LatencyAnalytics, StatDelta } from '@/lib/api/calls';
import {
  formatLatencyMs,
  latencyBarPct,
  latencyColor,
  latencyState,
  latencyStateLabel,
  type LatencyState,
} from '../utils';

const STATE_BADGE_VARIANT: Record<LatencyState, 'success' | 'warning' | 'error'> = {
  good: 'success',
  warning: 'warning',
  slow: 'error',
  invalid: 'error',
};

type StageDef = {
  label: string;
  provider?: string;
  value: number | undefined;
  max: number;
  tip: string;
};

function toDelta(current: number | undefined, baseline: number | null | undefined): StatDelta | null {
  if (current == null || baseline == null) return null;
  const absolute = current - baseline;
  return {
    current,
    previous: baseline,
    absolute,
    pct: baseline !== 0 ? Math.round((absolute / baseline) * 100) : null,
  };
}

/** One-line diagnosis of the turn's own biggest contributor — only when the
 * total is outside "good", since a healthy turn has nothing to flag. */
function buildInsight(stages: StageDef[], total: StageDef | undefined): string | null {
  if (!total?.value || latencyState(total.value) === 'good') return null;
  // Only the stages that actually gate time-to-first-audio are valid
  // "contributors" — the full-reply LLM duration overlaps with (and can
  // exceed) end-to-end once sentence streaming is in play, so it's excluded
  // here rather than misattributed as the cause of a slow first response.
  const contributors = stages.filter(
    (s) => (s.label === 'STT' || s.label === 'LLM first token' || s.label === 'TTS') && s.value != null,
  );
  if (contributors.length === 0) return null;
  const biggest = contributors.reduce((a, b) => ((b.value ?? 0) > (a.value ?? 0) ? b : a));
  const name =
    biggest.label === 'TTS' ? 'Speech synthesis' : biggest.label === 'LLM first token' ? 'Model response' : 'Speech recognition';
  return `This turn's response took ${formatLatencyMs(total.value)} (time to first audio). ${name} is the largest contributor.`;
}

export function CallPerformance({
  metrics,
  agentSnapshot,
  agentBaseline,
  fleetBaseline,
}: {
  metrics: CallSummary['latencyMetrics'];
  agentSnapshot?: AgentSnapshot;
  agentBaseline?: LatencyAnalytics | null;
  fleetBaseline?: LatencyAnalytics | null;
}) {
  const stages: StageDef[] = [
    {
      label: 'STT',
      provider: agentSnapshot?.sttProvider,
      value: metrics.sttLatencyMs,
      max: 1000,
      tip: 'Speech-to-text finalization after user speech end',
    },
    {
      label: 'LLM first token',
      provider: agentSnapshot?.llmModel ?? agentSnapshot?.llmProvider,
      value: metrics.llmTimeToFirstTokenMs,
      max: 2000,
      tip: 'Time from request start to the model streaming its first token — the real driver of when speech can start',
    },
    {
      label: 'LLM full reply',
      provider: agentSnapshot?.llmModel ?? agentSnapshot?.llmProvider,
      value: metrics.llmLatencyMs,
      max: 3000,
      tip: 'Full turn duration: model generation (all sentences), tool calls, and the guardrail check — not model-only time. With sentence streaming, audio can start before this finishes, so it can exceed "End to end".',
    },
    {
      label: 'TTS',
      provider: agentSnapshot?.ttsProvider,
      value: metrics.ttsLatencyMs,
      max: 1000,
      tip: 'Synthesis time for whatever was still pending after the model finished — earlier sentences may have already been synthesized and spoken while the model kept generating',
    },
    {
      label: 'End to end',
      provider: 'time to first audio',
      value: metrics.totalResponseLatencyMs,
      max: 4000,
      tip: 'Time from user speech end to the first audio the caller heard — the number that actually reflects perceived responsiveness',
    },
  ].filter((s) => s.value != null);

  if (stages.length === 0) return null;

  const total = stages.find((s) => s.label === 'End to end');
  const insight = buildInsight(stages, total);
  const agentDelta = toDelta(metrics.totalResponseLatencyMs, agentBaseline?.percentiles?.p50 ?? null);
  const fleetDelta = toDelta(metrics.totalResponseLatencyMs, fleetBaseline?.percentiles?.p50 ?? null);

  return (
    <div className="flex flex-col gap-4">
      {insight && (
        <div
          className="flex items-start gap-2 rounded-md px-3 py-2.5 text-caption"
          style={{ background: 'var(--surface-recessed)', color: 'var(--fg-body)' }}
        >
          <span
            aria-hidden
            className="mt-1.5 h-1.5 w-1.5 flex-none rounded-pill"
            style={{ background: latencyColor(total?.value ?? 0) }}
          />
          {insight}
        </div>
      )}

      <div className="flex flex-col gap-4">
        {stages.map((stage) => {
          const state = latencyState(stage.value);
          const tint = latencyColor(stage.value ?? 0);
          const pct = latencyBarPct(stage.value, stage.max);
          return (
            <div key={stage.label} className="flex flex-col gap-1.5" title={stage.tip}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="flex items-baseline gap-1.5 text-caption font-medium" style={{ color: 'var(--fg-ink)' }}>
                  {stage.label}
                  {stage.provider && (
                    <span className="font-normal" style={{ color: 'var(--fg-muted)' }}>
                      {stage.provider}
                    </span>
                  )}
                </span>
                <span className="flex items-baseline gap-2">
                  <span className="num text-caption" style={{ color: 'var(--fg-ink)' }}>
                    {stage.value != null ? formatLatencyMs(stage.value) : '—'}
                  </span>
                  {state && <Badge variant={STATE_BADGE_VARIANT[state]}>{latencyStateLabel(state)}</Badge>}
                </span>
              </div>
              <div
                className="h-1.5 overflow-hidden rounded-pill"
                style={{ background: 'var(--surface-recessed)' }}
                role="meter"
                aria-label={`${stage.label} latency`}
                aria-valuenow={stage.value ?? 0}
                aria-valuemin={0}
                aria-valuemax={stage.max}
              >
                <div className="h-full rounded-pill" style={{ width: `${pct}%`, background: tint }} />
              </div>
            </div>
          );
        })}
      </div>

      {(metrics.p50ResponseLatencyMs != null ||
        metrics.p95ResponseLatencyMs != null ||
        metrics.turnsWithLatency != null ||
        agentDelta ||
        fleetDelta) && (
        <div
          className="flex flex-wrap gap-x-4 gap-y-1.5 pt-3 text-caption"
          style={{ borderTop: '1px solid var(--line-hairline)', color: 'var(--fg-muted)' }}
        >
          {metrics.p50ResponseLatencyMs != null && (
            <span>
              p50{' '}
              <span className="num" style={{ color: 'var(--fg-body)' }}>
                {formatLatencyMs(metrics.p50ResponseLatencyMs)}
              </span>
            </span>
          )}
          {metrics.p95ResponseLatencyMs != null && (
            <span>
              p95{' '}
              <span className="num" style={{ color: 'var(--fg-body)' }}>
                {formatLatencyMs(metrics.p95ResponseLatencyMs)}
              </span>
            </span>
          )}
          {metrics.turnsWithLatency != null && (
            <span>
              samples{' '}
              <span className="num" style={{ color: 'var(--fg-body)' }}>
                {metrics.turnsWithLatency}
              </span>{' '}
              {metrics.turnsWithLatency === 1 ? 'turn' : 'turns'}
            </span>
          )}
          {/* Comparison context (priority 3) — an absolute number means
              little on its own; this is what makes "4.0s" legible. */}
          {agentDelta && (
            <span className="inline-flex items-center gap-1">
              vs this agent&apos;s 30-day median
              <DeltaChip delta={agentDelta} lowerIsBetter title="Total latency vs. this agent's median over the last 30 days" />
            </span>
          )}
          {fleetDelta && (
            <span className="inline-flex items-center gap-1">
              vs fleet median
              <DeltaChip delta={fleetDelta} lowerIsBetter title="Total latency vs. the fleet-wide median over the last 30 days" />
            </span>
          )}
        </div>
      )}
    </div>
  );
}
