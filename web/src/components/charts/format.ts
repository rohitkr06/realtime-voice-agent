/** Formatting and colour helpers shared by every analytics surface. */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatUsd(usd: number | null): string {
  if (usd == null) return '—';
  if (!usd) return '$0';
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  if (usd < 1) return `$${usd.toFixed(3)}`;
  if (usd < 100) return `$${usd.toFixed(2)}`;
  return `$${Math.round(usd)}`;
}

export function formatMs(ms: number | null): string {
  if (ms == null) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)}s`;
}

export function formatDuration(ms: number | null): string {
  if (ms == null) return '—';
  if (ms < 60_000) return formatMs(ms);
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return s === 0 ? `${m}m` : `${m}m ${s}s`;
}

export function formatPct(fraction: number | null, digits = 0): string {
  if (fraction == null) return '—';
  return `${(fraction * 100).toFixed(digits)}%`;
}

export function formatShortDate(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${MONTHS[parseInt(m, 10) - 1]} ${parseInt(d, 10)}`;
}

export function formatCount(n: number | null): string {
  if (n == null) return '—';
  if (n < 1000) return String(n);
  return `${(n / 1000).toFixed(1)}k`;
}

/* ── Chart palette ────────────────────────────────────────────────────────────
 * One set of colour rules for every chart in the app (Aria handoff):
 *
 *   Outcomes         Engaged --ok · No interaction --acc · Failed --bad
 *   Pipeline stages  STT --cy · LLM --acc · TTS --tx   (latency AND cost)
 *   Latency          p50 --acc · p95 --mut with an 8% area fill
 *   Sentiment        Positive --ok · Neutral --faint · Negative --bad
 *
 * Gridlines, ticks and card borders stay neutral; only data marks take hue.
 * ────────────────────────────────────────────────────────────────────────── */

/** Bars, single series. Neutral ink — a bar field covers too much area for hue. */
export const BAR_FILL = 'var(--tx)';

/** A single time-series line (the brand amber), and its area fill. */
export const LINE_STROKE = 'var(--acc)';
export const LINE_FILL = 'color-mix(in oklch, var(--acc) 12%, transparent)';

/** A comparison series (p95, previous period): a neutral line. */
export const LINE_COMPARE = 'var(--mut)';

/** Track behind a proportional bar. */
export const TRACK_FILL = 'var(--chip)';

/**
 * Conversational-latency colour scale. A voice turn feels immediate under
 * ~800ms and clearly laggy past ~1.5s. This is a genuine status, so it is the
 * one place latency takes --ok / --acc / --bad.
 */
export function latencyColor(ms: number | null): string {
  if (ms == null) return 'var(--mut)';
  if (ms < 800) return 'var(--ok)';
  if (ms < 1500) return 'var(--acc)';
  return 'var(--bad)';
}

/** `in_progress` is neutral: in-flight is not a problem. */
export const OUTCOME_COLORS: Record<string, string> = {
  engaged: 'var(--ok)',
  no_interaction: 'var(--acc)',
  failed: 'var(--bad)',
  in_progress: 'var(--mut)',
};

export const OUTCOME_LABELS: Record<string, string> = {
  engaged: 'Engaged',
  no_interaction: 'No interaction',
  failed: 'Failed',
  in_progress: 'In progress',
};

export const SENTIMENT_COLORS: Record<string, string> = {
  positive: 'var(--ok)',
  neutral: 'var(--faint)',
  negative: 'var(--bad)',
};

export const STAGE_COLORS: Record<string, string> = {
  stt: 'var(--cy)',
  llm: 'var(--acc)',
  tts: 'var(--tx)',
  /* No longer drawn on Analytics (replaced by an explanatory note); kept for
     any other surface that still plots it. */
  unaccounted: 'var(--line2)',
};
