/**
 * Every word, link and number on the marketing homepage lives here.
 *
 * Anything you must supply before launch is marked `PLACEHOLDER` — grep this
 * file for that string and you have the full replacement checklist. Nothing
 * here is an invented statistic, customer name or certification: unverified
 * values render in an explicit "pending" state rather than as a claim.
 */

import { APP_NAME } from '@/lib/env';

export const PRODUCT = APP_NAME; // set via NEXT_PUBLIC_APP_NAME

export const LINKS = {
  signup: '/signup',
  login: '/login',
  docs: '#', // PLACEHOLDER: docs URL
  pricing: '#pricing', // PLACEHOLDER: full pricing page URL
  github: '#', // PLACEHOLDER: GitHub repo URL
  contact: '#', // PLACEHOLDER: contact / talk-to-sales URL
  status: '#', // PLACEHOLDER: status page URL
  siteUrl: 'https://example.com', // PLACEHOLDER: canonical origin, used by SEO + JSON-LD
} as const;

export const NAV = [
  { label: 'Product', href: '#pipeline' },
  { label: 'Solutions', href: '#use-cases' },
  { label: 'Developers', href: '#developers' },
  { label: 'Pricing', href: '#pricing' },
  { label: 'Docs', href: LINKS.docs },
] as const;

/* ── Hero ────────────────────────────────────────────────────────────────── */

export const HERO = {
  eyebrow: 'Voice agent platform',
  headline: 'Put a voice agent on your phone line',
  subhead:
    'Build, test and ship AI phone agents from one API. Swap the speech, language and telephony providers underneath without rewriting your app.',
  primaryCta: { label: 'Start building', href: LINKS.signup },
  secondaryCta: { label: 'Hear a demo call', href: '#demo-call' },
};

/** Slim proof row under the hero. Each item renders only if `confirmed`. */
export const HERO_PROOF = [
  { label: 'Self-hostable', detail: 'Run the whole stack in your own VPC', confirmed: true },
  { label: 'Provider-agnostic', detail: 'Bring your own STT, LLM and TTS keys', confirmed: true },
  // PLACEHOLDER: flip `confirmed` once you have the real figure, and set `label`.
  { label: 'p50 response latency', detail: 'Add your measured number', confirmed: false },
  { label: 'GitHub stars', detail: 'Add your star count', confirmed: false },
];

/**
 * Hero "hear a sample call" tabs. These transcripts are illustrative scripts,
 * not recordings of real customers.
 * PLACEHOLDER: replace `audio` with a real mp3 path per tab to swap the
 * scripted playback for actual audio.
 */
export const SAMPLE_CALLS = [
  {
    id: 'receptionist',
    label: 'Receptionist',
    summary: 'Books the appointment and writes it to the calendar.',
    audio: null as string | null, // PLACEHOLDER
    turns: [
      { who: 'agent', text: 'Northside Dental, this is Ada. How can I help?' },
      { who: 'caller', text: 'I chipped a tooth. Can I get in today?' },
      { who: 'agent', text: 'I have 2:40 today or 9:15 tomorrow. Which works?' },
      { who: 'caller', text: "Today's better." },
      { who: 'agent', text: 'Booked for 2:40. Texting you the address now.' },
      { who: 'tool', text: 'calendar.createEvent → 14:40, confirmation sent' },
    ],
  },
  {
    id: 'lead-qualification',
    label: 'Lead qualification',
    summary: 'Scores the lead and routes a warm one to a rep.',
    audio: null as string | null, // PLACEHOLDER
    turns: [
      { who: 'agent', text: "Hi, it's Ada from the demo request you filled in." },
      { who: 'caller', text: 'Right — we run about 400 calls a day.' },
      { who: 'agent', text: 'Are those inbound support calls or outbound?' },
      { who: 'caller', text: 'Mostly inbound, and we miss a lot after 6pm.' },
      { who: 'agent', text: 'Let me put you through to someone now.' },
      { who: 'tool', text: 'crm.upsertLead → qualified · handoff to sales queue' },
    ],
  },
  {
    id: 'collections',
    label: 'Collections',
    summary: 'Takes a payment plan without touching card data.',
    audio: null as string | null, // PLACEHOLDER
    turns: [
      { who: 'agent', text: 'Calling about the balance on account ending 4417.' },
      { who: 'caller', text: 'I can pay half now, half next month.' },
      { who: 'agent', text: 'I can set that up. Two payments, 15th and 15th?' },
      { who: 'caller', text: 'That works.' },
      { who: 'agent', text: 'Done. Transferring you to a secure line to pay.' },
      { who: 'tool', text: 'payments.createPlan → 2 instalments · DTMF handoff' },
    ],
  },
];

/* ── Integrations marquee ────────────────────────────────────────────────── */

/**
 * Text wordmarks, not logos — we do not ship third-party marks without
 * permission. PLACEHOLDER: the CRM row is aspirational; trim it to what you
 * actually ship, and check each vendor's brand guidelines before adding logos.
 */
export const INTEGRATIONS = [
  { group: 'Telephony', items: ['Twilio', 'LiveKit SIP'] },
  { group: 'Speech-to-text', items: ['Deepgram', 'Whisper', 'PlayAI'] },
  { group: 'Models', items: ['Claude', 'GPT', 'Gemini', 'Llama'] },
  { group: 'Text-to-speech', items: ['ElevenLabs', 'Cartesia', 'OpenAI', 'PlayAI'] },
  { group: 'CRM', items: ['HubSpot', 'Salesforce', 'Zendesk'] }, // PLACEHOLDER
];

/* ── Pipeline diagram ────────────────────────────────────────────────────── */

export const PIPELINE = [
  {
    id: 'telephony-in',
    step: 'Inbound call',
    blurb: 'A caller dials your number. The call lands on a media server, not a webhook.',
    detail:
      'Bring a number you already own or buy one in the dashboard. SIP trunks and WebRTC hit the same agent, so a web widget and a phone line share one config.',
    plugs: ['Twilio', 'LiveKit SIP', 'Your own SIP trunk', 'Web widget'],
  },
  {
    id: 'stt',
    step: 'Speech-to-text',
    blurb: 'Audio streams to a transcriber while the caller is still talking.',
    detail:
      'Streaming partials drive barge-in: the agent stops speaking the moment a real transcript arrives, not on a timer. Endpointing sensitivity is per agent.',
    plugs: ['Deepgram', 'Whisper', 'PlayAI', 'Custom provider'],
  },
  {
    id: 'llm',
    step: 'Reasoning',
    blurb: 'The model reads the transcript, calls your tools, and writes the reply.',
    detail:
      'Tools are plain HTTP endpoints you describe once. The agent can look up an order, write to a CRM, or hand off to a human mid-sentence.',
    plugs: ['Claude', 'GPT', 'Gemini', 'Self-hosted Llama'],
  },
  {
    id: 'tts',
    step: 'Text-to-speech',
    blurb: 'The reply is spoken back, streamed sentence by sentence.',
    detail:
      'Audio starts playing on the first sentence instead of the full response. Voice, speed and filler behaviour are per agent, not global.',
    plugs: ['ElevenLabs', 'Cartesia', 'OpenAI', 'PlayAI'],
  },
  {
    id: 'telephony-out',
    step: 'Back to the caller',
    blurb: 'Audio returns down the same call leg, with the transcript logged as it goes.',
    detail:
      'Every turn is stored with its latency breakdown, tool calls and recording, so a bad call is something you can open and read rather than guess at.',
    plugs: ['Recording', 'Transcript', 'Per-turn latency', 'Webhooks'],
  },
];

/**
 * PLACEHOLDER: every number below is a stand-in. Replace with your own
 * measured p50s before launch — the section renders a visible
 * "unverified" note until `measured` is set to true.
 */
export const LATENCY = {
  measured: false,
  modes: [
    {
      id: 'cascade',
      label: 'Cascade',
      note: 'STT → LLM → TTS, each swappable',
      segments: [
        { label: 'STT', ms: 0 },
        { label: 'LLM', ms: 0 },
        { label: 'TTS', ms: 0 },
      ],
    },
    {
      id: 'speech-to-speech',
      label: 'Speech-to-speech',
      note: 'One multimodal model, fewer hops',
      segments: [{ label: 'Model', ms: 0 }],
    },
  ],
};

/* ── Feature sections ────────────────────────────────────────────────────── */

export const FEATURES = [
  {
    id: 'builder',
    kicker: 'Build',
    claim: 'Change the prompt without a deploy',
    body: 'Agents are configuration, not code you redeploy. Edit the prompt, voice, tools and guardrails in the dashboard and the next call picks them up.',
    bullets: ['Versioned agent config', 'Per-agent voice and speed', 'Topic guardrails'],
    visual: 'builder',
  },
  {
    id: 'testing',
    kicker: 'Test',
    claim: 'Replay a bad call before you ship the fix',
    body: 'Run a saved transcript back through a changed agent and read the new answer side by side. Simulate the awkward callers, not just the happy path.',
    bullets: ['Transcript replay', 'Scripted test callers', 'Diff the two runs'],
    visual: 'testing',
  },
  {
    id: 'channels',
    kicker: 'Deploy',
    claim: 'One agent answers phone and web',
    body: 'Attach a number, drop in the web widget, or connect your own SIP trunk. The agent config does not fork per channel.',
    bullets: ['Inbound and outbound calls', 'WebRTC widget', 'Bring your own trunk'],
    visual: 'channels',
  },
  {
    id: 'analytics',
    kicker: 'Measure',
    claim: 'Every call shows where the time went',
    body: 'Each turn records its STT, model and speech latency alongside the transcript and tool calls. Slow calls point at the component that caused them.',
    bullets: ['Per-turn latency breakdown', 'Tool call traces', 'Searchable transcripts'],
    visual: 'analytics',
  },
  {
    id: 'handoff',
    kicker: 'Escalate',
    claim: 'The agent hands off mid-call, with context',
    body: 'When a caller asks for a person, or a guardrail trips, the call transfers with the transcript attached so nobody starts from scratch.',
    bullets: ['Warm transfer', 'Transcript follows the call', 'Guardrail-triggered escalation'],
    visual: 'handoff',
  },
];

/* ── Developer section ───────────────────────────────────────────────────── */

export const CODE_TABS = [
  {
    id: 'curl',
    label: 'curl',
    lang: 'bash',
    code: `curl -X POST https://api.example.com/v1/calls \\
  -H "Authorization: Bearer $API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "agentId": "agt_receptionist",
    "to": "+15551234567"
  }'`,
  },
  {
    id: 'python',
    label: 'Python',
    lang: 'python',
    code: `import os, httpx

r = httpx.post(
    "https://api.example.com/v1/calls",
    headers={"Authorization": f"Bearer {os.environ['API_KEY']}"},
    json={"agentId": "agt_receptionist", "to": "+15551234567"},
)
print(r.json()["callId"])`,
  },
  {
    id: 'node',
    label: 'Node',
    lang: 'javascript',
    code: `const res = await fetch("https://api.example.com/v1/calls", {
  method: "POST",
  headers: {
    Authorization: \`Bearer \${process.env.API_KEY}\`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    agentId: "agt_receptionist",
    to: "+15551234567",
  }),
});

const { callId } = await res.json();`,
  },
];
// PLACEHOLDER: point the snippets at your real API host and confirm the
// request shape matches your published API reference.

export const STEPS = [
  { n: '01', title: 'Describe the agent', body: 'Prompt, voice and the tools it may call. One JSON object or one form.' },
  { n: '02', title: 'Attach a number', body: 'Buy one in the dashboard or connect a trunk you already run.' },
  { n: '03', title: 'Call it', body: 'Dial in, or fire the API to have it call out. Read the transcript after.' },
];

/* ── Security ────────────────────────────────────────────────────────────── */

/**
 * `confirmed: false` renders as "in progress", never as a badge. Do not flip
 * one to true until you hold the report.
 */
export const CERTS = [
  { label: 'SOC 2 Type II', confirmed: false }, // PLACEHOLDER
  { label: 'HIPAA', confirmed: false }, // PLACEHOLDER
  { label: 'GDPR', confirmed: false }, // PLACEHOLDER
  { label: 'PCI DSS', confirmed: false }, // PLACEHOLDER
];

export const SECURITY_POINTS = [
  {
    title: 'Self-host the whole stack',
    body: 'The platform runs in your infrastructure. Call audio and transcripts never have to leave it.',
  },
  {
    title: 'Bring your own provider keys',
    body: 'Speech and model calls go out under your accounts, against your own vendor agreements.',
  },
  {
    title: 'Data residency',
    body: 'Pin storage and media to a region you choose.', // PLACEHOLDER: list the regions you actually offer
  },
  {
    title: 'Private VPC deployment',
    body: 'Managed by us, running inside your cloud account, peered to your network.',
  },
];

/* ── Use cases ───────────────────────────────────────────────────────────── */

export const USE_CASES = [
  { title: 'Front desk', body: 'Answer, book and reschedule without a hold queue.', href: '#' },
  { title: 'Lead qualification', body: 'Call every inbound form in under a minute.', href: '#' },
  { title: 'Collections', body: 'Arrange payment plans on a compliant script.', href: '#' },
  { title: 'Support triage', body: 'Resolve the easy half, route the rest with context.', href: '#' },
  { title: 'Appointment reminders', body: 'Confirm, cancel or move — no phone tree.', href: '#' },
  { title: 'Surveys and follow-up', body: 'Ask five questions and write the answers back.', href: '#' },
];
// PLACEHOLDER: point each `href` at its sub-page once those exist.

/* ── Deployment ──────────────────────────────────────────────────────────── */

export const DEPLOYMENTS = [
  {
    id: 'self-host',
    name: 'Self-host',
    body: 'Clone it, run it, own it. No seat count, no call ceiling, no data leaving your network.',
    points: ['Docker or Kubernetes', 'Your provider keys', 'Community support'],
    cta: { label: 'Read the install guide', href: LINKS.docs },
    featured: false,
  },
  {
    id: 'cloud',
    name: 'Managed cloud',
    body: 'We run it. You get numbers, dashboards and upgrades without touching infrastructure.',
    points: ['Usage-based pricing', 'Numbers included', 'Email support'],
    cta: { label: 'Start free', href: LINKS.signup },
    featured: true,
  },
  {
    id: 'vpc',
    name: 'Private VPC',
    body: 'Managed by us inside your cloud account. For teams whose audio cannot leave their perimeter.',
    points: ['Your cloud, your keys', 'SSO and audit log', 'Named support contact'],
    cta: { label: 'Talk to sales', href: LINKS.contact },
    featured: false,
  },
];

/* ── Social proof ────────────────────────────────────────────────────────── */

/**
 * PLACEHOLDER: all three are stand-ins. Replace quote, name, role, company
 * and metric with a real, approved reference, or delete the entry — the
 * section renders an explicit "sample" marker while `approved` is false.
 */
export const QUOTES = [
  {
    quote: 'Add the customer quote here. One or two sentences about a specific change, not a compliment.',
    metric: '00%',
    metricLabel: 'Metric this customer moved',
    name: 'Name',
    role: 'Role',
    company: 'Company',
    approved: false,
  },
  {
    quote: 'Add the second quote here. Ideally about something that broke before and does not now.',
    metric: '00',
    metricLabel: 'Second metric',
    name: 'Name',
    role: 'Role',
    company: 'Company',
    approved: false,
  },
  {
    quote: 'Add the third quote here. Shorter is better; the metric does the persuading.',
    metric: '0.0×',
    metricLabel: 'Third metric',
    name: 'Name',
    role: 'Role',
    company: 'Company',
    approved: false,
  },
];

/* ── Pricing teaser ──────────────────────────────────────────────────────── */

/** PLACEHOLDER: every price below is a stand-in. */
export const PRICING = {
  verified: false,
  lines: [
    { label: 'Per minute of connected call', value: '$0.00' },
    { label: 'Telephony and provider costs', value: 'Passed through at cost' },
    { label: 'Seats, agents, numbers', value: 'Unmetered' },
  ],
  note: 'No minimum, no platform fee, no charge for idle agents. Self-hosting is free.',
};

/* ── FAQ ─────────────────────────────────────────────────────────────────── */

export const FAQ = [
  {
    q: 'How is this different from Vapi, Retell or Bland?',
    a: 'Two things. The whole platform is self-hostable, so the call audio and transcripts can stay inside your network instead of passing through a vendor. And the providers are yours: you bring your own speech and model keys rather than buying them resold at a markup. If you are happy on hosted infrastructure and never want to touch a server, those tools are good and you should use them.',
  },
  {
    q: 'What does a call actually cost?',
    a: 'Platform usage is billed per connected minute. Telephony and speech/model provider charges are passed through at cost when we hold the keys, or billed to you directly by those vendors when you bring your own. Self-hosting removes the platform fee entirely.', // PLACEHOLDER: confirm this matches your billing
  },
  {
    q: 'Can I keep my existing phone numbers?',
    a: 'Yes. Port them in, or point an existing SIP trunk at the platform and keep your current carrier.',
  },
  {
    q: 'Which models and voices can I use?',
    a: 'Any of the supported speech-to-text, language and text-to-speech providers, mixed freely — the agent config names one of each. Adding a provider we do not ship is an interface with three methods.',
  },
  {
    q: 'How does it handle interruptions?',
    a: 'Barge-in is driven by real transcript text, not silence timers, so a cough or a background voice does not cut the agent off. Sensitivity is configurable per agent.',
  },
  {
    q: 'What happens when the agent cannot help?',
    a: 'It transfers the call to a human and passes the transcript with it. You set the conditions — an explicit request, a guardrail trip, or a tool failing.',
  },
  {
    q: 'Is it compliant with HIPAA, SOC 2 or GDPR?',
    a: 'We list only certifications we hold; see the security section for current status. Self-hosting and private-VPC deployment let you keep regulated data inside a boundary you already had audited.',
  },
  {
    q: 'Do I need to know how to code?',
    a: 'No. Agents are built and edited in the dashboard. The API exists for teams who want calls triggered from their own software.',
  },
  {
    q: 'Can it make outbound calls, not just answer them?',
    a: 'Yes. One API call places an outbound call with the agent you name, and the same transcript and latency logging applies.',
  },
  {
    q: 'What languages does it speak?',
    a: 'Whatever your chosen speech and model providers support. The platform does not constrain the list.', // PLACEHOLDER: name your tested languages
  },
];

/* ── Final CTA + footer ──────────────────────────────────────────────────── */

export const FINAL_CTA = {
  headline: 'Your next missed call could be answered',
  body: 'Build an agent, attach a number, and call it yourself. No card to start.',
};

export const FOOTER = [
  {
    heading: 'Product',
    links: [
      { label: 'Pipeline', href: '#pipeline' },
      { label: 'Features', href: '#features' },
      { label: 'Deployment', href: '#deployment' },
      { label: 'Pricing', href: '#pricing' },
      { label: 'Status', href: LINKS.status },
    ],
  },
  {
    heading: 'Solutions',
    links: USE_CASES.slice(0, 5).map((u) => ({ label: u.title, href: u.href })),
  },
  {
    heading: 'Developers',
    links: [
      { label: 'Docs', href: LINKS.docs },
      { label: 'API reference', href: LINKS.docs },
      { label: 'GitHub', href: LINKS.github },
      { label: 'Self-host guide', href: LINKS.docs },
      { label: 'Changelog', href: '#' }, // PLACEHOLDER
    ],
  },
  {
    heading: 'Company',
    links: [
      { label: 'Contact', href: LINKS.contact },
      { label: 'Careers', href: '#' }, // PLACEHOLDER
      { label: 'Blog', href: '#' }, // PLACEHOLDER
    ],
  },
  {
    heading: 'Legal',
    links: [
      { label: 'Privacy', href: '#' }, // PLACEHOLDER
      { label: 'Terms', href: '#' }, // PLACEHOLDER
      { label: 'Security', href: '#security' },
      { label: 'DPA', href: '#' }, // PLACEHOLDER
    ],
  },
];
