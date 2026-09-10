'use client';

import { useState } from 'react';
import { Check, Copy, Download, Flag, Link2, StickyNote } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { PageHeader } from '@/components/layout/AppShell';
import { Badge } from '@/components/ui/Badge';
import { updateCallReview, type CallSummary } from '@/lib/api/calls';
import { formatTime, getAgentName, shortCallId, statusLabel, statusVariant } from '../utils';

export function CallDetailHeader({
  call,
  onReviewChange,
}: {
  call: CallSummary;
  /** Called after flag/note is saved, so the caller can refetch the record. */
  onReviewChange?: () => void;
}) {
  const agentName = getAgentName(call);
  const direction = directionLabel(call.metadata);

  return (
    <PageHeader
      compact
      breadcrumb={[
        { label: 'Call History', href: '/calls' },
        { label: shortCallId(call.callId) },
      ]}
      title={
        <span className="inline-flex flex-wrap items-center gap-2">
          <span>{agentName}</span>
          <Badge variant={statusVariant(call.status)}>
            {statusLabel(call.status, call.endedBy)}
          </Badge>
          {call.flagged && <Badge variant="warning">Flagged</Badge>}
        </span>
      }
      description={
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <span>{formatTime(call.createdAt)}</span>
          {direction && (
            <>
              <span aria-hidden>·</span>
              <span>{direction}</span>
            </>
          )}
          <span aria-hidden>·</span>
          <span className="font-mono text-[var(--fg-body)]">{call.callId}</span>
        </span>
      }
      actions={<CallActions call={call} onReviewChange={onReviewChange} />}
    />
  );
}

function directionLabel(metadata?: Record<string, string | number | boolean>): string | null {
  const direction = metadata?.direction;
  const channel = metadata?.channel;
  if (typeof direction !== 'string') return null;
  const label = direction[0].toUpperCase() + direction.slice(1);
  return typeof channel === 'string' ? `${label} · ${channel}` : label;
}

/**
 * What an operator does after reading the page (priority 4): copy the ID,
 * pull the recording, flag it for a teammate — the three actions that carry
 * visual weight here, matching the target layout. Note and Share are real
 * but secondary, so they sit as small muted icon buttons rather than
 * competing with the three primary ones. Re-running a turn against a
 * different model is out of scope for this pass — it triggers a live,
 * billed LLM call rather than a read of data that already exists, and needs
 * its own model-picker and cost-confirmation UI.
 */
function CallActions({
  call,
  onReviewChange,
}: {
  call: CallSummary;
  onReviewChange?: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState(call.note ?? '');
  const [idCopied, setIdCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  const toggleFlag = async () => {
    setSaving(true);
    try {
      await updateCallReview(call.callId, { flagged: !call.flagged });
      onReviewChange?.();
    } finally {
      setSaving(false);
    }
  };

  const saveNote = async () => {
    setSaving(true);
    try {
      await updateCallReview(call.callId, { note: noteDraft.trim() });
      onReviewChange?.();
      setNoteOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const copyId = () => {
    void navigator.clipboard.writeText(call.callId);
    setIdCopied(true);
    setTimeout(() => setIdCopied(false), 1500);
  };

  const copyLink = () => {
    const url = `${window.location.origin}/calls/${call.callId}`;
    void navigator.clipboard.writeText(url);
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 1500);
  };

  return (
    <div className="relative flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => setNoteOpen((v) => !v)}
        className="icon-btn focus-inset"
        aria-expanded={noteOpen}
        aria-label="Add a note"
        title="Add a note"
      >
        <StickyNote
          size={15}
          strokeWidth={2}
          aria-hidden="true"
          style={call.note ? { color: 'var(--fg-ink)' } : undefined}
        />
      </button>

      <button type="button" onClick={copyLink} className="icon-btn focus-inset" aria-label="Copy link to this call" title="Copy link to this call">
        {linkCopied ? (
          <Check size={15} strokeWidth={2} style={{ color: 'var(--status-success)' }} />
        ) : (
          <Link2 size={15} strokeWidth={2} aria-hidden="true" />
        )}
      </button>

      <span aria-hidden className="mx-0.5 h-5 w-px" style={{ background: 'var(--line-hairline)' }} />

      <button type="button" onClick={copyId} className="btn btn--secondary btn--sm">
        {idCopied ? (
          <Check size={14} strokeWidth={2} style={{ color: 'var(--status-success)' }} />
        ) : (
          <Copy size={14} strokeWidth={2} aria-hidden="true" />
        )}
        {idCopied ? 'Copied' : 'Copy ID'}
      </button>

      {call.recordingUrl && (
        <a
          href={`/api/calls/${encodeURIComponent(call.callId)}/recording`}
          download={`${call.callId}.wav`}
          className="btn btn--secondary btn--sm"
        >
          <Download size={14} strokeWidth={2} aria-hidden="true" />
          Download audio
        </a>
      )}

      <button
        type="button"
        onClick={() => void toggleFlag()}
        disabled={saving}
        className={call.flagged ? 'btn btn--primary btn--sm' : 'btn btn--secondary btn--sm'}
        aria-pressed={call.flagged ?? false}
        title={call.flagged ? 'Remove flag' : 'Flag for review'}
      >
        <Flag size={14} strokeWidth={2} aria-hidden="true" />
        {call.flagged ? 'Flagged' : 'Flag call'}
      </button>

      <AnimatePresence>
        {noteOpen && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="absolute right-0 top-full z-10 mt-2 w-72 rounded-md p-3"
            style={{
              background: 'var(--surface-card)',
              border: '1px solid var(--line-hairline)',
              boxShadow: 'var(--shadow-md, 0 8px 24px rgba(0,0,0,0.12))',
            }}
          >
            <textarea
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="Add a note for this call…"
              rows={3}
              autoFocus
              className="input w-full resize-none"
            />
            <div className="mt-2 flex items-center justify-end gap-2">
              <button type="button" onClick={() => setNoteOpen(false)} className="btn btn--ghost btn--sm">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void saveNote()}
                disabled={saving}
                className="btn btn--primary btn--sm"
              >
                {saving ? 'Saving…' : 'Save note'}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
