'use client';

import { Fragment, useRef } from 'react';
import {
  AudioLines,
  BookOpen,
  Braces,
  LayoutGrid,
  MessageSquare,
  SlidersHorizontal,
  Wrench,
} from 'lucide-react';
import type { AgentDraft } from '../useAgentConfig';
import type { KeysResponse } from '@/lib/api/account';
import type { VoiceCatalog } from '@/lib/api/agents';

export const AGENT_TABS = [
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'prompt', label: 'Prompt', icon: MessageSquare },
  { id: 'voice', label: 'Voice', icon: AudioLines },
  { id: 'tools', label: 'Tools', icon: Wrench },
  { id: 'knowledge', label: 'Knowledge', icon: BookOpen },
  { id: 'variables', label: 'Variables', icon: Braces },
  { id: 'advanced', label: 'Advanced', icon: SlidersHorizontal },
] as const;

export type AgentTabId = (typeof AGENT_TABS)[number]['id'];

export function isAgentTab(v: unknown): v is AgentTabId {
  return AGENT_TABS.some((t) => t.id === v);
}

/**
 * The tab(s) where each draft field is edited, for the per-tab "unsaved" dot.
 * A Record over every key, so a new draft field fails to compile until it is
 * given a home. The greeting is editable on both Overview and Prompt.
 */
const FIELD_TABS: Record<keyof AgentDraft, AgentTabId[]> = {
  name: ['overview'],
  engine: ['overview'],
  greeting: ['overview', 'prompt'],
  systemPrompt: ['prompt'],
  replyLength: ['prompt'],
  sttProvider: ['voice'],
  llmProvider: ['voice'],
  voice: ['voice'],
  language: ['voice'],
  sttModel: ['voice'],
  llmModel: ['voice'],
  llmTemperature: ['voice'],
  sttKeywords: ['voice'],
  variableDefaults: ['variables'],
  phoneNumber: ['advanced'],
  disallowedTopics: ['advanced'],
  interruptionSensitivity: ['advanced'],
  matureContent: ['advanced'],
  maxCallMinutes: ['advanced'],
  idleReminderSeconds: ['advanced'],
  idleHangupSeconds: ['advanced'],
  idleReminderText: ['advanced'],
  idleHangupText: ['advanced'],
  analysisFields: ['advanced'],
  responsiveness: ['advanced'],
  recordingEnabled: ['advanced'],
  knowledgeBaseIds: ['knowledge'],
  webhookUrl: ['advanced'],
  rotateWebhookSecret: ['advanced'],
};

export function editedTabs(dirtyFields: (keyof AgentDraft)[], toolsDirty: boolean): Set<AgentTabId> {
  const tabs = new Set<AgentTabId>(dirtyFields.flatMap((f) => FIELD_TABS[f]));
  if (toolsDirty) tabs.add('tools');
  return tabs;
}

/**
 * Tabs that need attention before the agent will work. Same rules the Voice
 * tab uses to print "Needs API key":
 * - Overview: the name is empty.
 * - Voice: a stage runs on a provider that needs the account's own key and
 *   there is none, or the LLM model is a premium one (ownKeyOnly) that is
 *   never run on platform keys and there's no own key for it.
 * `keys` is null until loaded (or in memory mode, which has no keys): then the
 * key checks are skipped rather than flagging everything.
 */
export function attentionTabs(
  draft: AgentDraft,
  catalog: VoiceCatalog | null,
  keys: KeysResponse | null,
): Set<AgentTabId> {
  const tabs = new Set<AgentTabId>();
  if (!draft.name.trim()) tabs.add('overview');
  if (catalog && keys) {
    const hasKey = (p: { id: string; keyProvider?: string }) =>
      Boolean(keys[p.keyProvider ?? p.id]?.configured);
    const llm = catalog.llm.find((p) => p.id === (draft.llmProvider || catalog.defaults.llm));
    const stages = [
      catalog.stt.find((p) => p.id === (draft.sttProvider || catalog.defaults.stt)),
      llm,
      catalog.tts.find((p) => p.id === (draft.voice.provider || catalog.defaults.tts)),
    ];
    const llmModel = llm?.models?.find((m) => m.id === draft.llmModel) ?? llm?.models?.[0];
    if (
      stages.some((p) => p?.requiresKey && !hasKey(p)) ||
      (llm && llmModel?.ownKeyOnly && !hasKey(llm))
    ) {
      tabs.add('voice');
    }
  }
  return tabs;
}

/**
 * Segmented tab bar (design_handoff_agent_tabs, option 1b, with the later
 * refinements: sized up, hugging its tabs, Advanced after a divider). Only the active
 * tab shows its icon; counts appear only when non-zero; a dot marks a tab
 * with unsaved edits (amber) or one that needs attention (red, which wins).
 * Roving tabindex with Left/Right/Home/End per the WAI-ARIA tabs pattern.
 */
export function AgentTabBar({
  value,
  onChange,
  counts,
  edited,
  attention,
}: {
  value: AgentTabId;
  onChange: (next: AgentTabId) => void;
  counts: Partial<Record<AgentTabId, number>>;
  edited: Set<AgentTabId>;
  attention: Set<AgentTabId>;
}) {
  const listRef = useRef<HTMLDivElement>(null);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const i = AGENT_TABS.findIndex((t) => t.id === value);
    const n = AGENT_TABS.length;
    const next =
      e.key === 'ArrowRight' ? AGENT_TABS[(i + 1) % n]
      : e.key === 'ArrowLeft' ? AGENT_TABS[(i - 1 + n) % n]
      : e.key === 'Home' ? AGENT_TABS[0]
      : e.key === 'End' ? AGENT_TABS[n - 1]
      : null;
    if (!next) return;
    e.preventDefault();
    onChange(next.id);
    const el = listRef.current?.querySelector<HTMLButtonElement>(`[data-tab-id="${next.id}"]`);
    el?.focus();
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  return (
    <div ref={listRef} role="tablist" aria-label="Agent configuration sections" className="seg-tabs">
      {AGENT_TABS.map(({ id, label, icon: Icon }) => {
        const active = id === value;
        const count = counts[id] ?? 0;
        const dot = attention.has(id) ? 'bad' : edited.has(id) ? 'edited' : null;
        return (
          <Fragment key={id}>
          {/* Advanced is set apart by a hairline rather than pushed to the far end. */}
          {id === 'advanced' && <span className="seg-tabs__sep" role="presentation" />}
          <button
            id={`tab-${id}`}
            data-tab-id={id}
            role="tab"
            type="button"
            aria-selected={active}
            aria-controls={`panel-${id}`}
            tabIndex={active ? 0 : -1}
            className="seg-tab"
            data-active={active || undefined}
            onClick={() => onChange(id)}
            onKeyDown={onKeyDown}
          >
            {active && <Icon size={15} strokeWidth={1.8} aria-hidden="true" style={{ color: 'var(--acc-tx)' }} />}
            {label}
            {count > 0 && <span className="seg-tab__count">{count}</span>}
            {dot && (
              <>
                <span className="seg-tab__dot" data-tone={dot} aria-hidden="true" />
                <span className="sr-only">{dot === 'bad' ? ', needs attention' : ', unsaved changes'}</span>
              </>
            )}
          </button>
          </Fragment>
        );
      })}
    </div>
  );
}
