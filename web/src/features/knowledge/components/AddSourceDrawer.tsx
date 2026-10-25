'use client';

import { useEffect, useRef, useState } from 'react';
import { Drawer } from '@/components/ui/Drawer';
import { Input, Textarea } from '@/components/ui/Field';
import { addSource, uploadSource, type KnowledgeSource } from '@/lib/api/knowledge';
import { fileSize, fmt } from '../format';

export type SourceType = 'text' | 'faq' | 'web' | 'file';

export const SOURCE_TYPES: { type: SourceType; label: string; desc: string }[] = [
  { type: 'text', label: 'Text', desc: 'Paste a policy, script or price list.' },
  { type: 'faq', label: 'FAQ', desc: 'Question and answer pairs, matched closely.' },
  { type: 'web', label: 'Web page', desc: 'Fetch one public page as it is now.' },
  { type: 'file', label: 'File', desc: 'PDF, DOCX, TXT, CSV, MD or HTML up to 20 MB.' },
];

/** What the backend parses (knowledge/parse.ts parseKindFor) and its upload cap. */
const FILE_ACCEPT = '.pdf,.docx,.txt,.md,.markdown,.csv,.html,.htm';
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const URL_PATTERN = /^https?:\/\/[^\s.]+\.[^\s]+/;
const MIN_TEXT_CHARS = 20;

const TITLE_PLACEHOLDER: Record<SourceType, string> = {
  web: 'Defaults to the page address',
  text: 'e.g. Refund policy',
  faq: 'e.g. Booking questions',
  file: 'Defaults to the file name',
};

const MISSING: Record<SourceType, string> = {
  web: 'Add a page URL',
  text: `Add at least ${MIN_TEXT_CHARS} characters`,
  faq: 'Fill in one question and answer',
  file: 'Choose a file',
};

/** Add-source drawer: one form per type, Add source stays disabled until it's complete. */
export function AddSourceDrawer({
  open,
  initialType,
  kbId,
  kbName,
  onClose,
  onAdded,
}: {
  open: boolean;
  initialType: SourceType;
  kbId: string;
  kbName: string;
  onClose: () => void;
  onAdded: (source: KnowledgeSource) => void;
}) {
  const [type, setType] = useState<SourceType>(initialType);
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [content, setContent] = useState('');
  const [faqs, setFaqs] = useState([{ question: '', answer: '' }]);
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // Each opening starts clean, on the type it was opened for.
  useEffect(() => {
    if (!open) return;
    setType(initialType);
    setTitle('');
    setUrl('');
    setContent('');
    setFaqs([{ question: '', answer: '' }]);
    setFile(null);
    setError(null);
  }, [open, initialType]);

  const valid =
    type === 'web'
      ? URL_PATTERN.test(url)
      : type === 'text'
        ? content.trim().length >= MIN_TEXT_CHARS
        : type === 'faq'
          ? faqs.some((f) => f.question.trim() && f.answer.trim())
          : file !== null;
  const urlBad = type === 'web' && url !== '' && !valid;

  const pickFile = (picked: File | undefined) => {
    if (!picked) return;
    if (picked.size > MAX_FILE_BYTES) {
      setError('Files can be at most 20 MB.');
      return;
    }
    setError(null);
    setFile(picked);
  };

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const t = title.trim() || undefined;
      const source =
        type === 'file'
          ? await uploadSource(kbId, file!)
          : type === 'web'
            ? await addSource(kbId, { kind: 'url', title: t, url })
            : type === 'faq'
              ? await addSource(kbId, {
                  kind: 'faq',
                  title: t,
                  faqs: faqs.filter((f) => f.question.trim() && f.answer.trim()),
                })
              : await addSource(kbId, { kind: 'text', title: t, text: content });
      onAdded(source);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Add source"
      subtitle={`to ${kbName}`}
      width={460}
      footer={
        <>
          <span className="cf-hint mr-auto">{error ? '' : valid ? '' : MISSING[type]}</span>
          <button type="button" className="cf-secondary" style={{ fontSize: 13, padding: '8px 12px' }} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="cf-primary"
            disabled={!valid || busy}
            onClick={() => void submit()}
          >
            {busy ? 'Adding…' : 'Add source'}
          </button>
        </>
      }
    >
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="kb-tabs" role="group" aria-label="Source type">
          {SOURCE_TYPES.map((t) => (
            <button
              key={t.type}
              type="button"
              className="kb-tab"
              aria-pressed={type === t.type}
              onClick={() => {
                setType(t.type);
                setError(null);
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        {type === 'web' && (
          <div className="cf-field">
            <label className="cf-label" htmlFor="kb-url">
              Page URL
            </label>
            <Input
              id="kb-url"
              className="kb-mono"
              value={url}
              onChange={(e) => setUrl(e.target.value.trim())}
              placeholder="https://example.com/pricing"
              aria-invalid={urlBad || undefined}
              style={urlBad ? { borderColor: 'var(--bad)' } : undefined}
            />
            <span className={urlBad ? 'cf-error' : 'cf-hint'}>
              {urlBad
                ? 'Enter a full URL starting with https://'
                : 'Fetches this one page as it is now. Use Re-fetch later to pick up changes.'}
            </span>
          </div>
        )}

        {type === 'file' && (
          <div className="cf-field">
            <span className="cf-label">File</span>
            <input
              ref={fileInput}
              type="file"
              accept={FILE_ACCEPT}
              className="sr-only"
              tabIndex={-1}
              onChange={(e) => pickFile(e.target.files?.[0])}
            />
            {file ? (
              <div className="kb-file">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="kb-ellipsis text-[13px] font-medium" style={{ color: 'var(--tx)' }}>
                    {file.name}
                  </span>
                  <span className="text-[12px]" style={{ color: 'var(--mut)' }}>
                    {fileSize(file.size)}
                  </span>
                </span>
                <button
                  type="button"
                  className="cf-text-btn text-[12px] underline underline-offset-[3px]"
                  onClick={() => {
                    setFile(null);
                    fileInput.current?.click();
                  }}
                >
                  Replace
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="kb-drop"
                data-drag={dragging || undefined}
                onClick={() => fileInput.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  pickFile(e.dataTransfer.files?.[0]);
                }}
              >
                <span className="text-[13px] font-medium" style={{ color: 'var(--tx)' }}>
                  Drop a file or click to browse
                </span>
                <span className="text-[12px]" style={{ color: 'var(--mut)' }}>
                  PDF, DOCX, TXT, CSV, MD or HTML · up to 20 MB
                </span>
              </button>
            )}
          </div>
        )}

        {type === 'text' && (
          <div className="cf-field">
            <div className="flex items-baseline justify-between">
              <label className="cf-label" htmlFor="kb-content">
                Content
              </label>
              <span className="kb-mono text-[11px]" style={{ color: 'var(--faint)' }}>
                {fmt(content.length)} chars
              </span>
            </div>
            <Textarea
              id="kb-content"
              rows={10}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Paste a policy, price list or any text the agent should know."
              maxLength={100_000}
              style={{ minHeight: 200, resize: 'vertical' }}
            />
          </div>
        )}

        {type === 'faq' && (
          <div className="flex flex-col gap-2.5">
            <span className="cf-label">Questions and answers</span>
            {faqs.map((f, i) => (
              <div key={i} className="kb-faq">
                <div className="flex items-center justify-between">
                  <span className="kb-mono text-[11px] font-medium" style={{ color: 'var(--faint)' }}>
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  {faqs.length > 1 && (
                    <button
                      type="button"
                      className="cf-text-btn p-0 text-[12px]"
                      onClick={() => setFaqs(faqs.filter((_, j) => j !== i))}
                    >
                      Remove
                    </button>
                  )}
                </div>
                <Input
                  value={f.question}
                  maxLength={500}
                  aria-label={`Question ${i + 1}`}
                  placeholder="Question, e.g. Do you take walk-ins?"
                  onChange={(e) => setFaqs(faqs.map((x, j) => (j === i ? { ...x, question: e.target.value } : x)))}
                />
                <Textarea
                  rows={2}
                  value={f.answer}
                  maxLength={4000}
                  aria-label={`Answer ${i + 1}`}
                  placeholder="Answer as the agent should say it"
                  onChange={(e) => setFaqs(faqs.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)))}
                />
              </div>
            ))}
            <button
              type="button"
              className="cf-secondary self-start"
              onClick={() => setFaqs([...faqs, { question: '', answer: '' }])}
            >
              + Add question
            </button>
          </div>
        )}

        <div className="cf-field">
          <label className="cf-label" htmlFor="kb-title">
            Title <span className="cf-label__aside">optional</span>
          </label>
          <Input
            id="kb-title"
            value={title}
            maxLength={120}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={type === 'file' && file ? file.name : TITLE_PLACEHOLDER[type]}
          />
          <span className="cf-hint">Shown in call transcripts when the agent uses this source.</span>
        </div>

        {error && (
          <p className="cf-error m-0" role="alert">
            {error}
          </p>
        )}
      </form>
    </Drawer>
  );
}
