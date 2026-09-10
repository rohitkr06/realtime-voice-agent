'use client';

import { useState } from 'react';
import { Check, Copy, Download, Flag, Link2, StickyNote } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { PageHeader } from '@/components/layout/AppShell';
import { Badge } from '@/components/ui/Badge';
import { updateCallReview, type CallSummary } from '@/lib/api/calls';
import {
  formatDuration,
  formatTime,
  getAgentName,
  shortCallId,
  statusLabel,
  statusVariant,
} from '../utils';

export function CallDetailHeader({
  call,
  onReviewChange,
}: {
  call: CallSummary;
  /** Called after flag/note is saved, so the caller can refetch the record. */
  onReviewChange?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const agentName = getAgentName(call);

  const copyId = () => {
    void navigator.clipboard.writeText(call.callId);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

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
          {call.durationMs != null && (
            <>
              <span aria-hidden>·</span>
              <span>{formatDuration(call.durationMs)}</span>
            </>
          )}
          <span aria-hidden>·</span>
          <button
            type="button"
            onClick={copyId}
            className="inline-flex items-center gap-1 font-mono text-[var(--fg-body)] transition-colors duration-[120ms] hover:text-[var(--fg-ink)]"
            title="Copy call ID"
            aria-label="Copy call ID"
          >
            <span>{shortCallId(call.callId)}</span>
            {copied ? (
              <Check size={12} strokeWidth={2} style={{ color: 'var(--status-success)' }} />
            ) : (
              <Copy size={12} strokeWidth={2} style={{ color: 'var(--fg-muted)' }} />
            )}
          </button>
        </span>
      }
      actions={<CallActions call={call} onReviewChange={onReviewChange} />}
    />
  );
}

/**
 * What an operator does after reading the page (priority 4): flag it for a
 * teammate, leave a note, or hand someone a link/the audio. Re-running a turn
 * against a different model is out of scope for this pass — it triggers a
 * live, billed LLM call rather than a read of data that already exists, and
 * needs its own model-picker and cost-confirmation UI.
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
        onClick={() => void toggleFlag()}
        disabled={saving}
        className="btn btn--ghost btn--sm"
        aria-pressed={call.flagged ?? false}
        title={call.flagged ? 'Remove flag' : 'Flag for review'}
      >
        <Flag
          size={14}
          strokeWidth={2}
          aria-hidden="true"
          style={call.flagged ? { color: 'var(--status-warning)', fill: 'var(--status-warning)' } : undefined}
        />
        {call.flagged ? 'Flagged' : 'Flag'}
      </button>

      <button
        type="button"
        onClick={() => setNoteOpen((v) => !v)}
        className="btn btn--ghost btn--sm"
        aria-expanded={noteOpen}
        title="Add a note"
      >
        <StickyNote size={14} strokeWidth={2} aria-hidden="true" />
        Note{call.note ? ' ·' : ''}
      </button>

      {call.recordingUrl && (
        <a
          href={`/api/calls/${encodeURIComponent(call.callId)}/recording`}
          download={`${call.callId}.wav`}
          className="btn btn--ghost btn--sm"
          title="Download recording"
        >
          <Download size={14} strokeWidth={2} aria-hidden="true" />
          Download
        </a>
      )}

      <button type="button" onClick={copyLink} className="btn btn--ghost btn--sm" title="Copy link to this call">
        {linkCopied ? (
          <Check size={14} strokeWidth={2} style={{ color: 'var(--status-success)' }} />
        ) : (
          <Link2 size={14} strokeWidth={2} aria-hidden="true" />
        )}
        {linkCopied ? 'Copied' : 'Share'}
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
