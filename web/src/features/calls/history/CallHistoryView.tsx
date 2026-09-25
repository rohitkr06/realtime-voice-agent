'use client';

import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useCallHistory } from './useCallHistory';
import { CallHistoryFiltersBar } from './components/CallHistoryFiltersBar';
import { CALL_TABLE_COLUMNS, CALL_TABLE_MIN_WIDTH } from './components/CallRow';
import {
  CallHistoryEmpty,
  CallHistoryError,
  CallHistorySkeleton,
  CallPagination,
  CallTable,
} from './components/CallTable';
import { DEFAULT_FILTERS } from './utils';

/* Column tracks and row pitch are this screen's own geometry, so they ride on
   the page root rather than the shared listing primitive. */
const LISTING_GEOMETRY = {
  '--page-max': '1280px',
  '--listing-columns': CALL_TABLE_COLUMNS,
  '--listing-min-width': CALL_TABLE_MIN_WIDTH,
  '--row-height': '62px',
  '--listing-gap': '12px',
} as React.CSSProperties;

export function CallHistoryView() {
  const {
    calls,
    total,
    rawCount,
    visibleCount,
    loading,
    error,
    page,
    totalPages,
    pageSize,
    updatePageSize,
    offset,
    filters,
    updateFilters,
    agents,
    selectedId,
    setSelectedId,
    refresh,
    goPrev,
    goNext,
    retry,
  } = useCallHistory();

  const clientFiltered = filters.query.trim() !== '' || filters.numberQuery.trim() !== '';

  const description = loading
    ? 'Loading calls…'
    : error
      ? 'Unable to load calls'
      : clientFiltered
        ? `${visibleCount} of ${rawCount} on this page · ${total} total`
        : `${total} ${total === 1 ? 'call' : 'calls'} total`;

  return (
    <div style={LISTING_GEOMETRY}>
      <header className="page__header">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="page__title">Call history</h1>
          <p className="page__meta m-0" role="status">
            {description}
          </p>
        </div>
        <Button
          variant="secondary"
          onClick={refresh}
          disabled={loading}
          aria-label="Refresh call list"
        >
          <RefreshCw size={14} strokeWidth={2} className={loading ? 'animate-spin' : undefined} />
          Refresh
        </Button>
      </header>

      <div className="page__body">
        <div className="flex flex-col gap-6">
          <CallHistoryFiltersBar
            filters={filters}
            agents={agents}
            onChange={updateFilters}
            onClear={() => updateFilters(DEFAULT_FILTERS)}
          />

          {loading ? (
            <CallHistorySkeleton />
          ) : error ? (
            <CallHistoryError message={error} onRetry={retry} />
          ) : calls.length === 0 ? (
            <CallHistoryEmpty
              footer={
                total > 0 ? (
                  <CallPagination
                    page={page}
                    totalPages={totalPages}
                    total={total}
                    pageSize={pageSize}
                    offset={offset}
                    onPrev={goPrev}
                    onNext={goNext}
                    onPageSizeChange={updatePageSize}
                  />
                ) : undefined
              }
            />
          ) : (
            <CallTable
              calls={calls}
              selectedId={selectedId}
              onSelect={setSelectedId}
              footer={
                <CallPagination
                  page={page}
                  totalPages={totalPages}
                  total={total}
                  pageSize={pageSize}
                  offset={offset}
                  onPrev={goPrev}
                  onNext={goNext}
                  onPageSizeChange={updatePageSize}
                />
              }
            />
          )}
        </div>
      </div>
    </div>
  );
}
