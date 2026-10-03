'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Panel } from '@/components/ui/Section';
import type { CallAnalysis } from '@/lib/api/calls';

const SENTIMENT_LABEL: Record<NonNullable<CallAnalysis['sentiment']>, string> = {
  positive: 'Positive',
  negative: 'Negative',
  neutral: 'Neutral',
};

/**
 * The call's one AI-generated sentence, full width above the transcript and
 * inspector — this is what lets the page answer "was this call fine?"
 * without reading the transcript. A neutral tag names the sentiment; the
 * text itself stays ink, since the sentiment is metadata about the summary,
 * not a status the summary panel itself is in.
 */
export function CallOverview({ analysis }: { analysis: CallAnalysis }) {
  const [copied, setCopied] = useState(false);
  const sentimentLabel = analysis.sentiment ? SENTIMENT_LABEL[analysis.sentiment] : null;
  const hasSummary = Boolean(analysis.summary?.trim());
  const fields = Object.entries(analysis.fields ?? {});

  if (!hasSummary && !sentimentLabel && fields.length === 0) return null;

  const copySummary = () => {
    if (!analysis.summary) return;
    void navigator.clipboard.writeText(analysis.summary);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Panel className="flex flex-none flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-overline" style={{ color: 'var(--fg-muted)', letterSpacing: '0.04em' }}>
          Summary
        </span>
        <div className="flex items-center gap-2">
          {sentimentLabel && <span className="badge">{sentimentLabel} sentiment</span>}
          {hasSummary && (
            <button
              type="button"
              onClick={copySummary}
              className="btn btn--ghost btn--sm"
              aria-label={copied ? 'Summary copied' : 'Copy summary'}
            >
              {copied ? (
                <Check size={14} strokeWidth={2} aria-hidden="true" style={{ color: 'var(--status-success)' }} />
              ) : (
                <Copy size={14} strokeWidth={2} aria-hidden="true" />
              )}
              {copied ? 'Copied' : 'Copy'}
            </button>
          )}
        </div>
      </div>
      {hasSummary && (
        <p className="text-body leading-body text-pretty" style={{ color: 'var(--fg-strong)' }}>
          {analysis.summary}
        </p>
      )}
      {fields.length > 0 && (
        <dl
          className="grid gap-x-6 gap-y-2 pt-3 sm:grid-cols-2"
          style={{ borderTop: '1px solid var(--line-hairline)' }}
        >
          {fields.map(([name, value]) => (
            <div key={name} className="flex min-w-0 items-baseline justify-between gap-3">
              <dt className="truncate font-mono text-caption" style={{ color: 'var(--fg-muted)' }}>
                {name}
              </dt>
              <dd
                className="m-0 text-right text-caption"
                style={{ color: value === null ? 'var(--fg-muted)' : 'var(--fg-strong)' }}
              >
                {formatFieldValue(value)}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </Panel>
  );
}

function formatFieldValue(value: string | number | boolean | null): string {
  if (value === null) return 'Not mentioned';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}
