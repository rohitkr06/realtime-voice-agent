'use client';

import { EmptyChart } from './ChartCard';
import { BAR_FILL, TRACK_FILL } from './format';

export interface HBarRow {
  label: string;
  value: number;
  /** Right-aligned display value. Defaults to the raw number. */
  display?: string;
  /** Small dimmed note after the display value (e.g. a success rate). */
  note?: string;
  color?: string;
}

/**
 * Horizontal bars normalised to the largest row. Used for latency stages,
 * tool usage, turn-count histograms and latency distributions.
 */
export function HBarList({
  rows,
  labelWidth = 150,
  emptyLabel,
  /* Neutral ink, not accent: a stack of bars covers far more area than a line,
     and at this count an accent bar field would take over the page. Callers
     pass `row.color` only where the value is a genuine status. */
  barColor = BAR_FILL,
}: {
  rows: HBarRow[];
  labelWidth?: number;
  emptyLabel?: string;
  barColor?: string;
}) {
  if (rows.length === 0) return <EmptyChart height={80} label={emptyLabel} />;

  const max = Math.max(...rows.map((r) => r.value), 1);

  return (
    <div className="flex flex-col gap-2.5">
      {rows.map((row) => (
        <div key={row.label} className="flex items-center gap-3">
          {/* A category name is prose, not a numeral — mono is for figures. */}
          <span
            className="flex-shrink-0 truncate text-[13px]"
            style={{ color: 'var(--fg-body)', width: labelWidth }}
            title={row.label}
          >
            {row.label}
          </span>

          <div
            className="h-[6px] flex-1 overflow-hidden rounded-[2px]"
            style={{ background: TRACK_FILL }}
          >
            <div
              className="h-full w-full origin-left rounded-[2px]"
              style={{
                transform: `scaleX(${row.value / max})`,
                background: row.color ?? barColor,
                transition: 'transform var(--duration-slow) var(--ease-out)',
              }}
            />
          </div>

          {/* Tabular figures so the column edge stays straight; the value is
              ink, never tinted to match its bar. */}
          <span
            className="num flex-shrink-0 text-right text-[13px]"
            style={{ color: 'var(--fg-ink)', minWidth: 56 }}
          >
            {row.display ?? row.value}
          </span>

          {row.note && (
            <span
              className="num flex-shrink-0 text-right text-[12px]"
              style={{ color: 'var(--fg-muted)', minWidth: 52 }}
            >
              {row.note}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

export interface CompositionSegment {
  label: string;
  value: number;
  color: string;
  display?: string;
}

/**
 * Single stacked bar showing how a total decomposes, with legend rows beneath
 * (swatch · label · value · share). Used for latency by stage, cost by stage
 * and sentiment.
 */
export function CompositionBar({
  segments,
  emptyLabel,
}: {
  segments: CompositionSegment[];
  emptyLabel?: string;
}) {
  const total = segments.reduce((sum, s) => sum + Math.max(s.value, 0), 0);
  if (total <= 0) return <EmptyChart height={60} label={emptyLabel} />;

  return (
    <div className="flex flex-col gap-4">
      <div className="sbar">
        {segments.map((seg) =>
          seg.value > 0 ? (
            <span
              key={seg.label}
              style={{ width: `${(seg.value / total) * 100}%`, background: seg.color }}
              title={`${seg.label}: ${seg.display ?? seg.value}`}
            />
          ) : null,
        )}
      </div>

      <div className="flex flex-col gap-2.5">
        {segments.map((seg) => (
          <div key={seg.label} className="legend-row">
            <span className="legend-row__swatch" style={{ background: seg.color }} />
            {seg.label}
            <span className="legend-row__value">{seg.display ?? seg.value}</span>
            <span className="legend-row__pct">
              {Math.round((Math.max(seg.value, 0) / total) * 100)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
