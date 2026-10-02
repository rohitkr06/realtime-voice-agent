'use client';

import type { ReactNode } from 'react';
import { Clock, AlertCircle } from 'lucide-react';
import type { CallSummary } from '@/lib/api/calls';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Field';
import { CallRow, CallTableHeader } from './CallRow';
import type { PageSizeOption } from '../useCallHistory';

const PAGE_SIZE_OPTIONS: PageSizeOption[] = [10, 25, 50, 100];

const SKELETON_ROWS = 5;

export function CallTable({
  calls,
  selectedId,
  onSelect,
  footer,
}: {
  calls: CallSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Pagination, rendered inside the card under the last row. */
  footer?: ReactNode;
}) {
  return (
    <div className="listing-scroll" data-fit="1040">
      <div className="listing" role="table" aria-label="Call history">
        <CallTableHeader />
        <div role="rowgroup">
          {calls.map((call) => (
            <CallRow
              key={call.callId}
              call={call}
              selected={selectedId === call.callId}
              onSelect={() => onSelect(call.callId)}
            />
          ))}
        </div>
      </div>
      {footer && <div className="listing__foot">{footer}</div>}
    </div>
  );
}

export function CallHistoryEmpty({ footer }: { footer?: ReactNode }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="empty-state" aria-live="polite">
        <span className="empty-state__tile" aria-hidden="true">
          <Clock size={19} strokeWidth={1.7} />
        </span>
        <h2 className="empty-state__title">No calls match these filters</h2>
        <p className="empty-state__body">
          Try clearing search or widening the date range. New voice sessions appear here when they
          complete.
        </p>
      </div>
      {/* Search and the Number filter only narrow the current page, so the
          other pages can still hold matches — keep paging reachable. */}
      {footer && <div className="listing__foot rounded-xl border" style={{ borderColor: 'var(--line)' }}>{footer}</div>}
    </div>
  );
}

export function CallHistoryError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="empty-state">
      <span className="empty-state__tile" aria-hidden="true">
        <AlertCircle size={19} strokeWidth={1.7} style={{ color: 'var(--bad)' }} />
      </span>
      <h2 className="empty-state__title">Could not load call history</h2>
      <p className="empty-state__body">{message}</p>
      <div className="empty-state__actions">
        <Button variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      </div>
    </div>
  );
}

/* Bars at row height, no shimmer. The header stays live. */
export function CallHistorySkeleton() {
  return (
    <div className="listing-scroll" data-fit="1040">
      <div className="listing" aria-busy="true" aria-label="Loading calls">
        <CallTableHeader />
        <div className="flex flex-col">
          {[...Array(SKELETON_ROWS)].map((_, i) => (
            <div key={i} className="flex items-center px-5" style={{ height: 'var(--row-height)' }}>
              <div className="w-full" style={{ height: 32, background: 'var(--hov)', borderRadius: 8 }} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function CallPagination({
  page,
  totalPages,
  total,
  pageSize,
  offset,
  onPrev,
  onNext,
  onPageSizeChange,
}: {
  page: number;
  totalPages: number;
  total: number;
  pageSize: PageSizeOption;
  offset: number;
  onPrev: () => void;
  onNext: () => void;
  onPageSizeChange: (size: PageSizeOption) => void;
}) {
  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(offset + pageSize, total);
  const atStart = offset === 0;
  const atEnd = offset + pageSize >= total;

  return (
    <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2">
      <span className="tabular-nums">
        {total === 0 ? 'No results' : `${from}–${to} of ${total}`}
        {totalPages > 1 ? ` · Page ${page} of ${totalPages}` : null}
      </span>

      <span className="flex items-center gap-2">
        <span className="whitespace-nowrap" aria-hidden="true">
          Rows per page
        </span>
        <Select
          aria-label="Rows per page"
          value={String(pageSize)}
          onChange={(e) => onPageSizeChange(Number(e.target.value) as PageSizeOption)}
          style={{ height: 32, width: 'auto', minWidth: 72, fontSize: 13, borderRadius: 7 }}
        >
          {PAGE_SIZE_OPTIONS.map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </Select>
      </span>

      <div className="ml-auto flex gap-1.5">
        <button type="button" className="page-btn" disabled={atStart} onClick={onPrev}>
          Previous
        </button>
        <button type="button" className="page-btn" disabled={atEnd} onClick={onNext}>
          Next
        </button>
      </div>
    </div>
  );
}
