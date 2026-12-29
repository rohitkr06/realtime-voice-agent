'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Plus, ShoppingCart, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Select, SegmentedControl, Switch } from '@/components/ui/Field';
import type { Agent } from '@/lib/api/agents';
import {
  validMinutes,
  validSeconds,
  type AgentDraft,
  type AnalysisFieldDraft,
  type ToolDraft,
} from '../useAgentConfig';
import { BuyNumberModal } from './BuyNumberModal';

/** Mirrors the API's MATURE_CONTENT_ENABLED; without it the setting does nothing. */
const MATURE_CONTENT_ENABLED = process.env.NEXT_PUBLIC_MATURE_CONTENT_ENABLED === 'true';

const MAX_ANALYSIS_FIELDS = 10;
const E164 = /^\+[1-9]\d{6,14}$/;
/** Server defaults for the silence timers (src/voice-agent idle handling). */
const DEFAULT_REMIND_SEC = 15;
const DEFAULT_HANGUP_SEC = 60;

const FIELD_TYPE_LABELS: Record<AnalysisFieldDraft['type'], string> = {
  text: 'Text',
  number: 'Number',
  boolean: 'Yes / No',
  choice: 'Choice',
};

const RESPONSIVENESS_OPTIONS: { value: AgentDraft['responsiveness']; label: string }[] = [
  { value: 'patient', label: 'Patient' },
  { value: 'normal', label: 'Normal' },
  { value: 'snappy', label: 'Snappy' },
];

/** Mirrors the server's timing table (src/voice-agent/responsiveness.ts). */
const RESPONSIVENESS_HINTS: Record<AgentDraft['responsiveness'], string> = {
  patient: 'Waits longer before replying and never starts early. Good for callers who pause to think.',
  normal: 'Replies about a quarter-second after the caller stops. The default.',
  snappy: 'Replies as soon as possible. Can cut off callers who pause mid-sentence.',
};

const SENSITIVITY_OPTIONS: { value: string; label: string; hint: string }[] = [
  { value: '0.2', label: 'Resilient', hint: 'Keeps talking until there is a clear interruption.' },
  { value: '', label: 'Default', hint: 'Balanced. Ignores short sounds like "mm-hm".' },
  { value: '0.6', label: 'Responsive', hint: 'Stops quickly when the caller starts talking.' },
  { value: '0.9', label: 'Aggressive', hint: 'Stops almost immediately at any sound.' },
];

const WEBHOOK_EVENTS = ['call.started', 'call.ended', 'call.analyzed'];

const SECTIONS = [
  ['phone', 'Phone number'],
  ['conversation', 'Conversation'],
  ['silence', 'Silence'],
  ['safety', 'Safety and privacy'],
  ['analysis', 'Post-call analysis'],
  ['webhook', 'Webhook'],
  ['developer', 'Developer'],
] as const;
type SectionId = (typeof SECTIONS)[number][0];

/**
 * Agent settings outside the main build flow (design_handoff_yumi_agent_settings,
 * screen 2): a sticky section nav on the left, and one setting per row with
 * its label and description beside the control. Edits go into the page draft
 * like every other tab and save with the header's Save button.
 */
export function AdvancedTab({
  agent,
  draft,
  setField,
  toolDrafts,
}: {
  agent: Agent;
  draft: AgentDraft;
  setField: <K extends keyof AgentDraft>(key: K, value: AgentDraft[K]) => void;
  toolDrafts: Record<string, ToolDraft>;
}) {
  const [showBuyModal, setShowBuyModal] = useState(false);
  const { active, goTo, rootRef } = useSectionSpy();

  // ── Derived values and validation ──
  const phoneInvalid = draft.phoneNumber.trim() !== '' && !E164.test(draft.phoneNumber.trim());
  const maxInvalid = draft.maxCallMinutes.trim() !== '' && validMinutes(draft.maxCallMinutes) === null;
  const remindVal = validSeconds(draft.idleReminderSeconds, 300);
  const hangVal = validSeconds(draft.idleHangupSeconds, 1800);
  const remind = remindVal ?? DEFAULT_REMIND_SEC;
  const hang = hangVal ?? DEFAULT_HANGUP_SEC;
  const remindInvalid = draft.idleReminderSeconds.trim() !== '' && remindVal === null;
  const hangInvalid = draft.idleHangupSeconds.trim() !== '' && hangVal === null;
  const hangOrderBad = remind > 0 && hang > 0 && hang <= remind;
  const hookInvalid = draft.webhookUrl.trim() !== '' && !/^https:\/\/\S+/i.test(draft.webhookUrl.trim());
  const sensitivity = SENSITIVITY_OPTIONS.find((o) => o.value === draft.interruptionSensitivity) ?? SENSITIVITY_OPTIONS[1];
  const enabledTools = Object.entries(toolDrafts).filter(([, d]) => d.enabled);

  return (
    <>
      {showBuyModal && (
        <BuyNumberModal
          onClose={() => setShowBuyModal(false)}
          onPurchased={(phoneNumber) => {
            setField('phoneNumber', phoneNumber);
            setShowBuyModal(false);
          }}
        />
      )}
      <div className="adv" ref={rootRef}>
        <nav className="adv-nav" aria-label="Advanced settings sections">
          {SECTIONS.map(([id, label]) => (
            <a
              key={id}
              href={`#adv-${id}`}
              className="adv-nav__item"
              aria-current={active === id ? 'true' : undefined}
              onClick={(e) => {
                e.preventDefault();
                goTo(id);
              }}
            >
              {label}
            </a>
          ))}
        </nav>

        <div className="adv-main">
          {/* ── Phone number ── */}
          <AdvSection id="phone" title="Phone number" description="Inbound calls to this number start this agent.">
            <SettingRow label="Twilio number" description="E.164 format" htmlFor="adv-phone-input">
              <div className="flex flex-col gap-1.5">
                <div className="flex gap-2">
                  <input
                    id="adv-phone-input"
                    className="input min-w-0 flex-1 font-mono"
                    value={draft.phoneNumber}
                    placeholder="+15551234567"
                    aria-invalid={phoneInvalid || undefined}
                    onChange={(e) => setField('phoneNumber', e.target.value)}
                  />
                  <Button variant="secondary" size="sm" className="flex-shrink-0 whitespace-nowrap" onClick={() => setShowBuyModal(true)}>
                    <ShoppingCart size={14} strokeWidth={2} aria-hidden="true" />
                    Buy a number
                  </Button>
                </div>
                {phoneInvalid && <span className="cf-error">Start with + and the country code, digits only.</span>}
              </div>
            </SettingRow>
          </AdvSection>

          {/* ── Conversation ── */}
          <AdvSection id="conversation" title="Conversation" description="Turn-taking and call length.">
            <SettingRow label="Responsiveness" description="How long the agent waits after the caller stops.">
              <div className="flex flex-col items-start gap-1.5">
                <SegmentedControl
                  label="Responsiveness"
                  value={draft.responsiveness}
                  options={RESPONSIVENESS_OPTIONS}
                  onChange={(v) => setField('responsiveness', v)}
                />
                <span className="cf-hint">{RESPONSIVENESS_HINTS[draft.responsiveness]}</span>
              </div>
            </SettingRow>
            <SettingRow label="Interruptions" description="How readily the agent stops when the caller talks over it.">
              <div className="flex flex-col items-start gap-1.5">
                <SegmentedControl
                  label="Interruptions"
                  value={sensitivity.value}
                  options={SENSITIVITY_OPTIONS}
                  onChange={(v) => setField('interruptionSensitivity', v)}
                />
                <span className="cf-hint">{sensitivity.hint}</span>
              </div>
            </SettingRow>
            <SettingRow
              label="Max call length"
              description="Leave empty for the platform limit. Free calls on platform keys keep their shorter cap."
              htmlFor="adv-max-len"
            >
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  <span className="cf-suffix" data-invalid={maxInvalid || undefined}>
                    <input
                      id="adv-max-len"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={240}
                      step={1}
                      value={draft.maxCallMinutes}
                      placeholder="—"
                      onChange={(e) => setField('maxCallMinutes', e.target.value)}
                    />
                    <span>min</span>
                  </span>
                  <span className="cf-hint">
                    {validMinutes(draft.maxCallMinutes) ? `Calls end after ${validMinutes(draft.maxCallMinutes)} min` : 'Platform limit'}
                  </span>
                </div>
                {maxInvalid && <span className="cf-error">Whole minutes from 1 to 240.</span>}
              </div>
            </SettingRow>
          </AdvSection>

          {/* ── Silence ── */}
          <AdvSection
            id="silence"
            title="Silence"
            description="What the agent does when the caller goes quiet. Set a step to 0 to turn it off."
          >
            <div className="adv-row adv-row--stack">
              <SilenceTimeline remind={remind} hang={hang} />
              <div className="adv-silence">
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="adv-remind" className="flex items-center gap-2 text-[13px] font-medium">
                      <span className="adv-marker" aria-hidden="true" />
                      Check in after
                    </label>
                    <span className="cf-suffix cf-suffix--sm" data-invalid={remindInvalid || undefined}>
                      <input
                        id="adv-remind"
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={300}
                        value={draft.idleReminderSeconds}
                        placeholder={String(DEFAULT_REMIND_SEC)}
                        onChange={(e) => setField('idleReminderSeconds', e.target.value)}
                      />
                      <span>sec</span>
                    </span>
                  </div>
                  <input
                    className="input"
                    value={draft.idleReminderText}
                    placeholder="Are you still there?"
                    maxLength={200}
                    aria-label="Check-in line"
                    onChange={(e) => setField('idleReminderText', e.target.value)}
                  />
                  <span className={remindInvalid ? 'cf-error' : 'cf-hint'}>
                    {remindInvalid
                      ? 'Whole seconds from 0 to 300.'
                      : 'Said once. Empty uses a built-in line (English or Hindi).'}
                  </span>
                </div>
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="adv-hang" className="flex items-center gap-2 text-[13px] font-medium">
                      <span className="adv-marker" data-filled aria-hidden="true" />
                      Hang up after
                    </label>
                    <span className="cf-suffix cf-suffix--sm" data-invalid={hangInvalid || hangOrderBad || undefined}>
                      <input
                        id="adv-hang"
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={1800}
                        value={draft.idleHangupSeconds}
                        placeholder={String(DEFAULT_HANGUP_SEC)}
                        onChange={(e) => setField('idleHangupSeconds', e.target.value)}
                      />
                      <span>sec</span>
                    </span>
                  </div>
                  <input
                    className="input"
                    value={draft.idleHangupText}
                    placeholder="It seems you've stepped away, so I'll end the call now. Goodbye!"
                    maxLength={300}
                    aria-label="Goodbye line"
                    onChange={(e) => setField('idleHangupText', e.target.value)}
                  />
                  <span className={hangInvalid || hangOrderBad ? 'cf-error' : 'cf-hint'}>
                    {hangInvalid
                      ? 'Whole seconds from 0 to 1800.'
                      : hangOrderBad
                        ? 'Hang-up should come after the check-in.'
                        : 'Said just before the agent hangs up.'}
                  </span>
                </div>
              </div>
            </div>
          </AdvSection>

          {/* ── Safety and privacy ── */}
          <AdvSection id="safety" title="Safety and privacy" description="Content guardrails and recording.">
            <SettingRow
              label="Disallowed topics"
              description="The agent declines these, and any reply that mentions one is blocked before it's spoken."
            >
              <TagInput
                label="Disallowed topics"
                value={draft.disallowedTopics.split('\n').map((t) => t.trim()).filter(Boolean)}
                onChange={(tags) => setField('disallowedTopics', tags.join('\n'))}
              />
            </SettingRow>
            <ToggleRow
              label="Record calls"
              description="Saves audio for playback on each call's page. Phone callers are told first. Transcripts and analysis are kept either way."
              checked={draft.recordingEnabled}
              onChange={(v) => setField('recordingEnabled', v)}
            />
            {/* The API ignores this setting unless the server allows it, so don't offer it. */}
            {MATURE_CONTENT_ENABLED && (
              <MatureRow checked={draft.matureContent} onChange={(v) => setField('matureContent', v)} />
            )}
          </AdvSection>

          {/* ── Post-call analysis ── */}
          <AdvSection
            id="analysis"
            title="Post-call analysis"
            description="Extra fields pulled from every call, shown next to the summary and sentiment."
            action={
              <Button
                variant="secondary"
                size="sm"
                className="whitespace-nowrap"
                disabled={draft.analysisFields.length >= MAX_ANALYSIS_FIELDS}
                onClick={() =>
                  setField('analysisFields', [
                    ...draft.analysisFields,
                    { name: '', description: '', type: 'text', options: '' },
                  ])
                }
              >
                <Plus size={14} strokeWidth={2} aria-hidden="true" />
                Add field
              </Button>
            }
          >
            <AnalysisFields rows={draft.analysisFields} onChange={(rows) => setField('analysisFields', rows)} />
          </AdvSection>

          {/* ── Webhook ── */}
          <AdvSection
            id="webhook"
            title="Webhook"
            description="We POST call events to this URL. Failed deliveries are retried twice."
          >
            <SettingRow
              label="Endpoint URL"
              description="HTTPS only. Leave empty to turn webhooks off."
              htmlFor="adv-hook"
            >
              <div className="flex flex-col gap-1.5">
                <input
                  id="adv-hook"
                  type="url"
                  className="input font-mono"
                  value={draft.webhookUrl}
                  placeholder="https://example.com/webhooks/yumi"
                  aria-invalid={hookInvalid || undefined}
                  onChange={(e) => setField('webhookUrl', e.target.value)}
                />
                {hookInvalid && <span className="cf-error">Must start with https://</span>}
              </div>
            </SettingRow>
            <SettingRow
              label="Events"
              description="call.analyzed includes summary, sentiment, your fields and the transcript."
            >
              <div className="flex flex-wrap gap-1.5">
                {WEBHOOK_EVENTS.map((e) => (
                  <span key={e} className="adv-chip">
                    {e}
                  </span>
                ))}
              </div>
            </SettingRow>
            {(agent.webhookSecret || draft.webhookUrl.trim()) && (
              <SettingRow
                label="Signing secret"
                description={
                  !agent.webhookSecret
                    ? 'Issued when you save.'
                    : draft.rotateWebhookSecret
                      ? 'A new secret is issued when you save. The current one stops working then.'
                      : 'Verify the X-Yumi-Signature header with this secret.'
                }
              >
                {agent.webhookSecret ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <WebhookSecret value={agent.webhookSecret} />
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={draft.rotateWebhookSecret}
                      onClick={() => setField('rotateWebhookSecret', true)}
                    >
                      Rotate
                    </Button>
                  </div>
                ) : (
                  <span className="cf-hint">No secret yet.</span>
                )}
              </SettingRow>
            )}
            <Disclosure title="Verifying a webhook" description="Payload shape and signature check">
              <pre className="adv-code">
{`POST <your URL>
X-Yumi-Event: call.ended
X-Yumi-Signature: t=1700000000,v1=<hex HMAC-SHA256>

{ "id": "…", "type": "call.ended", "createdAt": 1700000000000,
  "data": { "callId": "…", "agentId": "${agent.agentId}", "status": "completed", … } }

// Node: recompute over the RAW body and compare in constant time.
const [t, v1] = header.split(',').map((p) => p.split('=')[1]);
const mac = crypto.createHmac('sha256', SECRET)
  .update(\`\${t}.\${rawBody}\`).digest('hex');
const ok = crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(v1))
  && Math.abs(Date.now() / 1000 - Number(t)) < 300;`}
              </pre>
            </Disclosure>
          </AdvSection>

          {/* ── Developer ── */}
          <AdvSection id="developer" title="Developer" description="For calling the API directly.">
            <dl className="adv-kv">
              <div>
                <dt>Agent ID</dt>
                <dd className="flex items-center gap-2">
                  <span className="font-mono">{agent.agentId}</span>
                  <CopyButton text={agent.agentId} label="Copy agent ID" />
                </dd>
              </div>
              <div>
                <dt>Created</dt>
                <dd className="font-mono text-[12px]">{new Date(agent.createdAt).toLocaleString()}</dd>
              </div>
              <div>
                <dt>Last updated</dt>
                <dd className="font-mono text-[12px]">{new Date(agent.updatedAt).toLocaleString()}</dd>
              </div>
            </dl>
            <SessionRequest agentId={agent.agentId} />
            <Disclosure
              title="Resolved tool assignments"
              description={`${enabledTools.length} enabled. The exact payload sent on save.`}
            >
              {enabledTools.length === 0 ? (
                <p className="cf-hint m-0 pb-3">No tools enabled. The agent relies entirely on its prompt.</p>
              ) : (
                <pre className="adv-code max-h-[320px]">
                  {JSON.stringify(
                    enabledTools.map(([toolName, d]) => ({ toolName, enabled: true, config: d.config ?? {} })),
                    null,
                    2,
                  )}
                </pre>
              )}
            </Disclosure>
          </AdvSection>
        </div>
      </div>
    </>
  );
}

/**
 * Which section is in view, for the sticky nav. Scrolls with the shell's
 * <main> (the page's scroll container), offset by the sticky agent header.
 */
function useSectionSpy() {
  const rootRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<SectionId>(SECTIONS[0][0]);

  const headerOffset = () => {
    const head = document.querySelector<HTMLElement>('.agent-head');
    return (head?.offsetHeight ?? 110) + 24;
  };

  useEffect(() => {
    const scroller = rootRef.current?.closest('main');
    if (!scroller) return;
    const onScroll = () => {
      const line = scroller.getBoundingClientRect().top + headerOffset() + 16;
      let current: SectionId = SECTIONS[0][0];
      for (const [id] of SECTIONS) {
        const el = document.getElementById(`adv-${id}`);
        if (el && el.getBoundingClientRect().top <= line) current = id;
      }
      // At the very bottom the last sections can't reach the line.
      if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4) {
        current = SECTIONS[SECTIONS.length - 1][0];
      }
      setActive(current);
    };
    onScroll();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, []);

  const goTo = (id: SectionId) => {
    const scroller = rootRef.current?.closest('main');
    const el = document.getElementById(`adv-${id}`);
    if (!scroller || !el) return;
    // The sticky header sits in the flow: when this scroll condenses it, the
    // header gets shorter AND the content moves up by the same amount, so
    // subtracting its current (full) height lands the heading just below the
    // condensed header.
    const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    scroller.scrollTo({ top: Math.max(0, top - headerOffset()), behavior: reduce ? 'auto' : 'smooth' });
    setActive(id);
  };

  return { active, goTo, rootRef };
}

function AdvSection({
  id,
  title,
  description,
  action,
  children,
}: {
  id: SectionId;
  title: string;
  description: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section id={`adv-${id}`} className="adv-section" aria-labelledby={`adv-${id}-title`}>
      <div className="flex items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 id={`adv-${id}-title`} className="adv-section__title">
            {title}
          </h2>
          <p className="adv-section__desc">{description}</p>
        </div>
        {action}
      </div>
      <div className="adv-section__body">{children}</div>
    </section>
  );
}

/** Label + description on the left, control on the right; stacks when narrow. */
function SettingRow({
  label,
  description,
  htmlFor,
  children,
}: {
  label: string;
  description?: string;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="adv-row">
      <div className="flex flex-col gap-0.5">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="adv-row__label">
            {label}
          </label>
        ) : (
          <span className="adv-row__label">{label}</span>
        )}
        {description && <span className="cf-hint">{description}</span>}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="adv-row adv-row--toggle">
      <div className="flex flex-col gap-1">
        <span className="adv-row__label">{label}</span>
        <span className="cf-hint">{description}</span>
      </div>
      <Switch checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

/** The 18+ switch; its rules open by themselves when it's turned on. */
function MatureRow({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  const [rulesOpen, setRulesOpen] = useState(false);
  return (
    <div className="adv-row adv-row--toggle">
      <div className="flex flex-col gap-1">
        <span className="adv-row__label flex items-center gap-2">
          Mature content <span className="adv-badge">18+</span>
        </span>
        <span className="cf-hint">Allows flirting, romance and sensual conversation with verified adult callers.</span>
        <button
          type="button"
          className="cf-link self-start"
          aria-expanded={rulesOpen}
          onClick={() => setRulesOpen((v) => !v)}
        >
          {rulesOpen ? 'Hide rules' : 'What stays blocked'}
        </button>
        {rulesOpen && (
          <ul className="adv-rules">
            <li>Anything involving minors, non-consent or real people is always blocked.</li>
            <li>If a caller says they&apos;re under 18, the call switches back to friendly-only.</li>
            <li>Check that your LLM provider&apos;s terms allow adult content. Models that don&apos;t will still decline.</li>
          </ul>
        )}
      </div>
      <Switch
        checked={checked}
        onChange={(v) => {
          onChange(v);
          if (v) setRulesOpen(true);
        }}
        label="Mature content (18+)"
      />
    </div>
  );
}

/** Check-in (ring) and hang-up (dot) on one timeline; the scale grows with the values. */
function SilenceTimeline({ remind, hang }: { remind: number; hang: number }) {
  const max = Math.max(60, remind, hang) * 1.1;
  const pct = (s: number) => `${(s / max) * 100}%`;
  return (
    <div className="flex flex-col gap-2" aria-hidden="true">
      <div className="adv-timeline">
        {remind > 0 && <span className="adv-timeline__mark" style={{ left: pct(remind) }} />}
        {hang > 0 && <span className="adv-timeline__mark" data-filled style={{ left: pct(hang) }} />}
      </div>
      <div className="flex justify-between font-mono text-[11px]" style={{ color: 'var(--faint)' }}>
        <span>caller stops</span>
        <span>{Math.round(max)}s</span>
      </div>
    </div>
  );
}

/** Enter or comma adds a tag, Backspace on an empty input removes the last. */
function TagInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string[];
  onChange: (tags: string[]) => void;
}) {
  const [draft, setDraft] = useState('');
  const commit = () => {
    const t = draft.trim();
    if (t && !value.includes(t)) onChange([...value, t]);
    setDraft('');
  };
  return (
    <div className="adv-tags" onClick={(e) => (e.currentTarget.querySelector('input') as HTMLInputElement | null)?.focus()}>
      {value.map((t, i) => (
        <span key={t} className="adv-tag">
          {t}
          <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>
            <X size={12} strokeWidth={2} aria-hidden="true" />
          </button>
        </span>
      ))}
      <input
        value={draft}
        aria-label={label}
        placeholder={value.length ? 'Add topic…' : 'Type a topic and press Enter'}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ',') && draft.trim()) {
            e.preventDefault();
            commit();
          } else if (e.key === 'Backspace' && !draft && value.length) {
            onChange(value.slice(0, -1));
          }
        }}
      />
    </div>
  );
}

function AnalysisFields({
  rows,
  onChange,
}: {
  rows: AnalysisFieldDraft[];
  onChange: (rows: AnalysisFieldDraft[]) => void;
}) {
  const update = (i: number, patch: Partial<AnalysisFieldDraft>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  if (rows.length === 0) {
    return (
      <div className="adv-empty">
        No custom fields yet. For example, <code className="cf-code">appointment_date</code> with the instruction
        &ldquo;Date and time the caller booked, if any&rdquo;.
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2 pt-3">
      {rows.map((row, i) => (
        <div key={i} className="flex flex-col gap-1.5">
          <div className="adv-field">
            <input
              className="input cf-input-sm font-mono"
              aria-label={`Field ${i + 1} name`}
              value={row.name}
              placeholder="appointment_date"
              maxLength={40}
              onChange={(e) => update(i, { name: e.target.value })}
            />
            <Select
              aria-label={`Field ${i + 1} type`}
              value={row.type}
              onChange={(e) => update(i, { type: e.target.value as AnalysisFieldDraft['type'] })}
            >
              {(Object.keys(FIELD_TYPE_LABELS) as AnalysisFieldDraft['type'][]).map((t) => (
                <option key={t} value={t}>
                  {FIELD_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
            <input
              className="input cf-input-sm"
              aria-label={`Field ${i + 1} instruction`}
              value={row.description}
              placeholder="Date and time the caller booked, if any"
              maxLength={200}
              onChange={(e) => update(i, { description: e.target.value })}
            />
            <button
              type="button"
              className="cf-x"
              aria-label={`Remove field ${row.name || i + 1}`}
              onClick={() => onChange(rows.filter((_, j) => j !== i))}
            >
              <X size={15} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
          {row.type === 'choice' && (
            <input
              className="input cf-input-sm adv-field__options"
              aria-label={`Field ${i + 1} options`}
              value={row.options}
              placeholder="Options, comma-separated, e.g. Basic, Pro, Enterprise"
              onChange={(e) => update(i, { options: e.target.value })}
            />
          )}
        </div>
      ))}
      {rows.length >= MAX_ANALYSIS_FIELDS && <span className="cf-hint">Up to {MAX_ANALYSIS_FIELDS} fields.</span>}
    </div>
  );
}

/** A row that reveals detail beneath it. */
function Disclosure({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="adv-disclosure">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="flex flex-col gap-0.5 text-left">
          <span className="adv-row__label">{title}</span>
          <span className="cf-hint">{description}</span>
        </span>
        <span className="cf-hint">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open && children}
    </div>
  );
}

function SessionRequest({ agentId }: { agentId: string }) {
  const code = `POST /session/start\n${JSON.stringify({ agentConfig: { agentId } }, null, 2)}`;
  return (
    <div className="adv-codecard">
      <div className="adv-codecard__head">
        <span>Start a session · equivalent request</span>
        <CopyButton text={code} label="Copy request" />
      </div>
      <pre className="adv-code adv-code--flush">{code}</pre>
    </div>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* Clipboard blocked: the text stays selectable. */
    }
  };
  return (
    <button type="button" className="cf-mapbtn" aria-label={copied ? 'Copied' : label} onClick={() => void copy()}>
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

/** The signing secret, masked until revealed; copy works either way. */
function WebhookSecret({ value }: { value: string }) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const masked = `${value.slice(0, 6)}${'•'.repeat(12)}${value.slice(-4)}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setShown(true); // Clipboard blocked: show it so it can be copied by hand.
    }
  };

  return (
    <span className="flex min-w-0 items-center gap-1">
      <code className="truncate font-mono text-[12px]" style={{ color: 'var(--tx)' }}>
        {shown ? value : masked}
      </code>
      <Button variant="ghost" size="sm" onClick={() => setShown((s) => !s)} aria-pressed={shown}>
        {shown ? 'Hide' : 'Show'}
      </Button>
      <Button variant="ghost" size="sm" onClick={() => void copy()} aria-label="Copy signing secret">
        {copied ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : <Copy size={14} strokeWidth={2} aria-hidden="true" />}
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </span>
  );
}
