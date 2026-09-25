'use client';

import { useRef } from 'react';
import type { Agent } from '@/lib/api/agents';
import type { CallStatus } from '@/lib/types/call-log';
import { useSlashFocus } from '@/components/ui/useSlashFocus';
import { DEFAULT_FILTERS, type CallHistoryFilters, type DateRangePreset } from '../utils';
import { FilterSelect } from './FilterSelect';
import { SearchInput } from './SearchInput';

export function CallHistoryFiltersBar({
  filters,
  agents,
  onChange,
  onClear,
}: {
  filters: CallHistoryFilters;
  agents: Agent[];
  onChange: (patch: Partial<CallHistoryFilters>) => void;
  onClear: () => void;
}) {
  const searchRef = useRef<HTMLInputElement>(null);
  useSlashFocus(searchRef);

  const active =
    filters.query.trim() !== DEFAULT_FILTERS.query ||
    filters.datePreset !== DEFAULT_FILTERS.datePreset ||
    filters.agentId !== DEFAULT_FILTERS.agentId ||
    filters.numberQuery.trim() !== DEFAULT_FILTERS.numberQuery ||
    filters.status !== DEFAULT_FILTERS.status;

  return (
    <div className="flex flex-col gap-3">
      <div className="page-toolbar" style={{ gap: 10 }}>
        <SearchInput
          ref={searchRef}
          value={filters.query}
          onChange={(query) => onChange({ query })}
          placeholder="Search summaries or contacts"
        />

        <FilterSelect
          aria-label="Time range"
          value={filters.datePreset}
          onChange={(e) => onChange({ datePreset: e.target.value as DateRangePreset })}
        >
          <option value="all">All time</option>
          <option value="today">Today</option>
          <option value="7d">Last 7 days</option>
          <option value="30d">Last 30 days</option>
          <option value="custom">Custom range</option>
        </FilterSelect>

        <FilterSelect
          aria-label="Agent"
          value={filters.agentId}
          onChange={(e) => onChange({ agentId: e.target.value })}
        >
          <option value="">All agents</option>
          {agents.map((a) => (
            <option key={a.agentId} value={a.agentId}>
              {a.name}
            </option>
          ))}
        </FilterSelect>

        <FilterSelect
          aria-label="Outcome"
          value={filters.status}
          onChange={(e) => onChange({ status: e.target.value as '' | CallStatus })}
        >
          <option value="">All outcomes</option>
          <option value="completed">Completed</option>
          <option value="in_progress">In progress</option>
          <option value="error">Error</option>
        </FilterSelect>

        <input
          type="search"
          value={filters.numberQuery}
          onChange={(e) => onChange({ numberQuery: e.target.value })}
          placeholder="Number"
          aria-label="Filter by phone number"
          className="input font-mono"
          style={{ width: 150 }}
        />

        {active && (
          <button type="button" className="text-btn" onClick={onClear}>
            Clear filters
          </button>
        )}
      </div>

      {filters.datePreset === 'custom' && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-[13px]" style={{ color: 'var(--mut)' }}>
            From
            <input
              type="date"
              value={filters.customFrom ?? ''}
              onChange={(e) => onChange({ customFrom: e.target.value })}
              className="input"
              style={{ width: 'auto' }}
            />
          </label>
          <label className="flex items-center gap-2 text-[13px]" style={{ color: 'var(--mut)' }}>
            To
            <input
              type="date"
              value={filters.customTo ?? ''}
              onChange={(e) => onChange({ customTo: e.target.value })}
              className="input"
              style={{ width: 'auto' }}
            />
          </label>
        </div>
      )}
    </div>
  );
}
