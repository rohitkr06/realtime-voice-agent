'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Plus } from 'lucide-react';
import { fetchAgents, updateAgent, type Agent } from '@/lib/api/agents';
import {
  deleteKnowledgeBase,
  deleteSource,
  fetchKnowledgeBase,
  fetchSources,
  refetchSource,
  renameKnowledgeBase,
  type KnowledgeBase,
  type KnowledgeSource,
} from '@/lib/api/knowledge';
import { fmt, plural } from '@/features/knowledge/format';
import { SourceRow } from '@/features/knowledge/components/SourceRow';
import {
  AddSourceDrawer,
  SOURCE_TYPES,
  type SourceType,
} from '@/features/knowledge/components/AddSourceDrawer';

type SaveState = 'saved' | 'saving' | 'error';

/**
 * One knowledge base (design_handoff_yumi_knowledge_base, detail view):
 * autosaving name, which agents use it, and its sources with live status.
 */
export default function KnowledgeBasePage() {
  const { kbId: rawId } = useParams<{ kbId: string }>();
  const kbId = decodeURIComponent(rawId);
  const router = useRouter();

  const [kb, setKb] = useState<KnowledgeBase | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [name, setName] = useState('');
  const [save, setSave] = useState<SaveState>('saved');
  const [sources, setSources] = useState<KnowledgeSource[] | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<{ open: boolean; type: SourceType }>({ open: false, type: 'web' });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadSources = useCallback(() => {
    fetchSources(kbId)
      .then(setSources)
      .catch((err: Error) => setError(err.message));
  }, [kbId]);

  useEffect(() => {
    fetchKnowledgeBase(kbId)
      .then((base) => {
        setKb(base);
        setName(base.name);
      })
      .catch(() => setNotFound(true));
    loadSources();
    fetchAgents()
      .then(setAgents)
      .catch(() => setAgents([]));
  }, [kbId, loadSources]);

  // Statuses update live while anything is still processing.
  const processing = sources?.some((s) => s.status === 'processing');
  useEffect(() => {
    if (!processing) return;
    const id = setInterval(loadSources, 2000);
    return () => clearInterval(id);
  }, [processing, loadSources]);

  useEffect(() => () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
  }, []);

  /** Autosave, debounced; an empty name is never saved. */
  const onName = (value: string) => {
    setName(value);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const next = value.trim();
    if (!next || next === kb?.name) {
      setSave('saved');
      return;
    }
    setSave('saving');
    saveTimer.current = setTimeout(() => {
      renameKnowledgeBase(kbId, next)
        .then((updated) => {
          setKb(updated);
          setSave('saved');
        })
        .catch(() => setSave('error'));
    }, 600);
  };

  const users = agents.filter((a) => a.knowledgeBaseIds?.includes(kbId));
  const list = sources ?? [];
  const ready = list.filter((s) => s.status === 'ready');
  const totals = list.length
    ? `${plural(list.length, 'source')} · ${plural(
        ready.reduce((n, s) => n + s.chunkCount, 0),
        'passage',
      )} · ${fmt(ready.reduce((n, s) => n + s.charCount, 0))} characters`
    : 'Nothing added yet.';

  const displayName = name.trim() || kb?.name || '';

  const removeKb = async () => {
    setDeleting(true);
    try {
      await deleteKnowledgeBase(kbId);
      // Detach it so no agent keeps a reference to a base that's gone.
      await Promise.all(
        users.map((a) =>
          updateAgent(a.agentId, {
            knowledgeBaseIds: (a.knowledgeBaseIds ?? []).filter((id) => id !== kbId),
          }),
        ),
      );
      router.push('/knowledge');
    } catch (err) {
      setError((err as Error).message);
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  const refetch = async (source: KnowledgeSource) => {
    try {
      const updated = await refetchSource(kbId, source.sourceId);
      setSources((prev) => (prev ?? []).map((s) => (s.sourceId === updated.sourceId ? updated : s)));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const remove = async (source: KnowledgeSource) => {
    try {
      await deleteSource(kbId, source.sourceId);
      setSources((prev) => (prev ?? []).filter((s) => s.sourceId !== source.sourceId));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  if (notFound) {
    return (
      <div className="kb-page">
        <div className="kb-empty">
          <span className="text-[14px] font-semibold" style={{ color: 'var(--tx)' }}>
            Knowledge base not found
          </span>
          <Link href="/knowledge" className="text-[13px] underline underline-offset-[3px]" style={{ color: 'var(--tx)' }}>
            Back to Knowledge base
          </Link>
        </div>
      </div>
    );
  }

  const deleteImpact = users.length
    ? `${users.map((a) => a.name).join(' and ')} will stop answering from its ${plural(list.length, 'source')}.`
    : `Its ${plural(list.length, 'source')} will be removed.`;

  return (
    <>
      <div className="kb-bar">
        <div className="kb-bar__in">
          <nav className="flex min-w-0 items-center gap-2 text-[13px]" aria-label="Breadcrumb">
            <Link href="/knowledge" className="crumbs__link whitespace-nowrap">
              Knowledge base
            </Link>
            <span style={{ color: 'var(--faint)' }}>/</span>
            <span className="kb-ellipsis font-semibold" style={{ color: 'var(--tx)' }} aria-current="page">
              {displayName}
            </span>
          </nav>
          <span className="kb-chip" role="status" style={save === 'error' ? { color: 'var(--bad)' } : undefined}>
            {save === 'saving' ? 'Saving…' : save === 'error' ? 'Not saved' : 'Saved'}
          </span>
        </div>
      </div>

      <div className="kb-page kb-page--detail">
        <section className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <input
              className="kb-name"
              value={name}
              onChange={(e) => onName(e.target.value)}
              maxLength={80}
              aria-label="Knowledge base name"
              disabled={!kb}
            />
            <button type="button" className="kb-danger-outline" onClick={() => setConfirmDelete(true)} disabled={!kb}>
              Delete knowledge base
            </button>
          </div>

          {kb &&
            (users.length === 0 ? (
              <div className="ov-banner" role="status">
                <div className="flex items-start gap-2.5">
                  <span className="ov-banner__dot" aria-hidden="true" />
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[13px] font-medium" style={{ color: 'var(--tx)' }}>
                      Not used by any agent yet
                    </span>
                    <span className="text-[12px]" style={{ color: 'var(--tx2)' }}>
                      Agents only answer from this once it&apos;s switched on in their Knowledge tab.
                    </span>
                  </div>
                </div>
                <Link
                  href="/agents"
                  className="flex-none text-[13px] font-medium underline-offset-[3px] hover:underline"
                  style={{ color: 'var(--tx)' }}
                >
                  Go to Agents →
                </Link>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2 text-[13px]">
                <span style={{ color: 'var(--mut)' }}>Used by</span>
                {users.map((a) => (
                  <Link key={a.agentId} href={`/agents/${encodeURIComponent(a.agentId)}/knowledge`} className="kb-agent-chip">
                    {a.name}
                  </Link>
                ))}
              </div>
            ))}
        </section>

        <section className="flex flex-col gap-1">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-col gap-1">
              <h2 className="m-0 text-[15px] font-semibold" style={{ color: 'var(--tx)' }}>
                Sources
              </h2>
              <p className="m-0 text-[13px]" style={{ color: 'var(--mut)' }}>
                {sources === null ? 'Loading…' : totals}
              </p>
            </div>
            {list.length > 0 && (
              <button
                type="button"
                className="cf-primary flex flex-none items-center gap-1.5"
                onClick={() => setDrawer({ open: true, type: 'web' })}
              >
                <Plus size={16} strokeWidth={2.2} aria-hidden="true" />
                Add source
              </button>
            )}
          </div>

          {error && (
            <p className="cf-error mb-2" role="alert">
              {error}
            </p>
          )}

          {list.length > 0 ? (
            <div className="kb-sources">
              {list.map((s) => (
                <SourceRow key={s.sourceId} source={s} onRefetch={() => void refetch(s)} onRemove={() => remove(s)} />
              ))}
            </div>
          ) : (
            sources !== null && (
              <div className="kb-first">
                <div className="flex flex-col gap-1">
                  <span className="text-[14px] font-semibold" style={{ color: 'var(--tx)' }}>
                    Add your first source
                  </span>
                  <span className="text-[13px]" style={{ color: 'var(--mut)' }}>
                    Pick what you have. You can mix types in one knowledge base.
                  </span>
                </div>
                <div className="kb-typecards">
                  {SOURCE_TYPES.map((t) => (
                    <button
                      key={t.type}
                      type="button"
                      className="kb-typecard"
                      onClick={() => setDrawer({ open: true, type: t.type })}
                    >
                      <span className="text-[13px] font-medium" style={{ color: 'var(--tx)' }}>
                        {t.label}
                      </span>
                      <span className="text-[12px] leading-[1.45]" style={{ color: 'var(--mut)' }}>
                        {t.desc}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )
          )}
        </section>
      </div>

      <AddSourceDrawer
        open={drawer.open}
        initialType={drawer.type}
        kbId={kbId}
        kbName={displayName}
        onClose={() => setDrawer((d) => ({ ...d, open: false }))}
        onAdded={(s) => setSources((prev) => [...(prev ?? []), s])}
      />

      {confirmDelete && (
        <div className="scrim" role="dialog" aria-modal="true" aria-labelledby="kb-delete-title">
          <button
            type="button"
            aria-label="Close"
            className="absolute inset-0 cursor-default"
            onClick={() => !deleting && setConfirmDelete(false)}
          />
          <div className="modal relative">
            <h2 className="modal__title" id="kb-delete-title">
              Delete “{displayName}”?
            </h2>
            <p className="modal__hint">{deleteImpact} This can&apos;t be undone.</p>
            <div className="modal__actions">
              <button
                type="button"
                className="cf-secondary"
                style={{ fontSize: 13, padding: '8px 12px' }}
                onClick={() => setConfirmDelete(false)}
                disabled={deleting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="kb-small-btn kb-small-btn--danger"
                style={{ fontSize: 13, padding: '8px 14px', fontWeight: 600 }}
                onClick={() => void removeKb()}
                disabled={deleting}
              >
                {deleting ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
