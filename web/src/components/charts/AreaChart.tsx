'use client';

import { useId, useRef, useState } from 'react';
import { EmptyChart } from './ChartCard';
import { formatShortDate } from './format';

export interface AreaSeries {
  key: string;
  label: string;
  color: string;
  /** Area under the line: a fading gradient (default), none, or a flat fill at this opacity. */
  area?: 'gradient' | 'none' | number;
}

export interface AreaPoint {
  date: string;
  values: Record<string, number | null>;
}

function smoothPath(pts: { x: number; y: number }[]): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const cpx = (p0.x + p1.x) / 2;
    d += ` C ${cpx} ${p0.y} ${cpx} ${p1.y} ${p1.x} ${p1.y}`;
  }
  return d;
}

export function AreaChart({
  points,
  series,
  height = 160,
  format = (v: number | null) => (v == null ? '—' : String(Math.round(v))),
  maxTicks = 7,
}: {
  points: AreaPoint[];
  series: AreaSeries[];
  height?: number;
  format?: (v: number | null) => string;
  /** Most date labels to draw; lower it for narrow cards. */
  maxTicks?: number;
}) {
  const uid = useId();
  const [hovered, setHovered] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [tooltipX, setTooltipX] = useState(0);

  if (points.length === 0) return <EmptyChart height={height} />;

  const allValues = points.flatMap((p) =>
    series.map((s) => p.values[s.key]).filter((v): v is number => v != null),
  );
  if (allValues.length === 0) return <EmptyChart height={height} />;

  const vw = 800;
  const padTop = 12;
  const padBottom = 24;
  const chartH = height - padTop - padBottom;
  const max = Math.max(...allValues) * 1.15 || 1;

  const xFor = (i: number) =>
    points.length === 1 ? vw / 2 : (i / (points.length - 1)) * vw;
  const yFor = (v: number) => padTop + chartH - (v / max) * chartH;
  const labelEvery = Math.max(1, Math.ceil(points.length / maxTicks));
  const baseline = padTop + chartH;

  return (
    <div className="relative select-none">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${vw} ${height}`}
        preserveAspectRatio="none"
        style={{ width: '100%', height, display: 'block', overflow: 'visible' }}
      >
        <defs>
          {series.map((s) => (
            <linearGradient key={s.key} id={`${uid}-grad-${s.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={s.color} stopOpacity={0.18} />
              <stop offset="100%" stopColor={s.color} stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>

        {[0.25, 0.5, 0.75, 1].map((frac) => (
          <line
            key={frac}
            className="chart__gridline"
            x1={0} y1={padTop + chartH * (1 - frac)}
            x2={vw} y2={padTop + chartH * (1 - frac)}
          />
        ))}

        {/* The crosshair has to out-read the gridlines it crosses, so it takes
            the strong line rather than the hairline. */}
        {hovered !== null && (
          <line
            x1={xFor(hovered)} y1={padTop}
            x2={xFor(hovered)} y2={baseline}
            stroke="var(--line-strong)"
            strokeWidth={1}
            strokeDasharray="3 3"
          />
        )}

        {series.map((s) => {
          const validPts = points
            .map((p, i) => {
              const v = p.values[s.key];
              return v != null ? { x: xFor(i), y: yFor(v), i } : null;
            })
            .filter((d): d is { x: number; y: number; i: number } => d != null);

          if (validPts.length === 0) return null;

          const linePath = smoothPath(validPts);
          const area = s.area ?? 'gradient';
          const areaPath =
            validPts.length > 1 && area !== 'none'
              ? `${linePath} L ${validPts[validPts.length - 1].x} ${baseline} L ${validPts[0].x} ${baseline} Z`
              : '';
          const hoveredPt = hovered != null ? validPts.find((p) => p.i === hovered) : null;

          return (
            <g key={s.key}>
              {areaPath && (
                <path
                  d={areaPath}
                  fill={typeof area === 'number' ? s.color : `url(#${uid}-grad-${s.key})`}
                  fillOpacity={typeof area === 'number' ? area : undefined}
                  stroke="none"
                />
              )}
              <path
                d={linePath}
                fill="none"
                stroke={s.color}
                strokeWidth={1.75}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
              {hoveredPt && (
                <circle
                  cx={hoveredPt.x}
                  cy={hoveredPt.y}
                  r={4}
                  fill={s.color}
                  stroke="var(--surf)"
                  strokeWidth={1.5}
                />
              )}
            </g>
          );
        })}

        {points.map((point, i) => {
          const cellW = vw / Math.max(points.length, 1);
          return (
            <g key={`${point.date}-${i}`}>
              <rect
                x={xFor(i) - cellW / 2}
                y={padTop}
                width={cellW}
                height={chartH}
                fill="transparent"
                style={{ cursor: 'crosshair' }}
                onMouseEnter={() => {
                  const svg = svgRef.current;
                  if (svg) setTooltipX((xFor(i) / vw) * svg.getBoundingClientRect().width);
                  setHovered(i);
                }}
                onMouseLeave={() => setHovered(null)}
              />
            </g>
          );
        })}
      </svg>

      {/* Ticks are HTML, not SVG text: the plot stretches horizontally
          (preserveAspectRatio="none"), which would squash glyphs in a narrow card. */}
      <div className="relative" style={{ height: 14, marginTop: -padBottom + 6 }} aria-hidden="true">
        {points.map((point, i) =>
          i % labelEvery === 0 ? (
            <span
              key={`${point.date}-${i}`}
              className="absolute whitespace-nowrap font-mono text-[11px]"
              style={{
                left: `${(xFor(i) / vw) * 100}%`,
                transform:
                  i === 0 ? 'none' : i === points.length - 1 ? 'translateX(-100%)' : 'translateX(-50%)',
                color: 'var(--faint)',
              }}
            >
              {formatShortDate(point.date)}
            </span>
          ) : null,
        )}
      </div>

      {hovered !== null && (
        <div
          className="chart__tooltip"
          role="status"
          style={{
            left: tooltipX,
            top: 0,
            transform: tooltipX > 200 ? 'translateX(-100%)' : 'translateX(4px)',
          }}
        >
          <span className="chart__tooltip-title" style={{ color: 'var(--fg-body)' }}>
            {formatShortDate(points[hovered].date)}
          </span>
          {series.map((s) => (
            <span key={s.key} className="flex items-center gap-2">
              <span className="chart__swatch" style={{ background: s.color }} />
              <span style={{ color: 'var(--fg-body)' }}>{s.label}</span>
              <span className="num ml-auto pl-4" style={{ color: 'var(--fg-ink)' }}>
                {format(points[hovered].values[s.key])}
              </span>
            </span>
          ))}
        </div>
      )}

      <div className="chart__legend">
        {series.map((s) => (
          <span key={s.key} className="flex items-center gap-2">
            <span className="chart__swatch" style={{ background: s.color }} />
            <span>{s.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
