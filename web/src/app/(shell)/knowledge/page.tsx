'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronRight, Plus } from 'lucide-react';
import { Input } from '@/components/ui/Field';
import { fetchAgents, type Agent } from '@/lib/api/agents';
import {
  createKnowledgeBase,
  fetchKnowledgeBases,
  type KnowledgeBaseSummary,
} from '@/lib/api/knowledge';
import { plural, timeAgo } from '@/features/knowledge/format';

/**
 * The account's knowledge bases (design_handoff_yumi_knowledge_base, list
 * view). Built once, switched on per agent in its Knowledge tab. Counts
 * refresh live while any source is still processing.
 */
export default function KnowledgePage() {
  const router = useRouter();
  const [bases, setBases] = useState<KnowledgeBaseSummary[] | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    try {
      const [list, agentList] = await Promise.all([fetchKnowledgeBases(), fetchAgents().catch(() => [])]);
      setBases(list);
      setAgents(agentList);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const processing = bases?.some((b) => b.processingCount > 0);
  useEffect(() => {
    if (!processing) return;
    const id = setInterval(() => void load(), 3000);
    return () => clearInterval(id);
  }, [processing, load]);

  const create = async () => {
    const name = newName.trim();
    if (!name || submitting) return;
    setSubmitting(true);
    try {
      const kb = await createKnowledgeBase(name);
      router.push(`/knowledge/${encodeURIComponent(kb.kbId)}`);
    } catch (err) {
      setError((err as Error).message);
      setSubmitting(false);
    }
  };

  const usedBy = (kbId: string) =>
    agents.filter((a) => a.knowledgeBaseIds?.includes(kbId)).map((a) => a.name);

  return (
    <div className="kb-page">
      <header className="kb-head">
        <div>
          <h1 className="kb-head__title">Knowledge base</h1>
          <p className="kb-head__desc">
            FAQs, policies, price lists and documents your agents answer from. Build a knowledge base once and switch
            it on for any agent in its Knowledge tab.
          </p>
        </div>
        <button
          type="button"
          className="cf-primary flex flex-none items-center gap-1.5"
          onClick={() => {
            setCreating(true);
            setNewName('');
          }}
        >
          <Plus size={16} strokeWidth={2.2} aria-hidden="true" />
          New knowledge base
        </button>
      </header>

      {error && (
        <p className="cf-error m-0" role="alert">
          {error}
        </p>
      )}

      {creating && (
        <form
          className="kb-create"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <Input
            autoFocus
            value={newName}
            maxLength={80}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Name, e.g. Clinic policies"
            aria-label="Knowledge base name"
          />
          <button type="submit" className="kb-ink-btn" disabled={!newName.trim() || submitting}>
            {submitting ? 'Creating…' : 'Create'}
          </button>
          <button type="button" className="cf-secondary" style={{ height: 34, fontSize: 13 }} onClick={() => setCreating(false)}>
            Cancel
          </button>
        </form>
      )}

      {bases === null ? (
        !error && (
          <p className="m-0 text-[13px]" style={{ color: 'var(--mut)' }}>
            Loading…
          </p>
        )
      ) : bases.length > 0 ? (
        <div className="kb-table">
          <div className="kb-table__inner" role="table" aria-label="Knowledge bases">
            <div className="kb-table__row kb-table__row--head" role="row">
              <span role="columnheader">Name</span>
              <span role="columnheader">Sources</span>
              <span role="columnheader">Used by</span>
              <span role="columnheader">Updated</span>
              <span aria-hidden="true" />
            </div>
            {bases.map((kb) => {
              const users = usedBy(kb.kbId);
              return (
                <Link key={kb.kbId} href={`/knowledge/${encodeURIComponent(kb.kbId)}`} className="kb-table__row" role="row">
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="kb-ellipsis font-medium">{kb.name}</span>
                    <span className="text-[12px]" style={{ color: 'var(--faint)' }}>
                      {kb.processingCount > 0 ? 'Processing…' : plural(kb.chunkCount, 'passage')}
                    </span>
                  </span>
                  <span style={{ color: 'var(--tx2)' }}>{plural(kb.sourceCount, 'source')}</span>
                  <span className="kb-ellipsis" style={{ color: users.length ? 'var(--tx)' : 'var(--faint)' }}>
                    {users.length ? users.join(', ') : 'Not in use'}
                  </span>
                  <span style={{ color: 'var(--mut)' }}>
                    {timeAgo(Math.max(kb.updatedAt, kb.lastSourceUpdatedAt ?? 0))}
                  </span>
                  <ChevronRight size={14} strokeWidth={2} aria-hidden="true" style={{ color: 'var(--faint)' }} />
                </Link>
              );
            })}
          </div>
        </div>
      ) : (
        !creating && (
          <div className="kb-empty">
            <span className="text-[14px] font-semibold" style={{ color: 'var(--tx)' }}>
              No knowledge bases yet
            </span>
            <span className="max-w-[380px] text-[13px] leading-[1.55]" style={{ color: 'var(--mut)' }}>
              Create one, add your FAQs, pages or files, then switch it on for an agent.
            </span>
          </div>
        )
      )}
    </div>
  );
}
