'use client';

import { Fragment, useState } from 'react';
import { LATENCY, PIPELINE } from '../content';

function LatencyToggle() {
  const [mode, setMode] = useState(0);
  const active = LATENCY.modes[mode];
  // Scale bars against the widest total across both modes so switching
  // compares like for like. Guard the 0 case while the figures are unset.
  const max = Math.max(
    1,
    ...LATENCY.modes.map((m) => m.segments.reduce((s, x) => s + x.ms, 0)),
  );

  return (
    <div className="mkt-panel" style={{ position: 'static' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <span className="mkt-label">Latency budget</span>
        <div className="mkt-seg" role="group" aria-label="Pipeline architecture">
          {LATENCY.modes.map((m, i) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={i === mode}
              onClick={() => setMode(i)}
              data-analytics-id={`latency-mode-${m.id}`}
              data-analytics-location="pipeline"
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      <p className="mkt-note">{active.note}</p>

      <div className="mkt-bars">
        {active.segments.map((s) => (
          <div className="mkt-bar" key={s.label}>
            <span>{s.label}</span>
            <span className="mkt-bar__track">
              <span
                className="mkt-bar__fill"
                data-empty={s.ms === 0}
                style={{ '--w': s.ms === 0 ? 1 : s.ms / max } as React.CSSProperties}
              />
            </span>
            <span>{s.ms === 0 ? '—' : `${s.ms} ms`}</span>
          </div>
        ))}
      </div>

      {!LATENCY.measured && (
        <p className="mkt-tbd">
          <span aria-hidden="true">◇</span> Figures not published yet
        </p>
      )}
    </div>
  );
}

export function Pipeline() {
  const [active, setActive] = useState(0);
  const node = PIPELINE[active];

  return (
    <>
      <div className="mkt-pipe">
        <div
          className="mkt-pipe__nodes"
          role="tablist"
          aria-orientation="vertical"
          aria-label="Call pipeline stages"
        >
          {PIPELINE.map((n, i) => (
            <Fragment key={n.id}>
              {i > 0 && <span className="mkt-node-link" aria-hidden="true" />}
              <button
                type="button"
                role="tab"
                id={`pipe-tab-${n.id}`}
                aria-selected={i === active}
                aria-controls="pipe-panel"
                tabIndex={i === active ? 0 : -1}
                className="mkt-node"
                onClick={() => setActive(i)}
                onKeyDown={(e) => {
                  const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
                  if (!d) return;
                  e.preventDefault();
                  const next = (i + d + PIPELINE.length) % PIPELINE.length;
                  setActive(next);
                  document.getElementById(`pipe-tab-${PIPELINE[next].id}`)?.focus();
                }}
                data-analytics-id={`pipeline-node-${n.id}`}
                data-analytics-location="pipeline"
              >
                <span className="mkt-node__n" aria-hidden="true">
                  {i + 1}
                </span>
                <span>
                  <span className="mkt-node__step" style={{ display: 'block' }}>
                    {n.step}
                  </span>
                  <span className="mkt-node__blurb" style={{ display: 'block' }}>
                    {n.blurb}
                  </span>
                </span>
              </button>
            </Fragment>
          ))}
        </div>

        <div
          className="mkt-panel"
          role="tabpanel"
          id="pipe-panel"
          aria-labelledby={`pipe-tab-${node.id}`}
          tabIndex={0}
        >
          <span className="mkt-label">Stage {active + 1} of {PIPELINE.length}</span>
          <h3>{node.step}</h3>
          <p style={{ fontSize: 15 }}>{node.detail}</p>
          <span className="mkt-label">What plugs in here</span>
          <ul className="mkt-chips">
            {node.plugs.map((p) => (
              <li key={p} className="mkt-chip">
                {p}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div style={{ marginTop: 24 }}>
        <LatencyToggle />
      </div>
    </>
  );
}
