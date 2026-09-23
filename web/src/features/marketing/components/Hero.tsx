'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { HERO, HERO_PROOF, SAMPLE_CALLS } from '../content';

const BAR_COUNT = 28;

/**
 * Bar heights are a fixed sine-ish pattern, not Math.random — a random array
 * would differ between the server and client render and blow up hydration.
 */
const BARS = Array.from({ length: BAR_COUNT }, (_, i) => {
  const wobble = Math.sin(i * 1.7) * 0.5 + Math.sin(i * 0.6) * 0.5;
  return {
    scale: 0.22 + Math.abs(wobble) * 0.74, // 0.22 – 0.96
    delay: (i * 47) % 620,
    duration: 620 + ((i * 83) % 420),
  };
});

function Waveform({ playing }: { playing: boolean }) {
  return (
    <div className="mkt-wave" data-playing={playing} aria-hidden="true">
      {BARS.map((b, i) => (
        <span
          key={i}
          style={
            {
              '--h': b.scale,
              animationDelay: `${b.delay}ms`,
              animationDuration: `${b.duration}ms`,
              transform: playing ? undefined : `scaleY(${0.1 + b.scale * 0.18})`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}

const WHO_LABEL: Record<string, string> = {
  agent: 'Agent',
  caller: 'Caller',
  tool: 'Tool',
};

function SampleCall() {
  const [tab, setTab] = useState(0);
  const [turn, setTurn] = useState(0); // number of turns revealed
  const [playing, setPlaying] = useState(false);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const call = SAMPLE_CALLS[tab];
  const total = call.turns.length;

  useEffect(() => {
    if (!playing) return;
    if (turn >= total) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => setTurn((n) => n + 1), turn === 0 ? 350 : 1500);
    return () => clearTimeout(t);
  }, [playing, turn, total]);

  const select = (i: number) => {
    setTab(i);
    setTurn(0);
    setPlaying(false);
  };

  // Roving arrow-key navigation, per the tabs pattern.
  const onTabKey = (e: React.KeyboardEvent) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const next = (tab + dir + SAMPLE_CALLS.length) % SAMPLE_CALLS.length;
    select(next);
    tabRefs.current[next]?.focus();
  };

  const togglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    // Reduced motion: no staged reveal, just show the whole transcript.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setTurn(total);
      return;
    }
    setTurn(turn >= total ? 0 : turn);
    setPlaying(true);
  };

  return (
    <div className="mkt-player" id="demo-call">
      <div className="mkt-tabs" role="tablist" aria-label="Sample calls by use case">
        {SAMPLE_CALLS.map((c, i) => (
          <button
            key={c.id}
            ref={(el) => {
              tabRefs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`mkt-tab-${c.id}`}
            aria-selected={i === tab}
            aria-controls={`mkt-panel-${c.id}`}
            tabIndex={i === tab ? 0 : -1}
            className="mkt-tab"
            onClick={() => select(i)}
            onKeyDown={onTabKey}
            data-analytics-id={`hero-sample-${c.id}`}
            data-analytics-location="hero"
          >
            {c.label}
          </button>
        ))}
      </div>

      <div
        className="mkt-player__body"
        role="tabpanel"
        id={`mkt-panel-${call.id}`}
        aria-labelledby={`mkt-tab-${call.id}`}
        tabIndex={0}
      >
        <div className="mkt-player__row">
          <button
            type="button"
            className="mkt-play"
            onClick={togglePlay}
            aria-label={playing ? `Pause the ${call.label} sample call` : `Play the ${call.label} sample call`}
            data-analytics-id="hero-play-sample"
            data-analytics-location="hero"
          >
            {playing ? <Pause size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}
          </button>
          <Waveform playing={playing} />
        </div>

        <p className="mkt-note">{call.summary}</p>

        {/* Every turn is in the DOM from the start, so revealing them changes
            opacity only — no layout shift as the "call" plays. */}
        <ol className="mkt-transcript" aria-live="polite">
          {call.turns.map((t, i) => (
            <li
              key={i}
              className={`mkt-turn mkt-turn--${t.who}`}
              data-shown={i < turn || i === 0}
            >
              <span className="mkt-turn__who">{WHO_LABEL[t.who]}</span>
              <span className="mkt-turn__text">{t.text}</span>
            </li>
          ))}
        </ol>

        {!call.audio && (
          <p className="mkt-tbd">
            <span aria-hidden="true">◇</span> Scripted example — add real audio
          </p>
        )}
      </div>
    </div>
  );
}

export function Hero() {
  return (
    <section className="mkt-hero" aria-labelledby="mkt-hero-h">
      <div className="mkt-wrap mkt-hero__grid">
        <div className="mkt-hero__copy">
          <p className="mkt-eyebrow">
            <span className="mkt-dot" />
            {HERO.eyebrow}
          </p>

          <h1 id="mkt-hero-h">{HERO.headline}</h1>
          <p className="mkt-lead">{HERO.subhead}</p>

          <div className="mkt-hero__ctas">
            <Link
              href={HERO.primaryCta.href}
              className="mkt-btn mkt-btn--primary"
              data-analytics-id="hero-primary"
              data-analytics-location="hero"
            >
              {HERO.primaryCta.label}
            </Link>
            <a
              href={HERO.secondaryCta.href}
              className="mkt-btn mkt-btn--secondary"
              data-analytics-id="hero-secondary"
              data-analytics-location="hero"
            >
              {HERO.secondaryCta.label}
            </a>
          </div>

          <ul className="mkt-proof">
            {HERO_PROOF.map((p) => (
              <li key={p.label}>
                <span className="mkt-proof__k">
                  {p.confirmed ? p.label : <span className="mkt-tbd">{p.label}</span>}
                </span>
                <span className="mkt-proof__v">{p.detail}</span>
              </li>
            ))}
          </ul>
        </div>

        <SampleCall />
      </div>
    </section>
  );
}
