'use client';

import type { StatDelta } from '@/lib/api/calls';

/**
 * KPI card: 13px label, 30/600 value, then a coloured delta (nowrap) and a note
 * that wrap together as a unit. Green means "better", whichever direction
 * that is for the metric (`lowerIsBetter` for latency, cost, duration).
 */
export function HeroKPI({
  label,
  value,
  delta,
  lowerIsBetter = false,
  formatDeltaFn,
  sub,
}: {
  label: string;
  value: string | number;
  delta?: StatDelta | null;
  lowerIsBetter?: boolean;
  /** Formats |absolute| — the arrow carries the sign. */
  formatDeltaFn?: (absolute: number) => string;
  sub?: string;
  /** @deprecated Accepted for older call sites; the refreshed KPI has no icon. */
  icon?: React.ElementType;
  /** @deprecated See `icon`. */
  iconColor?: string;
}) {
  const showDelta = delta != null && Math.abs(delta.absolute) > 1e-9;
  const improved = lowerIsBetter
    ? delta != null && delta.absolute < 0
    : delta != null && delta.absolute > 0;

  const magnitude = showDelta && delta ? Math.abs(delta.absolute) : 0;
  const deltaText = showDelta
    ? formatDeltaFn
      ? formatDeltaFn(magnitude)
      : delta!.pct != null
        ? `${Math.abs(delta!.pct)}%`
        : String(Math.round(magnitude * 100) / 100)
    : null;

  return (
    <div className="stat">
      <span className="stat__label">{label}</span>
      <span className="stat__value">{value}</span>
      {(deltaText || sub) && (
        <span className="stat__foot">
          {deltaText && (
            <span className="stat__delta" data-direction={improved ? 'up' : 'down'}>
              <span aria-hidden="true">{delta!.absolute > 0 ? '↑' : '↓'}</span> {deltaText}
              <span className="sr-only">
                {delta!.absolute > 0 ? ' higher' : ' lower'} than the previous period
              </span>
            </span>
          )}
          {sub && <span>{sub}</span>}
        </span>
      )}
    </div>
  );
}
