'use client';

import { useState } from 'react';
import { Copy, Check, BarChart3, ShoppingCart, Plus, X } from 'lucide-react';
import { Section, Panel, Collapsible, DataRow } from '@/components/ui/Section';
import { Button } from '@/components/ui/Button';
import { Field, Input, Select, Textarea, SegmentedControl, Switch } from '@/components/ui/Field';
import type { Agent } from '@/lib/api/agents';
import type { AgentDraft, AnalysisFieldDraft, ToolDraft } from '../useAgentConfig';

const MAX_ANALYSIS_FIELDS = 10;

const FIELD_TYPE_LABELS: Record<AnalysisFieldDraft['type'], string> = {
  text: 'Text',
  boolean: 'Yes / No',
  number: 'Number',
  choice: 'Choice',
};

/**
 * One row per custom post-call field. The description is what the analysis
 * model reads, so the hint asks for an instruction, not a label.
 */
function AnalysisFieldsEditor({
  rows,
  onChange,
}: {
  rows: AnalysisFieldDraft[];
  onChange: (rows: AnalysisFieldDraft[]) => void;
}) {
  const update = (i: number, patch: Partial<AnalysisFieldDraft>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <div className="flex flex-col gap-3">
      {rows.length === 0 && (
        <p className="m-0 text-caption" style={{ color: 'var(--fg-muted)' }}>
          No custom fields. Add one, e.g. <span className="font-mono">appointment_date</span> —
          &ldquo;Date and time the caller booked, if any&rdquo;.
        </p>
      )}
      {rows.map((row, i) => (
        <div
          key={i}
          className="flex flex-col gap-2 pb-3"
          style={{ borderBottom: '1px solid var(--line-hairline)' }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label={`Field ${i + 1} name`}
              value={row.name}
              onChange={(e) => update(i, { name: e.target.value })}
              placeholder="field_name"
              className="font-mono"
              style={{ flex: '1 1 160px' }}
              maxLength={40}
            />
            <Select
              aria-label={`Field ${i + 1} type`}
              value={row.type}
              onChange={(e) => update(i, { type: e.target.value as AnalysisFieldDraft['type'] })}
              style={{ width: 'auto', minWidth: 130 }}
            >
              {(Object.keys(FIELD_TYPE_LABELS) as AnalysisFieldDraft['type'][]).map((t) => (
                <option key={t} value={t}>
                  {FIELD_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
            <button
              type="button"
              className="icon-btn"
              aria-label={`Remove field ${row.name || i + 1}`}
              onClick={() => onChange(rows.filter((_, j) => j !== i))}
            >
              <X size={16} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
          <Input
            aria-label={`Field ${i + 1} instruction`}
            value={row.description}
            onChange={(e) => update(i, { description: e.target.value })}
            placeholder="What to extract, e.g. “Did the caller agree to a follow-up call?”"
            maxLength={200}
          />
          {row.type === 'choice' && (
            <Input
              aria-label={`Field ${i + 1} options`}
              value={row.options}
              onChange={(e) => update(i, { options: e.target.value })}
              placeholder="Options, comma-separated, e.g. Basic, Pro, Enterprise"
            />
          )}
        </div>
      ))}
      <div>
        <Button
          variant="secondary"
          size="sm"
          disabled={rows.length >= MAX_ANALYSIS_FIELDS}
          onClick={() =>
            onChange([...rows, { name: '', description: '', type: 'text', options: '' }])
          }
        >
          <Plus size={14} strokeWidth={2} aria-hidden="true" />
          Add field
        </Button>
        {rows.length >= MAX_ANALYSIS_FIELDS && (
          <span className="ml-2 text-caption" style={{ color: 'var(--fg-muted)' }}>
            Up to {MAX_ANALYSIS_FIELDS} fields.
          </span>
        )}
      </div>
    </div>
  );
}
import { BuyNumberModal } from './BuyNumberModal';

const SENSITIVITY_OPTIONS: { value: string; label: string }[] = [
  { value: '0.2', label: 'Resilient' },
  { value: '', label: 'Default' },
  { value: '0.6', label: 'Responsive' },
  { value: '0.9', label: 'Aggressive' },
];

const RESPONSIVENESS_OPTIONS: { value: AgentDraft['responsiveness']; label: string }[] = [
  { value: 'patient', label: 'Patient' },
  { value: 'normal', label: 'Normal' },
  { value: 'snappy', label: 'Snappy' },
];

/** Mirrors the server's timing table (src/voice-agent/responsiveness.ts). */
const RESPONSIVENESS_HINTS: Record<AgentDraft['responsiveness'], string> = {
  patient:
    'Waits longer before replying and never starts early. Good for callers who pause to think, or give numbers and addresses.',
  normal: 'Replies about a quarter-second after the caller stops. The default.',
  snappy: 'Replies as soon as possible. Feels fastest, but may jump in when a caller pauses mid-sentence.',
};

/**
 * Internal identifiers, raw state inspection, and reserved capabilities. Kept
 * last and mostly collapsed — nothing here is needed on the common path.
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

  const enabledTools = Object.entries(toolDrafts)
    .filter(([, d]) => d.enabled)
    .map(([name]) => name);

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
    <div className="flex flex-col gap-8">
      <Section
        title="Telephony"
        description="Assign a Twilio number so inbound calls route directly to this agent."
      >
        <Panel>
          <div className="flex flex-col gap-3">
            <Field
              label="Phone Number"
              hint="E.164 format, e.g. +15551234567. Inbound calls to this number will start this agent."
            >
              <div className="flex gap-2">
                <Input
                  value={draft.phoneNumber}
                  onChange={(e) => setField('phoneNumber', e.target.value)}
                  placeholder="+15551234567"
                  className="flex-1 font-mono"
                />
                <Button
                  variant="secondary"
                  className="flex-shrink-0"
                  onClick={() => setShowBuyModal(true)}
                >
                  <ShoppingCart size={16} strokeWidth={2} aria-hidden="true" />
                  Buy a number
                </Button>
              </div>
            </Field>
          </div>
        </Panel>
      </Section>

      <Section
        title="Behavior policy"
        description="Content guardrails, turn-taking and interruption behavior for this agent."
      >
        <Panel>
          <div className="flex flex-col gap-4">
            <Field
              label="Responsiveness"
              hint={RESPONSIVENESS_HINTS[draft.responsiveness]}
            >
              <SegmentedControl
                label="Responsiveness"
                value={draft.responsiveness}
                options={RESPONSIVENESS_OPTIONS}
                onChange={(v) => setField('responsiveness', v)}
              />
            </Field>

            <Field
              label="Interruption sensitivity"
              hint="How readily the agent yields when the caller starts talking. Resilient waits for a clear interruption; Aggressive stops almost immediately."
            >
              <SegmentedControl
                label="Interruption sensitivity"
                value={draft.interruptionSensitivity}
                options={SENSITIVITY_OPTIONS}
                onChange={(v) => setField('interruptionSensitivity', v)}
              />
            </Field>

            <Field
              label="Max call length (minutes)"
              hint="Calls end automatically after this long. Leave empty for the platform limit. Free calls on platform keys stay capped at their own shorter limit."
            >
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={240}
                step={1}
                value={draft.maxCallMinutes}
                onChange={(e) => setField('maxCallMinutes', e.target.value)}
                placeholder="Platform limit"
                className="max-w-[180px]"
              />
            </Field>

            <Field
              label="Disallowed topics"
              hint="One per line. The agent will decline to discuss these and any response that mentions one is blocked before it's spoken."
            >
              <Textarea
                value={draft.disallowedTopics}
                onChange={(e) => setField('disallowedTopics', e.target.value)}
                rows={4}
                placeholder="competitor pricing&#10;medical advice&#10;legal advice"
              />
            </Field>

            <div
              className="flex items-start justify-between gap-4 pt-4"
              style={{ borderTop: '1px solid var(--line-hairline)' }}
            >
              <div className="flex min-w-0 flex-col gap-1">
                <span className="text-nav font-medium" style={{ color: 'var(--fg-ink)' }}>
                  Mature content (18+)
                </span>
                <p className="text-caption leading-body" style={{ color: 'var(--fg-muted)' }}>
                  Allows flirting, romance and sensual conversation with adult callers. Anything
                  involving minors, non-consent or real people is always blocked, and the call
                  switches back to friendly-only if the caller says they are under 18. Only enable
                  this if your callers are verified adults, and check that your LLM
                  provider&apos;s terms allow adult content — models that don&apos;t will still decline.
                </p>
              </div>
              <Switch
                checked={draft.matureContent}
                onChange={(v) => setField('matureContent', v)}
                label="Mature content (18+)"
              />
            </div>

            <div
              className="flex items-start justify-between gap-4 pt-4"
              style={{ borderTop: '1px solid var(--line-hairline)' }}
            >
              <div className="flex min-w-0 flex-col gap-1">
                <span className="text-nav font-medium" style={{ color: 'var(--fg-ink)' }}>
                  Record calls
                </span>
                <p className="text-caption leading-body" style={{ color: 'var(--fg-muted)' }}>
                  Saves each call&apos;s audio for playback on its call page. Turn off when callers
                  share sensitive details or your consent rules don&apos;t allow recording. The
                  transcript and analysis are still kept.
                </p>
              </div>
              <Switch
                checked={draft.recordingEnabled}
                onChange={(v) => setField('recordingEnabled', v)}
                label="Record calls"
              />
            </div>
          </div>
        </Panel>
      </Section>

      <Section
        title="Silence handling"
        description="What the agent does when the caller goes quiet. Leave a field empty for the default; enter 0 to turn that step off."
      >
        <Panel>
          <div className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Remind after (seconds)"
                hint="Quiet time before the agent checks in, once. Default 15."
              >
                <Input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={300}
                  step={1}
                  value={draft.idleReminderSeconds}
                  onChange={(e) => setField('idleReminderSeconds', e.target.value)}
                  placeholder="15"
                />
              </Field>
              <Field
                label="Hang up after (seconds)"
                hint="Time since the caller last spoke before the call ends. Default 60."
              >
                <Input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={1800}
                  step={1}
                  value={draft.idleHangupSeconds}
                  onChange={(e) => setField('idleHangupSeconds', e.target.value)}
                  placeholder="60"
                />
              </Field>
            </div>
            <Field
              label="Reminder line"
              hint="Write it in the agent's language. Empty uses a built-in line (English or Hindi)."
            >
              <Input
                value={draft.idleReminderText}
                onChange={(e) => setField('idleReminderText', e.target.value)}
                placeholder="Are you still there?"
                maxLength={200}
              />
            </Field>
            <Field label="Goodbye line" hint="Said just before an idle hang-up.">
              <Input
                value={draft.idleHangupText}
                onChange={(e) => setField('idleHangupText', e.target.value)}
                placeholder="It seems you've stepped away, so I'll end the call now. Goodbye!"
                maxLength={300}
              />
            </Field>
          </div>
        </Panel>
      </Section>

      <Section
        title="Post-call analysis"
        description="Fields extracted from every call, alongside the summary and sentiment. They appear on each call's page."
      >
        <Panel>
          <AnalysisFieldsEditor
            rows={draft.analysisFields}
            onChange={(rows) => setField('analysisFields', rows)}
          />
        </Panel>
      </Section>

      <Section
        title="Webhook"
        description="We POST call.started, call.ended and call.analyzed (summary, sentiment, your fields and the transcript) to this URL."
      >
        <Panel>
          <div className="flex flex-col gap-4">
            <Field
              label="Endpoint URL"
              hint="HTTPS only. Leave empty to turn webhooks off. Failed deliveries are retried twice."
            >
              <Input
                type="url"
                value={draft.webhookUrl}
                onChange={(e) => setField('webhookUrl', e.target.value)}
                placeholder="https://example.com/webhooks/yumi"
                className="font-mono"
              />
            </Field>
            {agent.webhookSecret ? (
              <Field
                label="Signing secret"
                hint={
                  draft.rotateWebhookSecret
                    ? 'A new secret will be issued when you save. The current one stops working then.'
                    : 'Verify the X-Yumi-Signature header with this secret (see below).'
                }
              >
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
              </Field>
            ) : (
              draft.webhookUrl.trim() && (
                <p className="m-0 text-caption" style={{ color: 'var(--fg-muted)' }}>
                  A signing secret is issued when you save.
                </p>
              )
            )}
            <Collapsible title="Verifying a webhook" description="Payload shape and signature check">
              <pre className="code-block">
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
            </Collapsible>
          </div>
        </Panel>
      </Section>

      <Section title="Identifiers" description="Use these when calling the API directly.">
        <Panel>
          <DataRow label="Agent ID" mono>
            <CopyableValue value={agent.agentId} />
          </DataRow>
          <div style={{ borderTop: '1px solid var(--line-hairline)' }}>
            <DataRow label="Created" >
              {new Date(agent.createdAt).toLocaleString()}
            </DataRow>
          </div>
          <div style={{ borderTop: '1px solid var(--line-hairline)' }}>
            <DataRow label="Last updated">
              {new Date(agent.updatedAt).toLocaleString()}
            </DataRow>
          </div>
        </Panel>
      </Section>

      <Section title="Start a session via API" description="Equivalent request for the current configuration.">
        <Panel>
          <pre className="code-block">
{`POST /session/start
{
  "agentConfig": { "agentId": "${agent.agentId}" }
}`}
          </pre>
        </Panel>
      </Section>

      <Collapsible
        title="Resolved tool assignments"
        description={`${enabledTools.length} enabled — the exact payload sent on save`}
      >
        {enabledTools.length === 0 ? (
          <p className="text-caption" style={{ color: 'var(--fg-muted)' }}>
            No tools enabled. The agent will rely entirely on its prompt.
          </p>
        ) : (
          <pre className="code-block max-h-[320px]">
            {JSON.stringify(
              enabledTools.map((name) => ({
                toolName: name,
                enabled: true,
                config: toolDrafts[name]?.config ?? {},
              })),
              null,
              2,
            )}
          </pre>
        )}
      </Collapsible>

      <Section title="Reserved" description="Planned capabilities that will live in this tab.">
        <div className="flex flex-col gap-3">
          <ReservedRow
            icon={BarChart3}
            title="Evaluations"
            body="Scored test suites that replay recorded conversations against a new prompt before you ship it."
          />
        </div>
      </Section>
    </div>
    </>
  );
}

function ReservedRow({
  icon: Icon,
  title,
  body,
}: {
  icon: React.ElementType;
  title: string;
  body: string;
}) {
  return (
    <div className="card flex items-start gap-3">
      <Icon
        size={16}
        strokeWidth={1.8}
        aria-hidden="true"
        className="mt-px flex-shrink-0"
        style={{ color: 'var(--fg-muted)' }}
      />
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-nav font-medium" style={{ color: 'var(--fg-ink)' }}>
          {title}
        </span>
        <p className="text-caption leading-body" style={{ color: 'var(--fg-muted)' }}>
          {body}
        </p>
      </div>
    </div>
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
      <code className="truncate font-mono text-caption" style={{ color: 'var(--fg-ink)' }}>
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

function CopyableValue({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard blocked (insecure context or denied permission) — leave the
      // value selectable so it can still be copied manually.
    }
  };

  return (
    <button
      type="button"
      onClick={() => void copy()}
      className="group focus-inset inline-flex max-w-full cursor-pointer items-center gap-2 rounded-xs transition-colors duration-[var(--duration-hover)] hover:text-[var(--fg-ink-hover)]"
      style={{ color: 'var(--fg-ink)' }}
      aria-label={copied ? 'Copied' : `Copy ${value}`}
    >
      <span className="truncate font-mono">{value}</span>
      {copied ? (
        <Check size={14} strokeWidth={2.2} aria-hidden="true" style={{ color: 'var(--status-success)' }} />
      ) : (
        <Copy
          size={14}
          strokeWidth={2}
          aria-hidden="true"
          className="opacity-0 transition-opacity duration-[var(--duration-hover)] group-hover:opacity-100 group-focus-visible:opacity-100"
          style={{ color: 'var(--fg-muted)' }}
        />
      )}
    </button>
  );
}
