'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { BookOpen, ExternalLink, Plus, X } from 'lucide-react';
import { Section, Panel, EmptyState } from '@/components/ui/Section';
import { Field, Input, Switch } from '@/components/ui/Field';
import { Button } from '@/components/ui/Button';
import type { AgentDraft } from '../useAgentConfig';
import { createKnowledgeBase, fetchKnowledgeBases, type KnowledgeBase } from '@/lib/api/knowledge';
import { SourcesPanel } from '@/features/knowledge/components/KnowledgeSources';

/**
 * Which of the account's knowledge bases this agent answers from (saved with
 * the agent). The bases themselves live in the Knowledge Base section and are
 * shared across agents; sources can be managed here too, for convenience.
 */
export function KnowledgeTab({
  draft,
  setField,
}: {
  draft: AgentDraft;
  setField: <K extends keyof AgentDraft>(key: K, value: AgentDraft[K]) => void;
}) {
  const [bases, setBases] = useState<KnowledgeBase[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');

  const reload = useCallback(() => {
    fetchKnowledgeBases()
      .then((list) => {
        setBases(list);
        setError(null);
      })
      .catch((err: Error) => setError(err.message));
  }, []);
  useEffect(reload, [reload]);

  const attached = new Set(draft.knowledgeBaseIds);
  const toggle = (kbId: string, on: boolean) =>
    setField(
      'knowledgeBaseIds',
      on ? [...draft.knowledgeBaseIds, kbId] : draft.knowledgeBaseIds.filter((id) => id !== kbId),
    );

  const create = async () => {
    const name = newName.trim();
    if (!name) return;
    try {
      const kb = await createKnowledgeBase(name);
      setNewName('');
      setCreating(false);
      setBases((prev) => [kb, ...(prev ?? [])]);
      toggle(kb.kbId, true);
      setOpen(kb.kbId);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="flex flex-col gap-8">
      <Section
        title="Knowledge bases"
        description="Switch on the knowledge bases this agent answers from; changes save with the agent. Bases are shared across agents. Small ones go into the prompt whole; larger ones are searched on every turn."
        action={
          <div className="flex items-center gap-2">
            <Link href="/knowledge" className="btn btn--ghost btn--sm">
              Manage all
              <ExternalLink size={14} strokeWidth={2} aria-hidden="true" />
            </Link>
            {!creating && bases && bases.length > 0 && (
              <Button variant="secondary" size="sm" onClick={() => setCreating(true)}>
                <Plus size={16} strokeWidth={2} aria-hidden="true" />
                New
              </Button>
            )}
          </div>
        }
      >
        {error && (
          <p className="field__error mb-3" role="alert">
            {error}
          </p>
        )}
        {creating && (
          <Panel className="mb-3">
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void create();
              }}
            >
              <Field label="Name" className="flex-1">
                <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Pricing & policies" autoFocus />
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

        {bases === null ? (
          <p className="text-caption" style={{ color: 'var(--fg-muted)' }}>
            Loading knowledge bases…
          </p>
        ) : bases.length === 0 && !creating ? (
          <EmptyState
            icon={BookOpen}
            title="No knowledge bases yet"
            description="Add your FAQs, policies, price lists or documents so the agent answers from facts instead of guessing."
            action={
              <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
                <Plus size={16} strokeWidth={2} aria-hidden="true" />
                Create a knowledge base
              </Button>
            }
          />
        ) : (
          <div className="flex flex-col gap-3">
            {bases.map((kb) => (
              <Panel key={kb.kbId} flush>
                <div className="flex items-center gap-3 px-4 py-3">
                  <Switch
                    checked={attached.has(kb.kbId)}
                    onChange={(on) => toggle(kb.kbId, on)}
                    label={`Use ${kb.name} in this agent`}
                    size="sm"
                  />
                  <span className="min-w-0 flex-1 truncate text-nav font-medium" style={{ color: 'var(--fg-ink)' }}>
                    {kb.name}
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => setOpen(open === kb.kbId ? null : kb.kbId)}>
                    {open === kb.kbId ? 'Close' : 'Sources'}
                  </Button>
                </div>
                {open === kb.kbId && (
                  <div className="px-4 pb-4" style={{ borderTop: '1px solid var(--line-hairline)' }}>
                    <SourcesPanel kbId={kb.kbId} />
                  </div>
                )}
              </Panel>
            ))}
          </div>
        )}
      </Section>
    </div>
  );
}
