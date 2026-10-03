/**
 * Yumi logo (logo-design/design_handoff_yumi_logo): a tuning-fork Y with amber
 * resonance ticks, and a lowercase wordmark whose i-dot is the amber "live"
 * dot. Colours come from --logo-ink / --logo-amber (globals.css), so the same
 * markup follows the app theme and the always-dark marketing pages.
 */

const FORK = 'M7 3v6a5 5 0 0 0 10 0V3M12 14v7.5';
const TICKS = 'M3 4.5v3M21 4.5v3';

/**
 * Geometry for a mark `size` px tall. Below 24px the fork gets a heavier
 * stroke so it carries the same weight as the bold wordmark, and the ticks go:
 * at that size they blur into specks (the handoff allows dropping them).
 * The viewBox is trimmed to the ink, so the lockup gap is the real gap.
 */
function markGeometry(size: number) {
  const ticks = size >= 24;
  const stroke = ticks ? 2.4 : 2.8;
  const half = stroke / 2;
  // Fork ink spans x 7..17 (+ half stroke); ticks reach x 2..22.
  const [x0, x1] = ticks ? [2, 22] : [7 - half, 17 + half];
  return { ticks, stroke, viewBox: `${x0} 0 ${x1 - x0} 24`, width: (size * (x1 - x0)) / 24 };
}

function MarkSvg({ size, style }: { size: number; style?: React.CSSProperties }) {
  const g = markGeometry(size);
  return (
    <svg
      className="yumi-mark"
      width={g.width}
      height={size}
      viewBox={g.viewBox}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={style}
    >
      <path d={FORK} stroke="var(--logo-ink)" strokeWidth={g.stroke} />
      {g.ticks && <path d={TICKS} stroke="var(--logo-amber)" strokeWidth={2} />}
    </svg>
  );
}

export function YumiMark({ size = 20 }: { size?: number }) {
  return <MarkSvg size={size} />;
}

/**
 * Mark + wordmark. `size` is the wordmark's font size; the mark is 1.1× that
 * and the gap 0.4×, per the lockup spec. `live` pulses the i-dot during a call.
 *
 * The mark sits inline in the text and is centred on the x-height (0.5ex),
 * not on the line box: the y's descender would otherwise pull the box centre
 * down and leave the fork riding high.
 */
export function YumiLogo({ size = 18, live = false }: { size?: number; live?: boolean }) {
  const mark = Math.round(size * 1.1);
  return (
    <span className="yumi" style={{ fontSize: size }}>
      <MarkSvg
        size={mark}
        style={{ verticalAlign: `calc(0.5ex - ${mark / 2}px)`, marginRight: '0.4em' }}
      />
      <span aria-hidden="true">
        yum
        <span className="yumi-i">
          ı<span className="yumi-dot" data-live={live || undefined} />
        </span>
      </span>
    </span>
  );
}
