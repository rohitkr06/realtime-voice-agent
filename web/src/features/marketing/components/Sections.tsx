import Link from 'next/link';
import { Reveal } from './Reveal';
import {
  CERTS,
  DEPLOYMENTS,
  FAQ,
  FEATURES,
  FINAL_CTA,
  FOOTER,
  INTEGRATIONS,
  LINKS,
  PRICING,
  PRODUCT,
  QUOTES,
  SECURITY_POINTS,
  STEPS,
  USE_CASES,
} from '../content';

/* ── Section heading ─────────────────────────────────────────────────────── */

export function Head({ kicker, title, lead }: { kicker: string; title: string; lead?: string }) {
  return (
    <Reveal className="mkt-head">
      <p className="mkt-label">{kicker}</p>
      <h2>{title}</h2>
      {lead && <p className="mkt-lead">{lead}</p>}
    </Reveal>
  );
}

/* ── Integration marquee ─────────────────────────────────────────────────── */

export function Marquee() {
  // Rendered twice so the -50% translate loops seamlessly. The clone is
  // aria-hidden so screen readers hear the list once.
  const groups = (dup: boolean) =>
    INTEGRATIONS.map((g) => (
      <div className="mkt-marquee__group" key={`${g.group}-${dup}`}>
        <span className="mkt-label">{g.group}</span>
        {g.items.map((name) => (
          <span className="mkt-marquee__name" key={name}>
            {name}
          </span>
        ))}
      </div>
    ));

  return (
    <section className="mkt-marquee" aria-label="Supported providers and integrations">
      <div className="mkt-marquee__track">
        {groups(false)}
        <div aria-hidden="true" style={{ display: 'flex' }}>
          {groups(true)}
        </div>
      </div>
    </section>
  );
}

/* ── Feature visuals ─────────────────────────────────────────────────────── */

function Visual({ kind }: { kind: string }) {
  if (kind === 'builder') {
    return (
      <div className="mkt-visual">
        <div className="mkt-vrow">
          Prompt <span className="mkt-vrow__tag">v12 · live</span>
        </div>
        <div className="mkt-vrow mkt-vrow--accent">
          Voice <span className="mkt-vrow__tag">editing</span>
        </div>
        <div className="mkt-vrow">
          Tools <span className="mkt-vrow__tag">4 attached</span>
        </div>
        <div className="mkt-vrow">
          Guardrails <span className="mkt-vrow__tag">3 topics</span>
        </div>
      </div>
    );
  }
  if (kind === 'testing') {
    return (
      <div className="mkt-visual">
        <span className="mkt-label">Replay · call_8f21</span>
        <div className="mkt-vrow">
          Before <span className="mkt-vrow__tag">&quot;I can&apos;t help with that.&quot;</span>
        </div>
        <div className="mkt-vrow mkt-vrow--accent">
          After <span className="mkt-vrow__tag">&quot;Let me check that order.&quot;</span>
        </div>
        <div className="mkt-vrow">
          Tool called <span className="mkt-vrow__tag">orders.lookup ✓</span>
        </div>
      </div>
    );
  }
  if (kind === 'channels') {
    return (
      <div className="mkt-visual">
        <div className="mkt-vrow">
          Inbound number <span className="mkt-vrow__tag">+1 555 0142</span>
        </div>
        <div className="mkt-vrow">
          Outbound campaign <span className="mkt-vrow__tag">API triggered</span>
        </div>
        <div className="mkt-vrow">
          Web widget <span className="mkt-vrow__tag">embed</span>
        </div>
        <div className="mkt-vrow mkt-vrow--accent">
          Same agent <span className="mkt-vrow__tag">one config</span>
        </div>
      </div>
    );
  }
  if (kind === 'analytics') {
    // A per-turn latency breakdown, drawn with static bars. Proportions are
    // illustrative of the shape of the chart, not a published measurement.
    const rows: [string, number][] = [
      ['stt', 22],
      ['llm', 58],
      ['tts', 34],
      ['net', 12],
    ];
    return (
      <div className="mkt-visual">
        <span className="mkt-label">Turn 4 of 11 · where the time went</span>
        {rows.map(([k, w]) => (
          <div className="mkt-vmeter" key={k}>
            <span>{k}</span>
            <span className="mkt-bar__track">
              <span
                className="mkt-bar__fill"
                style={{ '--w': w / 100 } as React.CSSProperties}
              />
            </span>
          </div>
        ))}
        <p className="mkt-tbd">
          <span aria-hidden="true">◇</span> Illustrative proportions
        </p>
      </div>
    );
  }
  return (
    <div className="mkt-visual">
      <div className="mkt-vrow">
        Caller <span className="mkt-vrow__tag">&quot;Can I speak to someone?&quot;</span>
      </div>
      <div className="mkt-vrow mkt-vrow--accent">
        Transfer <span className="mkt-vrow__tag">→ support queue</span>
      </div>
      <div className="mkt-vrow">
        Handed over <span className="mkt-vrow__tag">transcript attached</span>
      </div>
    </div>
  );
}

export function Features() {
  return (
    <div id="features">
      {FEATURES.map((f, i) => (
        <Reveal
          key={f.id}
          as="article"
          className={`mkt-feature ${i % 2 ? 'mkt-feature--flip' : ''}`.trim()}
        >
          <div className="mkt-feature__copy">
            <p className="mkt-label">{f.kicker}</p>
            <h3>{f.claim}</h3>
            <p>{f.body}</p>
            <ul className="mkt-feature__bullets">
              {f.bullets.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          </div>
          <Visual kind={f.visual} />
        </Reveal>
      ))}
    </div>
  );
}

/* ── Developer steps ─────────────────────────────────────────────────────── */

export function Steps() {
  return (
    <ol className="mkt-steps">
      {STEPS.map((s) => (
        <li className="mkt-step" key={s.n}>
          <span className="mkt-step__n">{s.n}</span>
          <span>
            <span className="mkt-card__title" style={{ display: 'block', marginBottom: 4 }}>
              {s.title}
            </span>
            <span className="mkt-card__body">{s.body}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/* ── Security ────────────────────────────────────────────────────────────── */

export function Security() {
  return (
    <>
      <Reveal className="mkt-grid" style={{ marginBottom: 18 }}>
        {CERTS.map((c) => (
          <div className="mkt-cert" key={c.label} data-confirmed={c.confirmed}>
            <span aria-hidden="true">{c.confirmed ? '✓' : '◇'}</span>
            <span>
              {c.label}
              {!c.confirmed && (
                <span className="mkt-note" style={{ display: 'block' }}>
                  Not yet certified
                </span>
              )}
            </span>
          </div>
        ))}
      </Reveal>
      <Reveal className="mkt-grid">
        {SECURITY_POINTS.map((p) => (
          <div className="mkt-card" key={p.title}>
            <span className="mkt-card__title">{p.title}</span>
            <p className="mkt-card__body">{p.body}</p>
          </div>
        ))}
      </Reveal>
    </>
  );
}

/* ── Use cases ───────────────────────────────────────────────────────────── */

export function UseCases() {
  return (
    <Reveal className="mkt-grid">
      {USE_CASES.map((u) => (
        <a
          className="mkt-card"
          key={u.title}
          href={u.href}
          data-analytics-id={`usecase-${u.title.toLowerCase().replace(/\s+/g, '-')}`}
          data-analytics-location="use-cases"
        >
          <span className="mkt-card__title">{u.title}</span>
          <p className="mkt-card__body">{u.body}</p>
          <span className="mkt-card__more">Read more →</span>
        </a>
      ))}
    </Reveal>
  );
}

/* ── Deployment ──────────────────────────────────────────────────────────── */

export function Deployment() {
  return (
    <Reveal className="mkt-grid">
      {DEPLOYMENTS.map((d) => (
        <div
          className={`mkt-card ${d.featured ? 'mkt-card--featured' : ''}`.trim()}
          key={d.id}
        >
          <span className="mkt-card__title">{d.name}</span>
          <p className="mkt-card__body">{d.body}</p>
          <ul className="mkt-feature__bullets" style={{ marginBottom: 18 }}>
            {d.points.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <Link
            href={d.cta.href}
            className={`mkt-btn ${d.featured ? 'mkt-btn--primary' : 'mkt-btn--secondary'} mkt-btn--sm`}
            style={{ marginTop: 'auto', alignSelf: 'flex-start' }}
            data-analytics-id={`deployment-${d.id}`}
            data-analytics-location="deployment"
          >
            {d.cta.label}
          </Link>
        </div>
      ))}
    </Reveal>
  );
}

/* ── Social proof ────────────────────────────────────────────────────────── */

export function Quotes() {
  return (
    <Reveal className="mkt-grid">
      {QUOTES.map((q, i) => (
        <figure className="mkt-quote" key={i}>
          {!q.approved && (
            <span className="mkt-tbd">
              <span aria-hidden="true">◇</span> Sample — replace
            </span>
          )}
          <span className="mkt-quote__metric">{q.metric}</span>
          <span className="mkt-note">{q.metricLabel}</span>
          <blockquote>{q.quote}</blockquote>
          <figcaption>
            <span>{q.name}</span>
            <span>
              {q.role}, {q.company}
            </span>
          </figcaption>
        </figure>
      ))}
    </Reveal>
  );
}

/* ── Pricing teaser ──────────────────────────────────────────────────────── */

export function PricingTeaser() {
  return (
    <Reveal className="mkt-price">
      <ul className="mkt-price__rows">
        {PRICING.lines.map((l) => (
          <li className="mkt-price__row" key={l.label}>
            <span>{l.label}</span>
            <span className="mkt-price__v">{l.value}</span>
          </li>
        ))}
      </ul>
      <p className="mkt-card__body">{PRICING.note}</p>
      {!PRICING.verified && (
        <p className="mkt-tbd">
          <span aria-hidden="true">◇</span> Prices are placeholders
        </p>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        <Link
          href={LINKS.signup}
          className="mkt-btn mkt-btn--primary"
          data-analytics-id="pricing-signup"
          data-analytics-location="pricing"
        >
          Start free
        </Link>
        <a
          href={LINKS.pricing}
          className="mkt-btn mkt-btn--secondary"
          data-analytics-id="pricing-full"
          data-analytics-location="pricing"
        >
          See full pricing
        </a>
      </div>
    </Reveal>
  );
}

/* ── FAQ ─────────────────────────────────────────────────────────────────── */

export function Faq() {
  // Native <details>: keyboard-operable and expandable with zero JavaScript,
  // and it stays open if the browser search finds text inside it.
  return (
    <Reveal className="mkt-faq">
      {FAQ.map((f, i) => (
        <details key={i}>
          <summary
            data-analytics-id={`faq-${i}`}
            data-analytics-location="faq"
          >
            {f.q}
          </summary>
          <p className="mkt-faq__a">{f.a}</p>
        </details>
      ))}
    </Reveal>
  );
}

/* ── Final CTA ───────────────────────────────────────────────────────────── */

export function FinalCta() {
  return (
    <Reveal className="mkt-cta">
      <h2>{FINAL_CTA.headline}</h2>
      <p className="mkt-lead" style={{ textAlign: 'center' }}>
        {FINAL_CTA.body}
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'center' }}>
        <Link
          href={LINKS.signup}
          className="mkt-btn mkt-btn--primary"
          data-analytics-id="final-primary"
          data-analytics-location="final-cta"
        >
          Start building
        </Link>
        <a
          href={LINKS.contact}
          className="mkt-btn mkt-btn--secondary"
          data-analytics-id="final-secondary"
          data-analytics-location="final-cta"
        >
          Talk to sales
        </a>
      </div>
    </Reveal>
  );
}

/* ── Footer ──────────────────────────────────────────────────────────────── */

export function Footer() {
  return (
    <footer className="mkt-footer">
      <div className="mkt-wrap">
        <div className="mkt-footer__cols">
          <div className="mkt-footer__col">
            <p className="mkt-logo" style={{ marginBottom: 10 }}>
              {PRODUCT}
            </p>
            <p className="mkt-card__body" style={{ maxWidth: '28ch' }}>
              AI phone agents you can host yourself.
            </p>
          </div>
          {FOOTER.map((col) => (
            <div className="mkt-footer__col" key={col.heading}>
              <h2>{col.heading}</h2>
              <ul>
                {col.links.map((l) => (
                  <li key={l.label}>
                    <a
                      href={l.href}
                      data-analytics-id={`footer-${l.label.toLowerCase().replace(/\s+/g, '-')}`}
                      data-analytics-location="footer"
                    >
                      {l.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="mkt-footer__bottom">
          <span>
            © {new Date().getFullYear()} {PRODUCT}
          </span>
          <span className="mkt-note">Built on LiveKit</span>
        </div>
      </div>
    </footer>
  );
}
