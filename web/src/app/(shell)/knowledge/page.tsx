'use client';

import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { AlertCircle, BookOpen, Check, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';
import { EmptyState, Panel } from '@/components/ui/Section';
import { fetchAgents, updateAgent, type Agent } from '@/lib/api/agents';
import {
  createKnowledgeBase,
  deleteKnowledgeBase,
  fetchKnowledgeBases,
  renameKnowledgeBase,
  type KnowledgeBase,
} from '@/lib/api/knowledge';
import { SourcesPanel } from '@/features/knowledge/components/KnowledgeSources';

const PAGE_GEOMETRY = { '--page-max': '960px' } as CSSProperties;

/**
 * The account's knowledge bases, managed once and attached to any number of
 * agents (from each agent's Knowledge tab). Shows which agents use each base,
 * so editing one shared base is never a surprise.
 */
export default function KnowledgePage() {
  const [bases, setBases] = useState<KnowledgeBase[] | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, agentList] = await Promise.all([fetchKnowledgeBases(), fetchAgents().catch(() => [])]);
      setBases(list);
      setAgents(agentList);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const usedBy = (kbId: string) => agents.filter((a) => a.knowledgeBaseIds?.includes(kbId));

  const create = async () => {
    const name = newName.trim();
    if (!name) return;
    try {
      const kb = await createKnowledgeBase(name);
      setBases((prev) => [kb, ...(prev ?? [])]);
      setNewName('');
      setCreating(false);
      setOpen(kb.kbId);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const rename = async (kb: KnowledgeBase, name: string) => {
    const updated = await renameKnowledgeBase(kb.kbId, name);
    setBases((prev) => (prev ?? []).map((b) => (b.kbId === kb.kbId ? updated : b)));
  };

  const remove = async (kb: KnowledgeBase) => {
    const users = usedBy(kb.kbId);
    const warning = users.length
      ? ` It is used by ${users.map((a) => a.name).join(', ')}, which will stop answering from it.`
      : '';
    if (!window.confirm(`Delete "${kb.name}" and all its sources?${warning}`)) return;
    try {
      await deleteKnowledgeBase(kb.kbId);
      // Detach it so no agent keeps a reference to a base that's gone.
      await Promise.all(
        users.map((a) =>
          updateAgent(a.agentId, {
            knowledgeBaseIds: (a.knowledgeBaseIds ?? []).filter((id) => id !== kb.kbId),
          }),
        ),
      );
      setBases((prev) => (prev ?? []).filter((b) => b.kbId !== kb.kbId));
      setAgents((prev) =>
        prev.map((a) => ({ ...a, knowledgeBaseIds: a.knowledgeBaseIds?.filter((id) => id !== kb.kbId) })),
      );
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const hasBases = Boolean(bases?.length);

  return (
    <div style={PAGE_GEOMETRY}>
      <header className="page__header">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="page__title">Knowledge base</h1>
          <p className="page__meta m-0">
            FAQs, policies, price lists and documents your agents answer from. Build a knowledge base once
            and switch it on for any agent in its Knowledge tab.
          </p>
        </div>
        {hasBases && !creating && (
          <Button variant="primary" size="lg" onClick={() => setCreating(true)}>
            <Plus size={17} strokeWidth={2.2} aria-hidden="true" />
            New knowledge base
          </Button>
        )}
      </header>

      <div className="page__body">
        <div className="flex flex-col gap-6">
          <div className="page-toolbar">
            <span className="text-[13px]" style={{ color: 'var(--mut)' }} role="status">
              {loading ? 'Loading…' : `${bases?.length ?? 0} knowledge base${bases?.length === 1 ? '' : 's'}`}
            </span>
            <Button variant="secondary" size="sm" className="ml-auto" onClick={() => void load()} disabled={loading}>
              <RefreshCw size={14} strokeWidth={2} aria-hidden="true" className={loading ? 'animate-spin' : ''} />
              Refresh
            </Button>
          </div>

          {error && (
            <div className="card flex items-start gap-3" role="alert">
              <AlertCircle size={16} strokeWidth={2} aria-hidden="true" style={{ color: 'var(--bad)', flexShrink: 0, marginTop: 1 }} />
              <p className="m-0 text-[13px] leading-[1.5]" style={{ color: 'var(--tx2)' }}>
                {error}
              </p>
            </div>
          )}

          {creating && (
            <Panel>
              <form
                className="flex items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void create();
                }}
              >
                <Field label="Name" className="flex-1">
                  <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Pricing & policies" maxLength={80} autoFocus />
                </Field>
                <Button type="submit" variant="primary" size="sm" disabled={!newName.trim()}>
                  Create
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setCreating(false)} aria-label="Cancel">
                  <X size={16} strokeWidth={2} aria-hidden="true" />
                </Button>
              </form>
            </Panel>
          )}

          {!loading && !hasBases && !creating ? (
            <EmptyState
              icon={BookOpen}
              title="No knowledge bases yet"
              description="Create one, add your FAQs, documents or web pages, then switch it on in an agent's Knowledge tab."
              action={
                <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
                  <Plus size={16} strokeWidth={2} aria-hidden="true" />
                  Create a knowledge base
                </Button>
              }
            />
          ) : (
            <div className="flex flex-col gap-3">
              {(bases ?? []).map((kb) => (
                <KnowledgeBaseCard
                  key={kb.kbId}
                  kb={kb}
                  users={usedBy(kb.kbId)}
                  open={open === kb.kbId}
                  onToggle={() => setOpen(open === kb.kbId ? null : kb.kbId)}
                  onRename={(name) => rename(kb, name)}
                  onDelete={() => void remove(kb)}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function KnowledgeBaseCard({
  kb,
  users,
  open,
  onToggle,
  onRename,
  onDelete,
}: {
  kb: KnowledgeBase;
  users: Agent[];
  open: boolean;
  onToggle: () => void;
  onRename: (name: string) => Promise<void>;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(kb.name);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const next = name.trim();
    if (!next || next === kb.name) {
      setEditing(false);
      setName(kb.name);
      return;
    }
    try {
      await onRename(next);
      setEditing(false);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Panel flush>
      <div className="flex flex-col gap-2 px-4 py-3">
        <div className="flex items-center gap-2">
          {editing ? (
            <form
              className="flex min-w-0 flex-1 items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                aria-label="Knowledge base name"
                autoFocus
              />
              <Button type="submit" variant="ghost" size="sm" aria-label="Save name">
                <Check size={15} strokeWidth={2} aria-hidden="true" />
              </Button>
            </form>
          ) : (
            <>
              <button
                type="button"
                className="min-w-0 truncate text-left text-nav font-medium"
                style={{ color: 'var(--fg-ink)' }}
                onClick={onToggle}
                aria-expanded={open}
              >
                {kb.name}
              </button>
              <Button variant="ghost" size="sm" onClick={() => setEditing(true)} aria-label={`Rename ${kb.name}`}>
                <Pencil size={13} strokeWidth={2} aria-hidden="true" />
              </Button>
            </>
          )}
          <span className="ml-auto flex items-center gap-1">
            <Button variant="ghost" size="sm" onClick={onToggle}>
              {open ? 'Close' : 'Manage sources'}
            </Button>
            <Button variant="ghost" size="sm" onClick={onDelete} aria-label={`Delete ${kb.name}`}>
              <Trash2 size={15} strokeWidth={2} aria-hidden="true" />
            </Button>
          </span>
        </div>
        {error && <span className="field__error">{error}</span>}
        <div className="flex flex-wrap items-center gap-1.5 text-micro" style={{ color: 'var(--fg-muted)' }}>
          {users.length === 0 ? (
            <span>Not used by any agent yet. Switch it on in an agent&apos;s Knowledge tab.</span>
          ) : (
            <>
              <span>Used by</span>
              {users.map((a) => (
                <Link key={a.agentId} href={`/agents/${encodeURIComponent(a.agentId)}/knowledge`} className="badge">
                  {a.name}
                </Link>
              ))}
            </>
          )}
        </div>
      </div>
      {open && (
        <div className="px-4 pb-4" style={{ borderTop: '1px solid var(--line-hairline)' }}>
          <SourcesPanel kbId={kb.kbId} />
        </div>
      )}
    </Panel>
  );
}
