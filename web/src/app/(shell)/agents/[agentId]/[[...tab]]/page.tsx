'use client';

import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Mic2, AlertCircle, Trash2, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useAgentConfig } from '@/features/agents/useAgentConfig';
import {
  COST_ESTIMATE_BASIS,
  estimateCostPerMin,
  formatEstimateTotal,
  formatUsdPerMin,
  type CostEstimate,
} from '@/features/agents/voice-catalog';
import { deleteAgent } from '@/lib/api/agents';
import { fetchKeys, type KeysResponse } from '@/lib/api/account';
import {
  AgentTabBar,
  attentionTabs,
  editedTabs,
  isAgentTab,
  type AgentTabId,
} from '@/features/agents/components/AgentTabBar';
import { OverviewTab } from '@/features/agents/components/OverviewTab';
import { PromptTab } from '@/features/agents/components/PromptTab';
import { VoiceTab } from '@/features/agents/components/VoiceTab';
import { ToolsTab } from '@/features/agents/components/ToolsTab';
import { KnowledgeTab } from '@/features/agents/components/KnowledgeTab';
import { VariablesTab, agentVariables } from '@/features/agents/components/VariablesTab';
import { AdvancedTab } from '@/features/agents/components/AdvancedTab';
import { ToolConfigDrawer } from '@/features/agents/components/ToolConfigDrawer';

/**
 * One content column for the header, tab bar and tab body, so their right
 * edges line up (1200px is comfortable for forms).
 */
const PAGE_STYLE = { '--page-max': '1200px' } as CSSProperties;

/** Scroll distance after which the sticky header condenses. */
const COMPACT_AT = 40;
/**
 * Only condense when the page can scroll well past the point where the header
 * shrinks; otherwise shrinking it shortens the page, the scroll position
 * clamps back to the top, the header expands again, and it flickers.
 */
const MIN_SCROLL_RANGE = 140;

export default function AgentDetailPage() {
  const params = useParams<{ agentId: string; tab?: string[] }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const agentId = decodeURIComponent(params.agentId);

  const config = useAgentConfig(agentId);
  const {
    agent,
    catalogue,
    voiceCatalog,
    voiceNotes,
    draft,
    toolDrafts,
    customTools,
    loading,
    saving,
    error,
    isDirty,
    dirtyFields,
    toolsDirty,
    enabledCount,
    testing,
    testResults,
    setField,
    setToolEnabled,
    setToolConfigValue,
    resetToolConfig,
    upsertCustomTool,
    setCustomToolEnabled,
    removeCustomTool,
    save,
    discard,
    testTool,
    reload,
  } = config;

  // Each tab has its own URL (/agents/:id/voice). `?tab=` is still read so
  // links from before the change keep working.
  const [tab, setTab] = useState<AgentTabId>(() => {
    const fromPath = params.tab?.[0];
    if (isAgentTab(fromPath)) return fromPath;
    const legacy = searchParams.get('tab');
    return isAgentTab(legacy) ? legacy : 'overview';
  });

  const tabUrl = useCallback(
    (t: AgentTabId) => `/agents/${encodeURIComponent(agentId)}/${t}`,
    [agentId],
  );

  // Normalise legacy, bare or unknown URLs to the canonical tab URL.
  useEffect(() => {
    if (window.location.pathname !== tabUrl(tab) || window.location.search) {
      window.history.replaceState(null, '', tabUrl(tab));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, []);

  // history.replaceState rather than router navigation: the page stays
  // mounted, so switching tabs never drops unsaved edits.
  const goToTab = useCallback(
    (next: AgentTabId) => {
      setTab(next);
      window.history.replaceState(null, '', tabUrl(next));
    },
    [tabUrl],
  );

  // Key status, for the Voice tab's "needs attention" dot. Null when the
  // server has no accounts (memory mode): then no key is flagged.
  const [keys, setKeys] = useState<KeysResponse | null>(null);
  useEffect(() => {
    fetchKeys().then(setKeys, () => setKeys(null));
  }, []);

  const edited = useMemo(() => editedTabs(dirtyFields, toolsDirty), [dirtyFields, toolsDirty]);
  const attention = useMemo(
    () => attentionTabs(draft, voiceCatalog, keys),
    [draft, voiceCatalog, keys],
  );
  const counts = useMemo(
    () => ({ tools: enabledCount, variables: agentVariables(draft).rows.length }),
    [enabledCount, draft],
  );
  /** Enabled tools by display name, for the Overview's Behavior row. */
  const enabledToolNames = useMemo(
    () => [
      ...catalogue.filter((t) => toolDrafts[t.name]?.enabled).map((t) => t.displayName),
      ...customTools.filter((c) => c.enabled).map((c) => c.toolName),
    ],
    [catalogue, toolDrafts, customTools],
  );

  // Sticky header condenses once the page's scroll container (the shell's
  // <main>) has scrolled past COMPACT_AT, and only restores at the very top.
  const headRef = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const scroller = headRef.current?.closest('main');
    if (!scroller) return;
    const onScroll = () => {
      const y = scroller.scrollTop;
      setCompact((was) => {
        if (!was) return y > COMPACT_AT && scroller.scrollHeight - scroller.clientHeight > MIN_SCROLL_RANGE;
        return y > 4;
      });
    };
    onScroll();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, [loading, agent]);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleDelete = useCallback(async () => {
    setDeleting(true);
    try {
      await deleteAgent(agentId);
      router.push('/agents');
    } catch {
      setDeleting(false);
      setConfirmDelete(false);
    }
  }, [agentId, router]);

  const [openToolName, setOpenToolName] = useState<string | null>(null);
  const openTool = useMemo(
    () => catalogue.find((t) => t.name === openToolName) ?? null,
    [catalogue, openToolName],
  );

  // Cmd/Ctrl+S saves from anywhere on the page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (isDirty && !saving) void save();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isDirty, saving, save]);

  // Warn before losing unsaved edits on navigation away from the app.
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  // Escape dismisses the delete confirmation, but never mid-request.
  useEffect(() => {
    if (!confirmDelete || deleting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setConfirmDelete(false);
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [confirmDelete, deleting]);

  if (loading) return <AgentDetailSkeleton />;

  if (!agent) {
    return (
      <div>
        <header className="page__header">
          <div className="flex min-w-0 flex-col gap-2">
            <Crumbs current={agentId} />
            <h1 className="page__title">Agent not found</h1>
          </div>
        </header>
        <div className="page__body flex flex-col items-start gap-4">
          <p className="field__error">
            {error ?? 'This agent does not exist, or it was deleted.'}
          </p>
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={() => void reload()}>
              Try again
            </Button>
            <Link href="/agents" className="btn btn--ghost btn--sm">
              Back to agents
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const pending = edited.size;

  return (
    <div style={PAGE_STYLE}>
      {/* ── Sticky header: breadcrumb, title row, tab bar ── */}
      <div ref={headRef} className="agent-head" data-compact={compact || undefined}>
        <div className="agent-head__in">
          {!compact && <Crumbs current={agent.name} />}
          <div className="agent-head__row">
            <div className="flex min-w-0 items-center gap-2.5">
              {compact && (
                <Link href="/agents" className="whitespace-nowrap text-[13px] hover:text-[var(--tx)]" style={{ color: 'var(--mut)' }}>
                  Agents /
                </Link>
              )}
              <h1 className="agent-head__title">{draft.name || agent.name}</h1>
              <code className="badge font-mono">{agent.agentId}</code>
            </div>
            <div className="agent-head__actions">
              {error && (
                <span className="flex items-center gap-2 text-[12.5px]" style={{ color: 'var(--status-error)' }} role="status">
                  <AlertCircle size={15} strokeWidth={2} aria-hidden="true" />
                  {error}
                </span>
              )}
              {voiceCatalog && (
                <CostPerMinute
                  estimate={estimateCostPerMin(voiceCatalog, {
                    ...draft,
                    ttsProvider: draft.voice.provider,
                  })}
                />
              )}
              {isDirty && (
                <Button variant="ghost" size="sm" onClick={discard} disabled={saving}>
                  Discard
                </Button>
              )}
              <button
                type="button"
                className="agent-save"
                data-pending={isDirty || undefined}
                disabled={!isDirty || saving}
                onClick={() => void save()}
              >
                {saving ? 'Saving…' : isDirty ? `Save changes · ${Math.max(pending, 1)}` : 'Saved'}
              </button>
              <Link
                href={`/voice?agentId=${encodeURIComponent(agentId)}`}
                className="btn btn--secondary btn--sm whitespace-nowrap"
              >
                <Mic2 size={14} strokeWidth={2} aria-hidden="true" />
                Start voice
              </Link>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setConfirmDelete(true)}
                aria-label="Delete agent"
              >
                <Trash2 size={16} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="agent-head__tabs">
            <AgentTabBar
              value={tab}
              onChange={goToTab}
              counts={counts}
              edited={edited}
              attention={attention}
            />
          </div>
        </div>
      </div>

      {/* ── Tab body ── */}
      <div className="page__body pt-7">
        <AnimatePresence mode="wait">
          <motion.div
            key={tab}
            id={`panel-${tab}`}
            role="tabpanel"
            aria-labelledby={`tab-${tab}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            {tab === 'overview' && (
              <OverviewTab
                agent={agent}
                draft={draft}
                setField={setField}
                toolNames={enabledToolNames}
                onGoToTab={goToTab}
              />
            )}
            {tab === 'prompt' && <PromptTab draft={draft} setField={setField} />}
            {tab === 'voice' && (
              <VoiceTab
                draft={draft}
                setField={setField}
                catalog={voiceCatalog}
                notes={voiceNotes}
              />
            )}
            {tab === 'tools' && (
              <ToolsTab
                catalogue={catalogue}
                toolDrafts={toolDrafts}
                enabledCount={enabledCount}
                onToggle={setToolEnabled}
                onOpenConfig={setOpenToolName}
                customTools={customTools}
                onCustomSave={upsertCustomTool}
                onCustomToggle={setCustomToolEnabled}
                onCustomRemove={removeCustomTool}
              />
            )}
            {tab === 'knowledge' && <KnowledgeTab draft={draft} setField={setField} />}
            {tab === 'variables' && (
              <VariablesTab draft={draft} setField={setField} />
            )}
            {tab === 'advanced' && (
              <AdvancedTab
                agent={agent}
                draft={draft}
                setField={setField}
                toolDrafts={toolDrafts}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* ── Tool configuration drawer ── */}
      <ToolConfigDrawer
        tool={openTool}
        draft={openToolName ? toolDrafts[openToolName] : undefined}
        open={openToolName !== null}
        onClose={() => setOpenToolName(null)}
        onToggle={(enabled) => openToolName && setToolEnabled(openToolName, enabled)}
        onConfigChange={(key, value) =>
          openToolName && setToolConfigValue(openToolName, key, value)
        }
        onReset={() => openToolName && resetToolConfig(openToolName)}
        onTest={(args) => openToolName && void testTool(openToolName, args)}
        testing={testing === openToolName}
        testResult={openToolName ? testResults[openToolName] : undefined}
      />

      {/* ── Delete confirm modal ── */}
      {confirmDelete && (
        <div className="scrim" role="dialog" aria-modal="true" aria-labelledby="delete-agent-title">
          <button
            type="button"
            aria-label="Close"
            className="absolute inset-0 cursor-default"
            onClick={() => !deleting && setConfirmDelete(false)}
          />
          <div className="modal relative">
            <div className="modal__head">
              <h2 className="modal__title" id="delete-agent-title">
                Delete {agent.name}?
              </h2>
            </div>
            <p className="modal__hint">
              This permanently removes the agent and all its configuration. This cannot be undone.
            </p>
            <div className="modal__actions">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setConfirmDelete(false)}
                disabled={deleting}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                size="sm"
                loading={deleting}
                onClick={() => void handleDelete()}
              >
                Delete agent
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Crumbs({ current }: { current: string }) {
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      <ol>
        <li>
          <Link href="/agents" className="crumbs__link">
            Agents
          </Link>
          <ChevronRight size={14} strokeWidth={2} className="crumbs__sep" aria-hidden="true" />
        </li>
        <li>
          <span className="crumbs__current" aria-current="page">
            {current}
          </span>
        </li>
      </ol>
    </nav>
  );
}

/**
 * The draft's estimated cost per call minute, beside Save so the price of a
 * change is visible before it is saved. The Voice tab shows the breakdown.
 */
function CostPerMinute({ estimate }: { estimate: CostEstimate }) {
  const breakdown = `STT ${formatUsdPerMin(estimate.stt)} · LLM ${formatUsdPerMin(
    estimate.llm,
  )} · TTS ${formatUsdPerMin(estimate.tts)}`;
  return (
    <span
      className="whitespace-nowrap px-1 font-mono text-[12px]"
      style={{ color: 'var(--mut)' }}
      title={`${breakdown}\n\n${COST_ESTIMATE_BASIS}`}
    >
      {formatEstimateTotal(estimate)}
      <span className="sr-only">
        {' '}
        estimated. {breakdown}
      </span>
    </span>
  );
}

/* Reserves the header and first band. No shimmer: nothing in this language
   animates a gradient. */
function AgentDetailSkeleton() {
  return (
    <div aria-hidden="true" style={PAGE_STYLE}>
      <div className="agent-head">
        <div className="agent-head__in">
          <SkeletonBar width={112} height={14} />
          <div className="agent-head__row">
            <SkeletonBar width={208} height={28} />
            <div className="flex gap-2">
              <SkeletonBar width={72} height={32} />
              <SkeletonBar width={96} height={32} />
            </div>
          </div>
          <div className="agent-head__tabs">
            <SkeletonBar width={560} height={36} />
          </div>
        </div>
      </div>

      <div className="page__body pt-7">
        <div className="flex flex-col gap-6">
          <SkeletonBar width={128} height={16} />
          <div className="card" style={{ height: 148 }} />
          <div className="stat-row">
            {[...Array(3)].map((_, i) => (
              <div key={i} className="stat" style={{ height: 88 }} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function SkeletonBar({ width, height }: { width: number; height: number }) {
  return (
    <div
      style={{
        width,
        maxWidth: '100%',
        height,
        background: 'var(--surface-hover)',
        borderRadius: 'var(--radius-xs)',
      }}
    />
  );
}
