'use client';

import { useState } from 'react';
import { AlignLeft, File as FileIcon, Globe, MessageCircleQuestion, Trash2 } from 'lucide-react';
import type { KnowledgeSource } from '@/lib/api/knowledge';
import { sourceStatus, sourceSubtitle } from '../format';

const KIND_ICON = { text: AlignLeft, faq: MessageCircleQuestion, url: Globe, file: FileIcon } as const;

/**
 * One source: type tile, title, status · size · subtitle. Web pages get
 * Re-fetch (Retry when failed). Delete turns the row into an inline confirm.
 */
export function SourceRow({
  source: s,
  onRefetch,
  onRemove,
}: {
  source: KnowledgeSource;
  onRefetch: () => void;
  onRemove: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const Icon = KIND_ICON[s.kind];
  const { label, meta } = sourceStatus(s);

  if (confirming) {
    return (
      <div className="kb-src">
        <div className="kb-confirm" role="alertdialog" aria-label={`Remove ${s.title}`}>
          <span>
            Remove <strong className="font-semibold">{s.title}</strong>? Agents stop answering from it right away.
          </span>
          <div className="flex gap-1.5">
            <button type="button" className="kb-small-btn" onClick={() => setConfirming(false)} disabled={removing}>
              Cancel
            </button>
            <button
              type="button"
              className="kb-small-btn kb-small-btn--danger"
              disabled={removing}
              onClick={() => {
                setRemoving(true);
                void onRemove().finally(() => setRemoving(false));
              }}
            >
              {removing ? 'Removing…' : 'Remove'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="kb-src">
      <div className="kb-src__row">
        <span className="kb-src__icon" aria-hidden="true">
          <Icon size={16} strokeWidth={1.8} />
        </span>
        <div className="flex min-w-0 flex-col gap-[3px]">
          <span className="kb-src__title kb-ellipsis">{s.title}</span>
          <span className="kb-src__meta">
            <span className="kb-status" data-status={s.status}>
              {label}
            </span>
            <span className="kb-sep">·</span>
            <span>{meta}</span>
            <span className="kb-sep">·</span>
            <span className={`kb-src__sub kb-ellipsis ${s.kind === 'url' ? 'kb-mono' : ''}`}>{sourceSubtitle(s)}</span>
          </span>
        </div>
        <div className="flex items-center gap-1">
          {s.kind === 'url' && s.status !== 'processing' && (
            <button type="button" className="kb-small-btn" title="Fetch the page again" onClick={onRefetch}>
              {s.status === 'failed' ? 'Retry' : 'Re-fetch'}
            </button>
          )}
          <button type="button" className="kb-trash" aria-label={`Remove ${s.title}`} onClick={() => setConfirming(true)}>
            <Trash2 size={15} strokeWidth={1.8} />
          </button>
        </div>
      </div>
    </div>
  );
}
