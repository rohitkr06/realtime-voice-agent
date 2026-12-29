'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { APP_NAME } from '@/lib/env';
import { YumiLogo } from '@/components/brand/YumiLogo';
import './aria-home.css';

/* Layout from the design handoff (voice-agent-design/design_handoff_aria_homepage).
   The copy is ours: describe only what the product does today. */

type Line = { w: 'agent' | 'caller' | 'tool'; t: string };

const SCRIPTS: Line[][] = [
  [
    { w: 'agent', t: 'Northside Dental, this is Ada. How can I help?' },
    { w: 'caller', t: 'Hi, I need a cleaning sometime next week. Mornings work best.' },
    { w: 'tool', t: 'find_slots(week: "next", window: "am")' },
    { w: 'agent', t: 'I have Tuesday at 9:30 or Thursday at 8:00. Which works?' },
    { w: 'caller', t: 'Tuesday, please.' },
    { w: 'tool', t: 'create_booking(tue 09:30, "Cleaning")' },
    { w: 'agent', t: "Done. You're booked for Tuesday at 9:30." },
  ],
  [
    { w: 'agent', t: 'Brightline Solar, this is Ada. What can I do for you?' },
    { w: 'caller', t: 'I want to know if solar makes sense for my house.' },
    { w: 'agent', t: 'Happy to help. Do you own the home, and roughly what is your monthly bill?' },
    { w: 'caller', t: 'We own it. Around two hundred a month.' },
    { w: 'tool', t: 'save_lead(owner: true, bill: 200)' },
    { w: 'agent', t: "Thanks, I've passed that on. An advisor will call you back." },
  ],
  [
    { w: 'agent', t: 'Fairway Store support, this is Ada. How can I help?' },
    { w: 'caller', t: "My order hasn't arrived. The number is 4471." },
    { w: 'tool', t: 'get_order(id: 4471)' },
    { w: 'agent', t: "It's out for delivery and should reach you today. Anything else?" },
    { w: 'caller', t: "No, that's all. Thanks." },
  ],
];
const TABS = ['Receptionist', 'Lead qualification', 'Support'];
// Rounded so the server and browser serialize identical inline styles
// (raw Math.sin floats caused a hydration attribute mismatch).
const BARS = Array.from({ length: 56 }, (_, i) => ({
  h: Math.round((10 + Math.abs(Math.sin(i * 1.7) * 30) + (i % 5) * 2) * 100) / 100,
  wave: `aria-wave ${(0.7 + (i % 7) * 0.09).toFixed(2)}s ease-in-out ${((i % 9) * -0.11).toFixed(2)}s infinite`,
}));

const NAV = [
  { href: '#how', label: 'Product' },
  { href: '#usecases', label: 'Use cases' },
  { href: '#pricing', label: 'Pricing' },
];

const USE_CASES = [
  { n: '01', title: 'Receptionist', body: 'Answer every call, and book or reschedule through your own scheduling API.', tag: 'Clinics · salons · home services' },
  { n: '02', title: 'Lead qualification', body: 'Ask callers your questions and send the answers to your CRM.', tag: 'Sales · real estate · solar' },
  { n: '03', title: 'Support', body: 'Answer common questions from the documents and web pages you upload.', tag: 'SaaS · ecommerce · telecom' },
];

/* 30 and 5 mirror the API's FREE_MINUTES_PER_MONTH and FREE_MAX_CALL_MINUTES defaults. */
const PLANS = [
  { name: 'Free', price: '30', per: 'minutes a month', desc: 'Runs on our provider accounts, so you can try it without any keys.', featured: false, features: ['Calls up to 5 minutes', 'Browser test calls', 'Transcripts, recordings and analytics'] },
  { name: 'Your own keys', price: '$0', per: 'platform fee', desc: 'Connect your own speech, language and voice accounts. They bill you directly.', featured: true, features: ['No monthly minute limit', 'Choose the model and voice for each agent', 'Keys are stored encrypted', 'Everything in Free'] },
];

function Header() {
  const [open, setOpen] = useState(false);
  return (
    <header className="hdr">
      <div className="hdr-in">
        <a href="#" className="logo" aria-label={`${APP_NAME} home`}>
          <YumiLogo size={18} />
        </a>
        <nav className="nav" aria-label="Primary">
          {NAV.map((n) => (
            <a key={n.label} href={n.href} className="muted">
              {n.label}
            </a>
          ))}
        </nav>
        <div className="hdr-right">
          <Link href="/login" className="muted login">
            Log in
          </Link>
          <Link href="/signup" className="btn-light">
            Start free
          </Link>
          <button
            type="button"
            className="menu-btn"
            aria-expanded={open}
            aria-controls="aria-mnav"
            aria-label={open ? 'Close menu' : 'Open menu'}
            onClick={() => setOpen((o) => !o)}
          >
            <span />
            <span />
            <span />
          </button>
        </div>
      </div>
      <nav id="aria-mnav" className="mnav" data-open={open} aria-label="Mobile">
        {NAV.map((n) => (
          <a key={n.label} href={n.href} className="muted" onClick={() => setOpen(false)}>
            {n.label}
          </a>
        ))}
        <Link href="/login" className="muted">
          Log in
        </Link>
      </nav>
    </header>
  );
}

function Console({ autoplay }: { autoplay: boolean }) {
  const [tab, setTab] = useState(0);
  const [step, setStep] = useState(1);
  const [onScreen, setOnScreen] = useState(true);
  const [reduced, setReduced] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const script = SCRIPTS[tab];

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // One line every 1900ms; after the last line, hold two ticks, then loop.
  useEffect(() => {
    if (!autoplay || !onScreen || reduced) return;
    const len = script.length;
    const iv = setInterval(() => setStep((s) => (s >= len + 2 ? 1 : s + 1)), 1900);
    return () => clearInterval(iv);
  }, [autoplay, onScreen, reduced, script.length]);

  // Reduced motion: show the whole call at once instead of playing it out.
  const shown = reduced ? script.length : Math.min(step, script.length);
  const last = script[shown - 1];
  const speaking = !reduced && step <= script.length && last && last.w !== 'tool';
  const barColor = last?.w === 'caller' ? '#8A8F98' : 'oklch(0.82 0.15 70)';

  return (
    <div className="console" ref={ref}>
      <div className="con-head">
        <span className="live">
          <i />
          EXAMPLE CALL
        </span>
        <span>+1 (415) 555-0142</span>
        <span className="timer">00:{String(4 + shown * 6).padStart(2, '0')}</span>
      </div>
      <div className="con-tabs">
        {TABS.map((label, i) => (
          <button
            key={label}
            type="button"
            className="con-tab"
            aria-pressed={i === tab}
            onClick={() => {
              setTab(i);
              setStep(1);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="wave" aria-hidden>
        {BARS.map((b, i) => (
          <span
            key={i}
            style={{
              height: b.h,
              background: speaking ? barColor : 'rgba(255,255,255,0.14)',
              animation: speaking ? b.wave : 'none',
              transform: speaking ? undefined : 'scaleY(0.2)',
            }}
          />
        ))}
      </div>
      <div className="transcript">
        {script.slice(0, shown).map((l, i) =>
          l.w === 'tool' ? (
            <div key={i} className="line tool">
              <span className="who c-cyan">TOOL</span>
              <span className="tool-chip">{l.t}</span>
            </div>
          ) : (
            <div key={i} className="line">
              <span className={`who ${l.w === 'agent' ? 'c-amber' : 'c-muted'}`}>
                {l.w === 'agent' ? 'AGENT' : 'CALLER'}
              </span>
              <span className={`said${l.w === 'caller' ? ' c-text2' : ''}`}>{l.t}</span>
            </div>
          ),
        )}
      </div>
    </div>
  );
}

function SecHead({ n, title }: { n: string; title: string }) {
  return (
    <div className="sec-head">
      <span className="eyebrow">{n}</span>
      <h2>{title}</h2>
    </div>
  );
}

function Pricing() {
  return (
    <section id="pricing" className="wrap">
      <SecHead n="03 — PRICING" title="Free while in beta" />
      <div className="plans">
        {PLANS.map((p) => (
          <div key={p.name} className={`plan${p.featured ? ' featured' : ''}`}>
            <div className="plan-top">
              <span>{p.name}</span>
            </div>
            <div className="price">
              <b>{p.price}</b>
              <span>{p.per}</span>
            </div>
            <p className="plan-desc">{p.desc}</p>
            <Link href="/signup" className={`plan-cta${p.featured ? ' btn-primary' : ''}`}>
              Start free
            </Link>
            <div className="feats">
              {p.features.map((f) => (
                <div key={f}>
                  <i>+</i>
                  {f}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function AriaHome({
  headline = 'A',
  autoplay = true,
  className = '',
}: {
  headline?: 'A' | 'B';
  autoplay?: boolean;
  className?: string;
}) {
  return (
    <div className={`aria ${className}`}>
      <Header />

      <main>
        <section className="hero">
          <div className="hero-grid" />
          <div className="hero-glow" />
          <div className="hero-in">
            <div className="hero-copy">
              <div className="hero-eyebrow">
                <i />
                Voice agent platform
              </div>
              {headline === 'B' ? (
                <h1>
                  Phone agents that sound human and <span className="c-amber">ship like code</span>
                </h1>
              ) : (
                <h1>
                  Put a voice agent on your <span className="c-amber">phone line</span>
                </h1>
              )}
              <p className="lead">
                Build AI agents that answer your phone calls, and test them from your browser. Use
                the speech, language and voice providers you prefer.
              </p>
              <div className="ctas">
                <Link href="/signup" className="btn-primary">
                  Start building
                </Link>
              </div>
              <div className="hero-points">
                <div>
                  <b>Provider-agnostic</b>
                  <span className="c-muted">Bring your own STT, LLM and TTS keys</span>
                </div>
                <div>
                  <b>Real phone numbers</b>
                  <span className="c-muted">Inbound calls through Twilio</span>
                </div>
              </div>
            </div>
            <Console autoplay={autoplay} />
          </div>
        </section>

        <section id="how" className="wrap">
          <SecHead n="01 — HOW IT WORKS" title="From prompt to phone number in an afternoon" />
          <div className="steps">
            <div className="step">
              <span className="step-n">BUILD</span>
              <h3>Define the agent</h3>
              <p className="body">
                Write the prompt, pick a voice, and connect your documents and APIs from the
                dashboard.
              </p>
              <pre className="code">
                <span className="c-faint">{'# prompt\n'}</span>
                {'You are Ada, the receptionist\nat '}
                <span className="c-amber">Northside Dental</span>
                {'.\nOffer the caller two times,\nthen confirm the booking.'}
              </pre>
            </div>
            <div className="step">
              <span className="step-n">TEST</span>
              <h3>Talk to it</h3>
              <p className="body">
                Call the agent from your browser, change the prompt and call again. No phone needed.
              </p>
              <div className="tests">
                {['Live transcript', 'Response time per turn', 'Cost per call'].map((name) => (
                  <div key={name}>
                    <span className="c-text2">{name}</span>
                    <span className="c-green">shown</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="step">
              <span className="step-n">SHIP</span>
              <h3>Attach a number</h3>
              <p className="body">
                Connect a phone number, then review every call with its transcript, recording and
                summary.
              </p>
              <div className="ship">
                <div className="ship-row">
                  <span>receptionist</span>
                  <span>inbound</span>
                </div>
                <div className="ship-num">+1 (415) 555-0142</div>
                <div className="ship-ok">
                  <i />
                  Taking calls
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="usecases" className="wrap">
          <SecHead n="02 — USE CASES" title="Built for the calls your team shouldn't have to take" />
          <div className="cards">
            {USE_CASES.map((u) => (
              <div key={u.n} className="uc">
                <span className="step-n">{u.n}</span>
                <h3>{u.title}</h3>
                <p className="body">{u.body}</p>
                <span className="uc-tag">{u.tag}</span>
              </div>
            ))}
          </div>
        </section>

        <Pricing />

        <section className="final">
          <div className="final-glow" />
          <div className="final-in">
            <h2>Your first agent can take a call today</h2>
            <p>Free to start. No card required.</p>
            <div className="ctas">
              <Link href="/signup" className="btn-primary">
                Start building
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="foot">
        <div className="foot-in">
          <span role="img" aria-label={APP_NAME}>
            <YumiLogo size={15} />
          </span>
          <span>© 2026</span>
          <div className="foot-links">
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms">Terms</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
