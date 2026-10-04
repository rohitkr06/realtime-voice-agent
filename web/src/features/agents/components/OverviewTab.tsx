'use client';

import { useEffect, useState } from 'react';
import { Check, Lightbulb, X } from 'lucide-react';
import { Textarea } from '@/components/ui/Field';
import type { Agent } from '@/lib/api/agents';
import type { AgentDraft } from '../useAgentConfig';
import {
  languageLabel,
  providerLabel,
  sttModelsFor,
  useVoiceCatalog,
  voiceLabel,
} from '../voice-catalog';
import {
  fetchSuggestions,
  synthesizeGreeting,
  markGreetingSuggestionsApplied,
} from '@/lib/api/suggestions';

type GoToTab = (tab: 'prompt' | 'voice' | 'tools' | 'advanced') => void;

/**
 * What this agent is and whether it's ready (design_handoff_yumi_agent_settings,
 * screen 0): a setup banner while no number is assigned, identity fields,
 * the three pipeline stages, and what the agent knows and can do. Every
 * summary links to the tab that owns it.
 */
export function OverviewTab({
  agent,
  draft,
  setField,
  toolNames,
  onGoToTab,
}: {
  agent: Agent;
  draft: AgentDraft;
  setField: <K extends keyof AgentDraft>(key: K, value: AgentDraft[K]) => void;
  /** Display names of the enabled tools, built-in and custom. */
  toolNames: string[];
  onGoToTab: GoToTab;
}) {
  const hasNumber = draft.phoneNumber.trim().length > 0;

  /** Advanced opens on its Phone number section; put the cursor in the field. */
  const assignNumber = () => {
    onGoToTab('advanced');
    setTimeout(() => document.getElementById('adv-phone-input')?.focus(), 400);
  };

  return (
    <div className="flex flex-col gap-12">
      {!hasNumber && (
        <div className="ov-banner" role="status">
          <div className="flex items-start gap-2.5">
            <span className="ov-banner__dot" aria-hidden="true" />
            <div className="flex flex-col gap-0.5">
              <span className="text-[13px] font-medium" style={{ color: 'var(--tx)' }}>
                No phone number assigned
              </span>
              <span className="text-[12px]" style={{ color: 'var(--tx2)' }}>
                Inbound calls can&apos;t reach this agent yet. You can still test it with Start voice.
              </span>
            </div>
          </div>
          <button type="button" className="cf-primary" onClick={assignNumber}>
            Assign number
          </button>
        </div>
      )}

      <section className="adv-section" aria-labelledby="ov-identity">
        <div className="flex flex-col gap-1">
          <h2 id="ov-identity" className="adv-section__title">
            Identity
          </h2>
          <p className="adv-section__desc">How this agent is labeled and how it opens every call.</p>
        </div>
        <div className="adv-section__body">
          <div className="adv-row">
            <div className="flex flex-col gap-0.5">
              <label htmlFor="ov-name" className="adv-row__label">
                Display name
              </label>
              <span className="cf-hint">Shown in the agent picker and call history.</span>
            </div>
            <div className="flex flex-col gap-1.5">
              <input
                id="ov-name"
                className="input"
                value={draft.name}
                placeholder="e.g. Front desk"
                aria-invalid={!draft.name.trim() || undefined}
                onChange={(e) => setField('name', e.target.value)}
              />
              {!draft.name.trim() && <span className="cf-error">The agent needs a name.</span>}
            </div>
          </div>
          <div className="adv-row">
            <div className="flex flex-col gap-0.5">
              <label htmlFor="ov-greeting" className="adv-row__label">
                Greeting
              </label>
              <span className="cf-hint">First words spoken when a call connects. The full prompt lives under Prompt.</span>
            </div>
            <div className="flex flex-col gap-2">
              <Textarea
                id="ov-greeting"
                rows={2}
                className="cf-grow"
                value={draft.greeting}
                placeholder="Hi, thanks for calling. How can I help?"
                onChange={(e) => setField('greeting', e.target.value)}
              />
              <GreetingSuggestion agentId={agent.agentId} greeting={draft.greeting} onApply={(g) => setField('greeting', g)} />
            </div>
          </div>
        </div>
      </section>

      <Pipeline draft={draft} onOpen={() => onGoToTab('voice')} />

      <Behavior draft={draft} toolNames={toolNames} hasNumber={hasNumber} onGoToTab={onGoToTab} onAssign={assignNumber} />
    </div>
  );
}

/**
 * One strip of three cells (STT → LLM → TTS). A stage set on this agent is
 * "Custom"; one left blank falls back to the server default.
 */
function Pipeline({ draft, onOpen }: { draft: AgentDraft; onOpen: () => void }) {
  const catalog = useVoiceCatalog();
  const language = draft.language || catalog?.defaults.language;

  const sttId = draft.sttProvider || catalog?.defaults.stt;
  const stt = catalog?.stt.find((p) => p.id === sttId);
  const sttModels = sttModelsFor(stt?.models ?? [], language);
  const sttModel = sttModels.find((m) => m.id === draft.sttModel) ?? sttModels[0];

  const llmId = draft.llmProvider || catalog?.defaults.llm;
  const llm = catalog?.llm.find((p) => p.id === llmId);
  const llmModel = llm?.models?.find((m) => m.id === draft.llmModel) ?? llm?.models?.[0];

  const ttsId = draft.voice.provider || catalog?.defaults.tts;

  const stages = [
    {
      n: '01',
      stage: 'Speech to text',
      provider: providerLabel(catalog?.stt, sttId),
      custom: !!draft.sttProvider,
      detail: sttModel?.label ?? (draft.sttProvider ? 'Set for this agent' : 'Server default model'),
    },
    {
      n: '02',
      stage: 'Language model',
      provider: providerLabel(catalog?.llm, llmId),
      custom: !!draft.llmProvider,
      detail: llmModel?.label ?? (draft.llmProvider ? 'Set for this agent' : 'Server default model'),
    },
    {
      n: '03',
      stage: 'Text to speech',
      provider: providerLabel(catalog?.tts, ttsId),
      custom: !!draft.voice.provider,
      detail:
        [voiceLabel(catalog, draft.voice), languageLabel(catalog, draft.language)]
          .filter(Boolean)
          .join(' · ') || 'Server default voice',
    },
  ];

  return (
    <section className="adv-section" aria-labelledby="ov-pipeline">
      <div className="flex flex-col gap-1">
        <h2 id="ov-pipeline" className="adv-section__title">
          Pipeline
        </h2>
        <p className="adv-section__desc">
          Custom pipeline. Each stage can be swapped; stages left blank use the server default.
        </p>
      </div>
      <div className="ov-pipeline">
        {stages.map((s) => (
          <button key={s.n} type="button" className="ov-stage" onClick={onOpen}>
            <span className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-[12px]" style={{ color: 'var(--mut)' }}>
                <span className="cf-step__num">{s.n}</span>
                {s.stage}
              </span>
              <span className="ov-badge" data-custom={s.custom || undefined}>
                {s.custom ? 'Custom' : 'Default'}
              </span>
            </span>
            <span className="flex flex-col gap-0.5">
              <span className="text-[16px] font-semibold" style={{ color: 'var(--tx)' }}>
                {s.provider || '—'}
              </span>
              <span className="truncate text-[12px]" style={{ color: 'var(--mut)' }} title={s.detail}>
                {s.detail}
              </span>
            </span>
            <span className="ov-arrow">Voice →</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** Prompt, tools and phone number, each a row that opens its tab. */
function Behavior({
  draft,
  toolNames,
  hasNumber,
  onGoToTab,
  onAssign,
}: {
  draft: AgentDraft;
  toolNames: string[];
  hasNumber: boolean;
  onGoToTab: GoToTab;
  onAssign: () => void;
}) {
  const prompt = draft.systemPrompt.trim();
  return (
    <section className="adv-section" aria-labelledby="ov-behavior">
      <div className="flex flex-col gap-1">
        <h2 id="ov-behavior" className="adv-section__title">
          Behavior
        </h2>
        <p className="adv-section__desc">What the agent knows and can do on a call.</p>
      </div>
      <div className="adv-section__body">
        <button type="button" className="ov-row ov-row--top" onClick={() => onGoToTab('prompt')}>
          <span className="adv-row__label">Prompt</span>
          {prompt ? (
            <span className="flex min-w-0 flex-col gap-1">
              <span className="ov-excerpt">{prompt}</span>
              <span className="text-[12px]" style={{ color: 'var(--faint)' }}>
                {prompt.length.toLocaleString()} {prompt.length === 1 ? 'character' : 'characters'}
              </span>
            </span>
          ) : (
            <span className="text-[13px]" style={{ color: 'var(--acc-tx)' }}>
              No prompt yet. The agent has no instructions.
            </span>
          )}
          <span className="ov-arrow">{prompt ? 'Edit' : 'Write'} →</span>
        </button>

        <button type="button" className="ov-row" onClick={() => onGoToTab('tools')}>
          <span className="adv-row__label">Tools</span>
          {toolNames.length ? (
            <span className="flex flex-wrap gap-1.5">
              {toolNames.map((t) => (
                <span key={t} className="ov-chip">
                  {t}
                </span>
              ))}
            </span>
          ) : (
            <span className="text-[13px]" style={{ color: 'var(--mut)' }}>
              None enabled. The agent can only talk.
            </span>
          )}
          <span className="ov-arrow">Manage →</span>
        </button>

        <button type="button" className="ov-row" onClick={hasNumber ? () => onGoToTab('advanced') : onAssign}>
          <span className="adv-row__label">Phone number</span>
          {hasNumber ? (
            <span className="font-mono text-[13px]" style={{ color: 'var(--tx)' }}>
              {draft.phoneNumber}
            </span>
          ) : (
            <span className="text-[13px]" style={{ color: 'var(--acc-tx)' }}>
              Not assigned
            </span>
          )}
          <span className="ov-arrow">{hasNumber ? 'Change' : 'Assign'} →</span>
        </button>
      </div>
    </section>
  );
}

/**
 * Greeting rewrite suggested from call history (when the suggestions service
 * has pending greeting suggestions). Applying only edits the draft.
 */
function GreetingSuggestion({
  agentId,
  greeting,
  onApply,
}: {
  agentId: string;
  greeting: string;
  onApply: (greeting: string) => void;
}) {
  const [synthesized, setSynthesized] = useState<{ greeting: string; sourceCount: number } | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const pending = await fetchSuggestions(agentId, 'pending').catch(() => []);
      const greetingPending = pending.filter((s) => s.targetType === 'greeting');
      if (cancelled || greetingPending.length === 0) return;
      setLoading(true);
      try {
        const result = await synthesizeGreeting(agentId, greeting ?? '');
        if (!cancelled) setSynthesized({ greeting: result.synthesizedGreeting, sourceCount: result.sourceCount });
      } catch {
        if (!cancelled && greetingPending[0]) {
          setSynthesized({ greeting: greetingPending[0].suggestedText, sourceCount: greetingPending.length });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
    // Once per agent: the suggestion is about the saved greeting, not each keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId]);

  if (!synthesized && !loading) return null;

  const close = async (apply: boolean) => {
    if (apply && synthesized) onApply(synthesized.greeting);
    setSynthesized(null);
    await markGreetingSuggestionsApplied(agentId).catch(() => {});
  };

  return (
    <div className="ov-suggest">
      <div className="flex items-start gap-2">
        <Lightbulb size={13} strokeWidth={1.9} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--acc-tx)' }} aria-hidden="true" />
        <p className="m-0 min-w-0 flex-1 text-[12px] leading-[1.5]" style={{ color: 'var(--mut)' }}>
          Suggested from your call history.
        </p>
        <button type="button" className="cf-x" style={{ width: 22, height: 22 }} aria-label="Dismiss suggestion" onClick={() => void close(false)}>
          <X size={12} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
      {loading ? (
        <div className="h-10 animate-pulse rounded-[8px]" style={{ background: 'var(--chip)' }} />
      ) : (
        <>
          <p className="ov-suggest__text">{synthesized?.greeting}</p>
          <div className="flex flex-wrap items-center gap-2.5">
            <button type="button" className="cf-secondary" onClick={() => void close(true)}>
              <Check size={12} strokeWidth={2.2} aria-hidden="true" />
              Apply to greeting
            </button>
            <span className="text-[11px]" style={{ color: 'var(--faint)' }}>
              From {synthesized?.sourceCount} {synthesized?.sourceCount === 1 ? 'suggestion' : 'suggestions'} · not saved until you save
            </span>
          </div>
        </>
      )}
    </div>
  );
}
