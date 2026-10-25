'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { AlertCircle, ArrowRight, Bot, Plus, Search, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';
import { EmptyState } from '@/components/ui/Section';
import { RowMenu } from '@/components/ui/RowMenu';
import { useToast } from '@/components/ui/Toast';
import { useSlashFocus } from '@/components/ui/useSlashFocus';
import {
  createAgent,
  deleteAgent,
  fetchAgentTools,
  saveAgentTools,
  updateAgent,
  SECRET_MASK,
} from '@/lib/api/agents';
import type { Agent } from '@/lib/api/agents';
import { useAgentsList, type AgentSort } from '@/features/agents/useAgentsList';
import { providerLabel, useVoiceCatalog } from '@/features/agents/voice-catalog';

/** Escape dismisses an overlay. Only overlays — never the rail, never a route. */
function useEscapeToClose(active: boolean, onEscape: () => void) {
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onEscape();
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [active, onEscape]);
}

/* Agent · Pipeline · Tools · Phone number · Created · Updated · ⋯ */
const LISTING_GEOMETRY = {
  '--page-max': '1200px',
  '--listing-columns':
    'minmax(160px, 1.4fr) minmax(300px, 2.6fr) 56px minmax(130px, 1.1fr) 80px 90px 32px',
  '--listing-min-width': '980px',
  '--row-height': '64px',
} as CSSProperties;

/* The hook sorts each key in one fixed direction, so a header reports that
   direction rather than toggling. */
const SORT_DIRECTION: Record<AgentSort, 'asc' | 'desc'> = {
  name: 'asc',
  created: 'desc',
  updated: 'desc',
};

type StatusFilter = 'all' | 'live' | 'draft';

/** Live = a phone number is attached; Draft = none is. */
const isLive = (a: Agent) => Boolean(a.phoneNumber);

export default function AgentsPage() {
  const router = useRouter();
  const { agents, visible, toolCounts, loading, error, query, setQuery, sort, setSort, reload } =
    useAgentsList();
  const [status, setStatus] = useState<StatusFilter>('all');
  const [showForm, setShowForm] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Agent | null>(null);
  const { toast, showToast } = useToast();
  const searchRef = useRef<HTMLInputElement>(null);
  useSlashFocus(searchRef);

  const hasAgents = agents.length > 0;
  const counts = useMemo(
    () => ({
      all: agents.length,
      live: agents.filter(isLive).length,
      draft: agents.filter((a) => !isLive(a)).length,
    }),
    [agents],
  );
  const shown = useMemo(
    () =>
      status === 'all' ? visible : visible.filter((a) => (status === 'live' ? isLive(a) : !isLive(a))),
    [visible, status],
  );

  const duplicate = async (agent: Agent) => {
    try {
      const copy = await createAgent({
        name: `${agent.name} copy`,
        systemPrompt: agent.systemPrompt ?? '',
      });
      await updateAgent(copy.agentId, {
        greeting: agent.greeting,
        defaultProviders: agent.defaultProviders
          ? { stt: agent.defaultProviders.stt, llm: agent.defaultProviders.llm }
          : undefined,
        voice: agent.voice,
        language: agent.language,
        disallowedTopics: agent.disallowedTopics,
        variableDefaults: agent.variableDefaults,
        interruptionSensitivity: agent.interruptionSensitivity,
        matureContent: agent.matureContent,
        llmTemperature: agent.llmTemperature,
        sttKeywords: agent.sttKeywords,
        sttModel: agent.sttModel,
        llmModel: agent.llmModel,
        replyLength: agent.replyLength,
        maxCallMinutes: agent.maxCallMinutes,
        idleReminderSeconds: agent.idleReminderSeconds,
        idleHangupSeconds: agent.idleHangupSeconds,
        idleReminderText: agent.idleReminderText,
        idleHangupText: agent.idleHangupText,
        analysisFields: agent.analysisFields,
        responsiveness: agent.responsiveness,
        recordingEnabled: agent.recordingEnabled,
        knowledgeBaseIds: agent.knowledgeBaseIds,
        // The copy gets its own signing secret from the server.
        webhookUrl: agent.webhookUrl,
      });
      // Secret headers come back masked and the copy has no stored original
      // to restore them from, so custom tools carrying one are left out.
      const tools = await fetchAgentTools(agent.agentId);
      const copyable = tools.filter((t) => !JSON.stringify(t.config ?? {}).includes(SECRET_MASK));
      if (copyable.length > 0) {
        await saveAgentTools(
          copy.agentId,
          copyable.map((t) => ({ toolName: t.toolName, enabled: t.enabled, config: t.config })),
        );
      }
      const skipped = tools.length - copyable.length;
      showToast(
        skipped > 0
          ? `Duplicated as ${copy.name} · ${skipped} tool${skipped === 1 ? '' : 's'} with secrets not copied`
          : `Duplicated as ${copy.name}`,
      );
      await reload();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Duplicate failed');
    }
  };

  const copyId = async (agent: Agent) => {
    try {
      await navigator.clipboard.writeText(agent.agentId);
      showToast('Agent ID copied');
    } catch {
      showToast('Could not copy to the clipboard');
    }
  };

  return (
    <div style={LISTING_GEOMETRY}>
      <header className="page__header">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="page__title">Agents</h1>
          <p className="page__meta m-0">
            Configure voice agents, assign tools, then launch a live session.
          </p>
        </div>
        {/* Hidden while the list is empty: the empty state owns the only CTA. */}
        {hasAgents && (
          <Button variant="primary" size="lg" onClick={() => setShowForm(true)}>
            <Plus size={17} strokeWidth={2.2} aria-hidden="true" />
            New agent
          </Button>
        )}
      </header>

      <div className="page__body">
        <div className="flex flex-col gap-6">
          {hasAgents && (
            <div className="page-toolbar">
              <div className="search">
                <Search size={15} strokeWidth={2} aria-hidden="true" />
                <input
                  ref={searchRef}
                  className="input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
                  placeholder="Search by name or ID"
                  aria-label="Search agents"
                  aria-keyshortcuts="/"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label="Clear search"
                    className="icon-btn"
                  >
                    <X size={15} strokeWidth={2} aria-hidden="true" />
                  </button>
                )}
              </div>

              <div className="segmented" role="group" aria-label="Filter by status">
                {(['all', 'live', 'draft'] as const).map((key) => (
                  <button
                    key={key}
                    type="button"
                    className="segmented__item"
                    data-active={status === key || undefined}
                    aria-pressed={status === key}
                    onClick={() => setStatus(key)}
                  >
                    {key === 'all' ? 'All' : key === 'live' ? 'Live' : 'Draft'}
                    <span className="segmented__count">{counts[key]}</span>
                  </button>
                ))}
              </div>

              {/* Filter results are announced from here, never from the table. */}
              <span className="page-toolbar__meta" role="status" aria-live="polite">
                {shown.length} of {agents.length} agent{agents.length === 1 ? '' : 's'}
              </span>
            </div>
          )}

          {loading ? (
            <AgentsSkeleton />
          ) : error ? (
            <ErrorPanel message={error} onRetry={() => void reload()} />
          ) : !hasAgents ? (
            <EmptyAgents onNew={() => setShowForm(true)} />
          ) : (
            <AgentListing
              agents={shown}
              toolCounts={toolCounts}
              query={query}
              filtered={status !== 'all'}
              sort={sort}
              onSort={setSort}
              onClearFilters={() => {
                setQuery('');
                setStatus('all');
              }}
              onOpen={(a) => router.push(`/agents/${encodeURIComponent(a.agentId)}`)}
              onTest={(a) => router.push(`/voice?agentId=${encodeURIComponent(a.agentId)}`)}
              onDuplicate={(a) => void duplicate(a)}
              onCopyId={(a) => void copyId(a)}
              onRequestDelete={setConfirmDelete}
            />
          )}
        </div>
      </div>

      <CreateAgentModal
        open={showForm}
        onClose={() => setShowForm(false)}
        onCreated={(agent) => {
          setShowForm(false);
          // Straight into the editor on the Voice tab: an agent on the server
          // defaults isn't set up yet, and models and voice are what to pick next.
          router.push(`/agents/${encodeURIComponent(agent.agentId)}/voice`);
        }}
      />

      <DeleteAgentModal
        agent={confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onDeleted={() => {
          setConfirmDelete(null);
          void reload();
        }}
      />

      {toast}
    </div>
  );
}

// ─── Listing ──────────────────────────────────────────────────────────────────

function AgentListing({
  agents,
  toolCounts,
  query,
  filtered,
  sort,
  onSort,
  onClearFilters,
  onOpen,
  onTest,
  onDuplicate,
  onCopyId,
  onRequestDelete,
}: {
  agents: Agent[];
  toolCounts: Record<string, number | undefined>;
  query: string;
  filtered: boolean;
  sort: AgentSort;
  onSort: (next: AgentSort) => void;
  onClearFilters: () => void;
  onOpen: (agent: Agent) => void;
  onTest: (agent: Agent) => void;
  onDuplicate: (agent: Agent) => void;
  onCopyId: (agent: Agent) => void;
  onRequestDelete: (agent: Agent) => void;
}) {
  return (
    <div className="listing-scroll" data-fit="980">
      <div className="listing" role="table" aria-label="Agents">
        <div className="listing__head" role="row">
          <SortHeader label="Agent" sortKey="name" sort={sort} onSort={onSort} />
          <span role="columnheader">Pipeline</span>
          <span role="columnheader">Tools</span>
          <span role="columnheader">Phone number</span>
          <SortHeader label="Created" sortKey="created" sort={sort} onSort={onSort} />
          <SortHeader label="Updated" sortKey="updated" sort={sort} onSort={onSort} />
          <span role="columnheader">
            <span className="sr-only">Actions</span>
          </span>
        </div>

        {agents.length === 0 ? (
          /* A row may contain only cells, so the empty copy is wrapped rather
             than left as a bare text node. */
          <div role="row" className="px-5 py-2">
            <div role="cell" aria-colspan={7} className="flex flex-col items-start">
              <p className="listing__empty">
                {query ? <>No agents match &ldquo;{query}&rdquo;{filtered ? ' with this filter' : ''}.</> : 'No agents match this filter.'}
              </p>
              <Button variant="ghost" size="sm" onClick={onClearFilters}>
                Clear filters
              </Button>
            </div>
          </div>
        ) : (
          agents.map((agent) => (
            <AgentRow
              key={agent.agentId}
              agent={agent}
              toolCount={toolCounts[agent.agentId]}
              onOpen={onOpen}
              onTest={onTest}
              onDuplicate={onDuplicate}
              onCopyId={onCopyId}
              onRequestDelete={onRequestDelete}
            />
          ))
        )}
      </div>
    </div>
  );
}

/**
 * Sorting affordance. `aria-sort` belongs on the columnheader, not the button;
 * the arrow appears on the active column only.
 */
function SortHeader({
  label,
  sortKey,
  sort,
  onSort,
}: {
  label: string;
  sortKey: AgentSort;
  sort: AgentSort;
  onSort: (next: AgentSort) => void;
}) {
  const active = sort === sortKey;
  const direction = SORT_DIRECTION[sortKey];

  return (
    <span
      role="columnheader"
      aria-sort={active ? (direction === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button
        type="button"
        className="listing__sort"
        data-active={active || undefined}
        onClick={() => onSort(sortKey)}
      >
        {label}
        {active && <span aria-hidden="true">{direction === 'asc' ? '↑' : '↓'}</span>}
      </button>
    </span>
  );
}

function AgentRow({
  agent,
  toolCount,
  onOpen,
  onTest,
  onDuplicate,
  onCopyId,
  onRequestDelete,
}: {
  agent: Agent;
  toolCount: number | undefined;
  onOpen: (agent: Agent) => void;
  onTest: (agent: Agent) => void;
  onDuplicate: (agent: Agent) => void;
  onCopyId: (agent: Agent) => void;
  onRequestDelete: (agent: Agent) => void;
}) {
  const catalog = useVoiceCatalog();
  const pipeline = [
    ['STT', providerLabel(catalog?.stt, agent.defaultProviders?.stt || catalog?.defaults.stt)],
    ['LLM', providerLabel(catalog?.llm, agent.defaultProviders?.llm || catalog?.defaults.llm)],
    ['TTS', providerLabel(catalog?.tts, agent.voice?.provider || catalog?.defaults.tts)],
  ];
  const live = isLive(agent);
  const initial = agent.name.trim().charAt(0).toUpperCase() || 'A';

  return (
    <div
      className="listing__row"
      role="row"
      data-clickable
      onClick={() => onOpen(agent)}
    >
      <span className="flex min-w-0 items-center gap-3" role="cell">
        <span className="agent-tile" aria-hidden="true">
          {initial}
          <span className="agent-tile__dot" data-live={live || undefined} />
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <Link
            href={`/agents/${encodeURIComponent(agent.agentId)}`}
            className="listing__strong truncate text-[14px]"
            onClick={(e) => e.stopPropagation()}
          >
            {agent.name}
          </Link>
          {/* The ID only earns a line when it says something the name doesn't. */}
          {agent.agentId !== agent.name && (
            <span className="truncate font-mono text-[12px]" style={{ color: 'var(--faint)' }}>
              {agent.agentId}
            </span>
          )}
          <span className="sr-only">{live ? 'Live' : 'Draft'}</span>
        </span>
      </span>

      <span className="flex flex-wrap gap-[5px]" role="cell">
        {pipeline.map(([k, v]) => (
          <span key={k} className="kchip">
            <span className="kchip__key">{k}</span>
            {v}
          </span>
        ))}
      </span>

      <span role="cell">{toolCount != null ? toolCount : '—'}</span>

      <span
        className="truncate font-mono"
        role="cell"
        style={{ color: live ? 'var(--tx2)' : 'var(--faint)' }}
      >
        {agent.phoneNumber ?? 'Not assigned'}
      </span>

      <span className="num" role="cell" style={{ color: 'var(--mut)' }} title={new Date(agent.createdAt).toLocaleString()}>
        {shortDate(agent.createdAt)}
      </span>

      <span className="num" role="cell" style={{ color: 'var(--mut)' }} title={new Date(agent.updatedAt).toLocaleString()}>
        {relativeTime(agent.updatedAt)}
      </span>

      <span role="cell" onClick={(e) => e.stopPropagation()}>
        <RowMenu
          label={`Actions for ${agent.name}`}
          items={[
            { label: 'Test in console', onSelect: () => onTest(agent) },
            { label: 'Duplicate', onSelect: () => onDuplicate(agent) },
            { label: 'Copy ID', onSelect: () => onCopyId(agent) },
            { label: 'Delete agent', onSelect: () => onRequestDelete(agent), danger: true },
          ]}
        />
      </span>
    </div>
  );
}

// ─── Empty / error / skeleton ─────────────────────────────────────────────────

function EmptyAgents({ onNew }: { onNew: () => void }) {
  return (
    <EmptyState
      icon={Bot}
      title="Create your first agent"
      description="An agent bundles a prompt, a voice pipeline, and a set of tools. Define one, then start talking to it in seconds."
      action={
        <>
          <Button variant="primary" size="lg" onClick={onNew}>
            <Plus size={17} strokeWidth={2.2} aria-hidden="true" />
            New agent
          </Button>
          <Link href="/voice" className="btn btn--ghost">
            <Sparkles size={16} strokeWidth={2} aria-hidden="true" />
            Try the demo voice
          </Link>
        </>
      }
    />
  );
}

function ErrorPanel({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <EmptyState
      icon={AlertCircle}
      title="Could not load agents"
      description={message}
      action={
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      }
    />
  );
}

/* Bars at the row pitch on a flat fill — the header stays live, and nothing
   shimmers. */
function AgentsSkeleton() {
  return (
    <div className="listing-scroll" aria-hidden="true">
      <div className="listing">
        <div className="listing__head" />
        {[...Array(4)].map((_, i) => (
          <div key={i} className="flex items-center px-5" style={{ height: 'var(--row-height)' }}>
            <div className="w-full" style={{ height: 32, background: 'var(--hov)', borderRadius: 8 }} />
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Create agent ─────────────────────────────────────────────────────────────

function DialogHead({ id, title, onClose }: { id: string; title: string; onClose: () => void }) {
  return (
    <div className="modal__head items-center">
      <h2 className="modal__title" id={id}>
        {title}
      </h2>
      <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
        <X size={16} strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
  );
}

function CreateAgentModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (agent: Agent) => void;
}) {
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscapeToClose(open && !creating, onClose);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const agent = await createAgent({
        name: name.trim(),
        systemPrompt:
          'You are a helpful voice assistant. Keep answers short and natural for speech.',
      });
      setName('');
      // Leaves `creating` on: the page is navigating away to the editor.
      onCreated(agent);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Create failed');
      setCreating(false);
    }
  };

  if (!open) return null;

  return (
    <div className="scrim" role="dialog" aria-modal="true" aria-labelledby="create-agent-title">
      <button
        type="button"
        aria-label="Close"
        className="absolute inset-0 cursor-default"
        onClick={onClose}
      />
      <div className="modal relative">
        <DialogHead id="create-agent-title" title="New agent" onClose={onClose} />
        <p className="modal__hint">Give it a name. Next you'll pick its voice and models.</p>

        <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-4">
          <Field label="Display name" htmlFor="new-agent-name">
            <Input
              id="new-agent-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Support Bot"
              required
              autoFocus
            />
          </Field>

          {error && <span className="field__error">{error}</span>}

          <div className="modal__actions">
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={creating}>
              Create and set up
              {!creating && <ArrowRight size={16} strokeWidth={2.2} aria-hidden="true" />}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Delete agent ─────────────────────────────────────────────────────────────

function DeleteAgentModal({
  agent,
  onClose,
  onDeleted,
}: {
  agent: Agent | null;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [deleting, setDeleting] = useState(false);

  useEscapeToClose(agent !== null && !deleting, onClose);

  if (!agent) return null;

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await deleteAgent(agent.agentId);
      onDeleted();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="scrim" role="dialog" aria-modal="true" aria-labelledby="delete-agent-title">
      <button
        type="button"
        aria-label="Close"
        className="absolute inset-0 cursor-default"
        onClick={() => !deleting && onClose()}
      />
      <div className="modal relative">
        <DialogHead
          id="delete-agent-title"
          title={`Delete ${agent.name}?`}
          onClose={() => !deleting && onClose()}
        />
        <p className="modal__hint">
          This permanently removes the agent and all its configuration. This cannot be undone.
        </p>
        <div className="modal__actions">
          <Button variant="secondary" size="sm" onClick={onClose} disabled={deleting}>
            Cancel
          </Button>
          <Button variant="danger" size="sm" loading={deleting} onClick={() => void handleDelete()}>
            Delete agent
          </Button>
        </div>
      </div>
    </div>
  );
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function shortDate(epochMs: number): string {
  return new Date(epochMs).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function relativeTime(epochMs: number): string {
  const diff = Date.now() - epochMs;
  const m = Math.round(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(epochMs).toLocaleDateString();
}
