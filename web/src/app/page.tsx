import type { Metadata } from 'next';
import { CodeTabs } from '@/features/marketing/components/CodeTabs';
import { Hero } from '@/features/marketing/components/Hero';
import { MarketingNav } from '@/features/marketing/components/MarketingNav';
import { Pipeline } from '@/features/marketing/components/Pipeline';
import {
  Deployment,
  Faq,
  Features,
  FinalCta,
  Footer,
  Head,
  Marquee,
  PricingTeaser,
  Quotes,
  Security,
  Steps,
  UseCases,
} from '@/features/marketing/components/Sections';
import { FAQ, HERO, LINKS, PRODUCT } from '@/features/marketing/content';
import './marketing.css';

const DESCRIPTION =
  'Build, test and ship AI phone agents from one API. Swap speech, model and telephony providers without rewriting your app. Self-host it or let us run it.';

export const metadata: Metadata = {
  metadataBase: new URL(LINKS.siteUrl),
  title: `${PRODUCT} — AI voice agents for real phone calls`,
  description: DESCRIPTION,
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    url: '/',
    siteName: PRODUCT,
    title: `${PRODUCT} — AI voice agents for real phone calls`,
    description: DESCRIPTION,
    // PLACEHOLDER: add a 1200×630 image at public/og.png
    images: [{ url: '/og.png', width: 1200, height: 630, alt: `${PRODUCT} voice agent platform` }],
  },
  twitter: {
    card: 'summary_large_image',
    title: `${PRODUCT} — AI voice agents for real phone calls`,
    description: DESCRIPTION,
    images: ['/og.png'],
  },
};

/** Organization + FAQPage, emitted as one @graph so it is a single script. */
function JsonLd() {
  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${LINKS.siteUrl}/#org`,
        name: PRODUCT,
        url: LINKS.siteUrl,
        description: DESCRIPTION,
        // PLACEHOLDER: logo path and social profiles
        logo: `${LINKS.siteUrl}/logo.png`,
      },
      {
        '@type': 'FAQPage',
        '@id': `${LINKS.siteUrl}/#faq`,
        mainEntity: FAQ.map((f) => ({
          '@type': 'Question',
          name: f.q,
          acceptedAnswer: { '@type': 'Answer', text: f.a },
        })),
      },
    ],
  };
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(graph) }}
    />
  );
}

export default function HomePage() {
  return (
    <div className="mkt">
      <JsonLd />

      <a className="mkt-skip" href="#main">
        Skip to content
      </a>

      <MarketingNav />

      <main id="main">
        <Hero />
        <Marquee />

        <section className="mkt-section mkt-section--flush" id="pipeline">
          <div className="mkt-wrap">
            <Head
              kicker="How a call runs"
              title="Every stage is a component you can swap"
              lead="Click a stage to see what plugs into it. Nothing in the chain is locked to one vendor, including the model."
            />
            <Pipeline />
          </div>
        </section>

        <section className="mkt-section">
          <div className="mkt-wrap">
            <Head
              kicker="What you get"
              title="Build it, test it, then watch it on real calls"
              lead="Five things the platform does that a raw model API leaves you to build yourself."
            />
            <Features />
          </div>
        </section>

        <section className="mkt-section" id="developers">
          <div className="mkt-wrap">
            <Head
              kicker="Developers"
              title="One POST places a call"
              lead="No SDK required. Agents are configuration; the API just starts and reads conversations."
            />
            <div className="mkt-dev">
              <CodeTabs />
              <div>
                <p className="mkt-label" style={{ marginBottom: 8 }}>
                  Create an agent in 3 steps
                </p>
                <Steps />
                <a
                  className="mkt-link"
                  href={LINKS.docs}
                  data-analytics-id="dev-docs"
                  data-analytics-location="developers"
                >
                  Read the docs
                </a>
              </div>
            </div>
          </div>
        </section>

        <section className="mkt-section" id="security">
          <div className="mkt-wrap">
            <Head
              kicker="Security"
              title="Call audio can stay inside your network"
              lead="We list a certification only once we hold it. Everything below is deployment fact, not a roadmap."
            />
            <Security />
          </div>
        </section>

        <section className="mkt-section" id="use-cases">
          <div className="mkt-wrap">
            <Head
              kicker="Use cases"
              title="The calls teams hand over first"
              lead="Start with the repetitive half of the queue and keep people on the calls that need them."
            />
            <UseCases />
          </div>
        </section>

        <section className="mkt-section" id="deployment">
          <div className="mkt-wrap">
            <Head
              kicker="Deployment"
              title="Run it yourself or let us run it"
              lead="The same platform in three shapes. Moving between them does not mean rewriting your agents."
            />
            <Deployment />
          </div>
        </section>

        <section className="mkt-section">
          <div className="mkt-wrap">
            <Head kicker="Proof" title="What teams report after switching" />
            <Quotes />
          </div>
        </section>

        <section className="mkt-section" id="pricing">
          <div className="mkt-wrap">
            <Head
              kicker="Pricing"
              title="You pay for connected minutes"
              lead="Usage-based, with provider costs passed through. Self-hosting has no platform fee at all."
            />
            <PricingTeaser />
          </div>
        </section>

        <section className="mkt-section" id="faq">
          <div className="mkt-wrap">
            <Head kicker="FAQ" title="Questions we get before a trial" />
            <Faq />
          </div>
        </section>

        <section className="mkt-section" aria-label={HERO.primaryCta.label}>
          <div className="mkt-wrap">
            <FinalCta />
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
