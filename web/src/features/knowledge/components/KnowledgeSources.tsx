'use client';

import { useCallback, useEffect, useState } from 'react';
import { FileText, Globe, ListChecks, Plus, Trash2, Type as TypeIcon } from 'lucide-react';
import { Field, Input, SegmentedControl, Textarea } from '@/components/ui/Field';
import { Button } from '@/components/ui/Button';
import {
  addSource,
  deleteSource,
  fetchSources,
  uploadSource,
  type KnowledgeSource,
} from '@/lib/api/knowledge';

const FILE_TYPES = '.pdf,.docx,.txt,.md,.csv,.html';
const KIND_ICON = { text: TypeIcon, faq: ListChecks, url: Globe, file: FileText } as const;

/**
 * One knowledge base's sources: the list with live status, and the form to
 * add more. Shared by the Knowledge Base page and the agent's Knowledge tab.
 * Changes save immediately (a source is processed as soon as it's added).
 */
export function SourcesPanel({ kbId }: { kbId: string }) {
  const [sources, setSources] = useState<KnowledgeSource[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    fetchSources(kbId)
      .then(setSources)
      .catch((err: Error) => setError(err.message));
  }, [kbId]);
  useEffect(reload, [reload]);

  // Poll while anything is still being processed.
  const processing = sources?.some((s) => s.status === 'processing');
  useEffect(() => {
    if (!processing) return;
    const id = setInterval(reload, 2000);
    return () => clearInterval(id);
  }, [processing, reload]);

  const remove = async (s: KnowledgeSource) => {
    try {
      await deleteSource(kbId, s.sourceId);
      setSources((prev) => (prev ?? []).filter((x) => x.sourceId !== s.sourceId));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="flex flex-col gap-4 pt-4">
      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}
      {sources && sources.length > 0 && (
        <ul className="flex flex-col">
          {sources.map((s, i) => {
            const Icon = KIND_ICON[s.kind];
            return (
              <li
                key={s.sourceId}
                className="flex items-center gap-3 py-2.5"
                style={{ borderTop: i > 0 ? '1px solid var(--line-hairline)' : undefined }}
              >
                <Icon size={15} strokeWidth={1.8} aria-hidden="true" style={{ color: 'var(--fg-muted)', flexShrink: 0 }} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-caption font-medium" style={{ color: 'var(--fg-ink)' }}>
                    {s.title}
                  </span>
                  <SourceStatus source={s} />
                </span>
                <Button variant="ghost" size="sm" onClick={() => void remove(s)} aria-label={`Remove ${s.title}`}>
                  <Trash2 size={14} strokeWidth={2} aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {sources && sources.length === 0 && (
        <p className="text-caption" style={{ color: 'var(--fg-muted)' }}>
          No sources yet. Add one below.
        </p>
      )}
      <AddSourceForm kbId={kbId} onAdded={(s) => setSources((prev) => [s, ...(prev ?? [])])} />
    </div>
  );
}

function SourceStatus({ source: s }: { source: KnowledgeSource }) {
  if (s.status === 'processing') {
    return (
      <span className="text-micro" style={{ color: 'var(--fg-muted)' }}>
        Processing…
      </span>
    );
  }
  if (s.status === 'failed') {
    return (
      <span className="text-micro" style={{ color: 'var(--status-error)' }}>
        Failed: {s.error ?? 'unknown error'}
      </span>
    );
  }
  return (
    <span className="num text-micro" style={{ color: 'var(--fg-muted)' }}>
      Ready · {s.chunkCount} {s.chunkCount === 1 ? 'passage' : 'passages'} · {s.charCount.toLocaleString()} characters
    </span>
  );
}

type AddKind = 'text' | 'faq' | 'url' | 'file';

function AddSourceForm({ kbId, onAdded }: { kbId: string; onAdded: (s: KnowledgeSource) => void }) {
  const [kind, setKind] = useState<AddKind>('text');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [faqs, setFaqs] = useState([{ question: '', answer: '' }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ready =
    kind === 'text'
      ? text.trim().length > 0
      : kind === 'url'
        ? /^https?:\/\/\S+$/.test(url.trim())
        : kind === 'file'
          ? file !== null
          : faqs.some((f) => f.question.trim() && f.answer.trim());

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const t = title.trim() || undefined;
      const source =
        kind === 'file'
          ? await uploadSource(kbId, file!)
          : kind === 'url'
            ? await addSource(kbId, { kind: 'url', title: t, url: url.trim() })
            : kind === 'faq'
              ? await addSource(kbId, {
                  kind: 'faq',
                  title: t,
                  faqs: faqs.filter((f) => f.question.trim() && f.answer.trim()),
                })
              : await addSource(kbId, { kind: 'text', title: t, text });
      onAdded(source);
      setTitle('');
      setText('');
      setUrl('');
      setFile(null);
      setFaqs([{ question: '', answer: '' }]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-md p-3" style={{ background: 'var(--surface-recessed)' }}>
      <SegmentedControl<AddKind>
        label="Source type"
        value={kind}
        onChange={setKind}
        options={[
          { value: 'text', label: 'Text' },
          { value: 'faq', label: 'FAQ' },
          { value: 'url', label: 'Web page' },
          { value: 'file', label: 'File' },
        ]}
      />

      {kind !== 'file' && (
        <Field label="Title" hint="Optional. Shown in the transcript when a passage from it is used.">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Refund policy" maxLength={120} />
        </Field>
      )}

      {kind === 'text' && (
        <Field label="Text" hint="Paste anything the agent should know. Markdown headings (# Title) help it keep context.">
          <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} maxLength={100_000} />
        </Field>
      )}

      {kind === 'url' && (
        <Field label="Page URL" hint="One page is fetched as it is now. Re-add it to refresh.">
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/pricing" />
        </Field>
      )}

      {kind === 'file' && (
        <Field label="File" hint="PDF, Word (.docx), text, Markdown, CSV or HTML, up to 20 MB. Scanned PDFs aren't supported yet.">
          <input
            type="file"
            accept={FILE_TYPES}
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="text-caption"
          />
        </Field>
      )}

      {kind === 'faq' && (
        <div className="flex flex-col gap-2">
          {faqs.map((f, i) => (
            <div key={i} className="flex flex-col gap-1.5">
              <Input
                value={f.question}
                placeholder="Question"
                aria-label={`Question ${i + 1}`}
                maxLength={500}
                onChange={(e) => setFaqs(faqs.map((x, j) => (j === i ? { ...x, question: e.target.value } : x)))}
              />
              <Textarea
                value={f.answer}
                placeholder="Answer"
                aria-label={`Answer ${i + 1}`}
                rows={2}
                maxLength={4000}
                onChange={(e) => setFaqs(faqs.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)))}
              />
            </div>
          ))}
          <div>
            <Button variant="ghost" size="sm" onClick={() => setFaqs([...faqs, { question: '', answer: '' }])}>
              <Plus size={14} strokeWidth={2} aria-hidden="true" />
              Add question
            </Button>
          </div>
        </div>
      )}

      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}
      <div>
        <Button variant="primary" size="sm" loading={busy} disabled={!ready} onClick={() => void submit()}>
          Add source
        </Button>
      </div>
    </div>
  );
}
