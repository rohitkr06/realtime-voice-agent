'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { APP_NAME } from '@/lib/env';
import './aria-home.css';

/* Copy and data are verbatim from the design handoff
   (voice-agent-design/design_handoff_aria_homepage). Metrics and prices are
   placeholders there too — replace them with real figures. */

type Line = { w: 'agent' | 'caller' | 'tool'; t: string; ms?: string };

const SCRIPTS: Line[][] = [
  [
    { w: 'agent', t: 'Northside Dental, this is Ada. How can I help?', ms: '410ms' },
    { w: 'caller', t: 'Hi, I need a cleaning sometime next week. Mornings work best.' },
    { w: 'tool', t: 'calendar.find_slots(week: "next", window: "am")' },
    { w: 'agent', t: 'I have Tuesday at 9:30 or Thursday at 8:00. Which works?', ms: '380ms' },
    { w: 'caller', t: 'Tuesday, please.' },
    { w: 'tool', t: 'calendar.create_event(tue 09:30, "Cleaning")' },
    { w: 'agent', t: "Done. You're booked Tuesday at 9:30. I'll text a confirmation.", ms: '350ms' },
  ],
  [
    { w: 'agent', t: 'Hi Jordan, this is Ada from Brightline Solar. Is now a good time?', ms: '420ms' },
    { w: 'caller', t: 'Sure, I filled out the form yesterday.' },
    { w: 'agent', t: 'Great. Do you own the home, and roughly what is your monthly bill?', ms: '360ms' },
    { w: 'caller', t: 'We own it. Around two hundred a month.' },
    { w: 'tool', t: 'crm.update_lead(score: 82, stage: "qualified")' },
    { w: 'agent', t: 'You qualify for a site survey. Can I book one with our advisor?', ms: '390ms' },
  ],
  [
    { w: 'agent', t: 'Hi, this is Ada calling from Fairway Clinic about invoice 4471.', ms: '400ms' },
    { w: 'caller', t: 'Oh right, I meant to pay that. Can I split it?' },
    { w: 'tool', t: 'billing.get_plan_options(invoice: 4471)' },
    { w: 'agent', t: 'Yes. Three payments of $80 starting on the 1st. Should I set that up?', ms: '370ms' },
    { w: 'caller', t: 'Yes, go ahead.' },
    { w: 'tool', t: 'billing.create_plan(installments: 3)' },
  ],
];
const TABS = ['Receptionist', 'Lead qualification', 'Collections'];
// Rounded so the server and browser serialize identical inline styles
// (raw Math.sin floats caused a hydration attribute mismatch).
const BARS = Array.from({ length: 56 }, (_, i) => ({
  h: Math.round((10 + Math.abs(Math.sin(i * 1.7) * 30) + (i % 5) * 2) * 100) / 100,
  wave: `aria-wave ${(0.7 + (i % 7) * 0.09).toFixed(2)}s ease-in-out ${((i % 9) * -0.11).toFixed(2)}s infinite`,
}));

const NAV = [
  { href: '#how', label: 'Product' },
  { href: '#usecases', label: 'Solutions' },
  { href: '#builder', label: 'Developers' },
  { href: '#pricing', label: 'Pricing' },
  { href: '#', label: 'Docs' },
];

const FLOW_PATHS = [
  'M204 196 L260 196',
  'M460 196 C500 196 500 92 540 92',
  'M460 196 L540 196',
  'M460 196 C500 196 500 316 540 316',
  'M740 92 C770 92 766 196 796 196',
  'M740 196 L796 196',
  'M740 316 C770 316 766 196 796 196',
];
const NODES = [
  { kind: 'TRIGGER', title: 'Inbound call', left: 24, top: 168, width: 180 },
  { kind: 'LLM · ACTIVE', tone: 'c-amber', title: 'Greet and detect intent', sub: '3 branches', left: 260, top: 160, width: 200, active: true },
  { kind: 'TOOL', tone: 'c-cyan', title: 'Book appointment', sub: 'calendar.create_event', left: 540, top: 48, width: 200 },
  { kind: 'KNOWLEDGE', tone: 'c-cyan', title: 'Answer from FAQ', left: 540, top: 168, width: 200 },
  { kind: 'HANDOFF', title: 'Transfer to front desk', left: 540, top: 288, width: 200 },
  { kind: 'WEBHOOK', title: 'Post call summary', left: 796, top: 168, width: 180 },
];

const USE_CASES = [
  { n: '01', title: 'Receptionist', body: 'Answer every call, book and reschedule appointments, and route the rest.', tag: 'Clinics · salons · home services' },
  { n: '02', title: 'Lead qualification', body: 'Call new leads within a minute, ask your questions, and write scores to the CRM.', tag: 'Sales · real estate · solar' },
  { n: '03', title: 'Collections', body: 'Friendly payment reminders that set up plans and log every promise to pay.', tag: 'Healthcare · lending · utilities' },
  { n: '04', title: 'Support triage', body: 'Resolve common questions from your docs and hand off with full context.', tag: 'SaaS · ecommerce · telecom' },
];

const METRICS = [
  { value: '<500', unit: 'ms', label: 'p50 response latency' },
  { value: '99.95', unit: '%', label: 'Uptime SLA' },
  { value: '30', unit: '+', label: 'Languages and accents' },
  { value: '1,000', unit: '+', label: 'Concurrent calls' },
];

const plans = (annual: boolean) => [
  { name: 'Developer', price: '$0', per: 'to start', desc: 'Everything you need to build and test. Pay per minute once you go live.', cta: 'Start free', featured: false, features: ['$0.09 per call minute', '1 phone number', 'Simulated test calls', 'Bring your own provider keys'] },
  { name: 'Growth', price: annual ? '$399' : '$499', per: '/ month', desc: 'For teams running agents in production across several lines.', cta: 'Start trial', featured: true, features: ['$0.06 per call minute', '10 phone numbers', 'Workflow versioning and rollbacks', 'Call analytics and exports', 'Priority support'] },
  { name: 'Enterprise', price: 'Custom', per: '', desc: 'Volume pricing, dedicated infrastructure and compliance reviews.', cta: 'Talk to sales', featured: false, features: ['Volume minute pricing', 'Private deployment', 'SSO and audit logs', 'HIPAA and SOC 2 support', 'Dedicated engineer'] },
];

function Header() {
  const [open, setOpen] = useState(false);
  return (
    <header className="hdr">
      <div className="hdr-in">
        <a href="#" className="logo">
          <span className="logo-bars" aria-hidden>
            <span style={{ height: 10 }} />
            <span style={{ height: 20 }} />
            <span style={{ height: 14 }} />
          </span>
          {APP_NAME}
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
          LIVE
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
              <span className="ms">{l.ms ?? ''}</span>
            </div>
          ),
        )}
      </div>
      <div className="con-foot">
        <div>
          <span>STT</span>
          <b>90ms</b>
        </div>
        <div>
          <span>LLM</span>
          <b>210ms</b>
        </div>
        <div>
          <span>TTS</span>
          <b>120ms</b>
        </div>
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
  const [billing, setBilling] = useState(0);
  return (
    <section id="pricing" className="wrap">
      <div className="pricing-head">
        <SecHead n="04 — PRICING" title="Pay for minutes, not seats" />
        <div className="seg">
          {['Monthly', 'Annual −20%'].map((label, i) => (
            <button key={label} type="button" aria-pressed={i === billing} onClick={() => setBilling(i)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="plans">
        {plans(billing === 1).map((p) => (
          <div key={p.name} className={`plan${p.featured ? ' featured' : ''}`}>
            <div className="plan-top">
              <span>{p.name}</span>
              {p.featured && <span className="plan-badge">POPULAR</span>}
            </div>
            <div className="price">
              <b>{p.price}</b>
              <span>{p.per}</span>
            </div>
            <p className="plan-desc">{p.desc}</p>
            {/* Enterprise's "Talk to sales" has no destination yet; the others sign up. */}
            <Link
              href={p.cta === 'Talk to sales' ? '#' : '/signup'}
              className={`plan-cta${p.featured ? ' btn-primary' : ''}`}
            >
              {p.cta}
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
                Build, test and ship AI phone agents from one API. Swap the speech, language and
                telephony providers underneath without rewriting your app.
              </p>
              <div className="ctas">
                <Link href="/signup" className="btn-primary">
                  Start building
                </Link>
                {/* ponytail: no demo recording exists yet; wire this to an <audio> player once one does. */}
                <a href="#" className="btn-outline">
                  <span className="play" />
                  Hear a demo call
                </a>
              </div>
              <div className="hero-points">
                <div>
                  <b>Provider-agnostic</b>
                  <span className="c-muted">Bring your own STT, LLM and TTS keys</span>
                </div>
                <div>
                  <b>Real phone numbers</b>
                  <span className="c-muted">SIP, Twilio or your own carrier</span>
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
                Write the prompt, attach tools and pick providers in the visual builder or in code.
              </p>
              <pre className="code">
                <span className="c-faint">const</span>
                {` agent = ${APP_NAME.toLowerCase()}.agents.`}
                <span className="c-amber">create</span>
                {'({\n  voice: '}
                <span className="c-cyan">{'"ada"'}</span>
                {',\n  llm: '}
                <span className="c-cyan">{'"your-model"'}</span>
                {',\n  tools: [calendar, crm],\n})'}
              </pre>
            </div>
            <div className="step">
              <span className="step-n">TEST</span>
              <h3>Run simulated calls</h3>
              <p className="body">
                Replay hundreds of scripted callers against every change. Catch regressions before a
                customer does.
              </p>
              <div className="tests">
                {[
                  ['reschedule_appt', true],
                  ['angry_caller', true],
                  ['spanish_mid_call', false],
                ].map(([name, ok]) => (
                  <div key={String(name)}>
                    <span className="c-text2">{name}</span>
                    <span className={ok ? 'c-green' : 'c-red'}>{ok ? 'pass' : 'fail'}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="step">
              <span className="step-n">SHIP</span>
              <h3>Attach a number</h3>
              <p className="body">
                Buy or port a number, deploy a version, and watch every call with transcripts and
                traces.
              </p>
              <div className="ship">
                <div className="ship-row">
                  <span>receptionist</span>
                  <span>v14</span>
                </div>
                <div className="ship-num">+1 (415) 555-0142</div>
                <div className="ship-ok">
                  <i />
                  Deployed · taking calls
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="builder" className="builder">
          <div className="wrap">
            <div className="builder-head">
              <SecHead n="02 — WORKFLOW BUILDER" title="Draw the conversation. Export it as code." />
              <p className="builder-lead">
                Branch on intent, call your APIs mid-sentence, and hand off to a person when needed.
                Product teams edit the flow; engineers review the diff.
              </p>
            </div>
            <div className="canvas-panel">
              <div className="toolbar">
                <span style={{ color: '#ECEDEF' }}>receptionist.flow</span>
                <span>·</span>
                <span>6 nodes</span>
                <span className="tb-sim">Simulate</span>
                <span className="tb-deploy">Deploy v15</span>
              </div>
              <div className="canvas">
                <svg width={1000} height={400} aria-hidden>
                  {FLOW_PATHS.map((d, i) => (
                    <path
                      key={d}
                      d={d}
                      fill="none"
                      strokeWidth={1.5}
                      strokeDasharray="4 8"
                      style={{
                        stroke: i === 0 || i === 1 || i === 4 ? 'oklch(0.82 0.15 70)' : 'rgba(255,255,255,0.22)',
                      }}
                    />
                  ))}
                </svg>
                {NODES.map((n) => (
                  <div
                    key={n.title}
                    className={`node${n.active ? ' active' : ''}`}
                    style={{ left: n.left, top: n.top, width: n.width }}
                  >
                    <div className={`node-kind ${n.tone ?? ''}`}>{n.kind}</div>
                    <div className="node-title">{n.title}</div>
                    {n.sub && <div className="node-sub">{n.sub}</div>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section id="usecases" className="wrap">
          <SecHead n="03 — USE CASES" title="Built for the calls your team shouldn't have to take" />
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

        <section className="band">
          <div className="metrics">
            {METRICS.map((m) => (
              <div key={m.label} className="metric">
                <span className="metric-v">
                  {m.value}
                  <span className="metric-u">{m.unit}</span>
                </span>
                <span className="metric-l">{m.label}</span>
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
              <a href="#" className="btn-outline">
                Talk to sales
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="foot">
        <div className="foot-in">
          <b>{APP_NAME}</b>
          <span>© 2026</span>
          <div className="foot-links">
            <a href="#">Docs</a>
            <a href="#">Status</a>
            <a href="#">Privacy</a>
            <a href="#">Terms</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
