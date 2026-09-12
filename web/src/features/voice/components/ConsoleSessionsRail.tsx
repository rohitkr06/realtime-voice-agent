'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { fetchCalls, type CallSummary } from '@/lib/api/calls';
import { formatDuration, formatTime, formatUsd } from '@/features/calls/detail/utils';

/**
 * The right rail before a session exists: explains what will show up here
 * rather than rendering an empty list or a row of zeroed metrics — priming
 * the reader for what's coming beats a blank box.
 */
export function NoAgentSessionsRail() {
  return (
    <p className="text-body leading-body" style={{ color: 'var(--fg-muted)' }}>
      Create an agent to see transcripts here.
    </p>
  );
}

export function FirstRunSessionsRail() {
  return (
    <p className="text-body leading-body" style={{ color: 'var(--fg-muted)' }}>
      You haven&apos;t talked to this agent yet. Start a session and turns will stream in here with
      per-turn latency.
    </p>
  );
}

/** Last 3 sessions for the selected agent, each linking to its call detail. */
export function RecentSessionsRail({
  agentId,
  onLoaded,
}: {
  agentId: string;
  /** Reports the fetched list up so the stage can tell "never used" from "has history" too. */
  onLoaded?: (calls: CallSummary[]) => void;
}) {
  const [calls, setCalls] = useState<CallSummary[] | null>(null);

  useEffect(() => {
    let live = true;
    setCalls(null);
    void fetchCalls({ agentId, limit: 3, sortBy: 'createdAt', order: 'desc' })
      .then((res) => {
        if (!live) return;
        setCalls(res.calls);
        onLoaded?.(res.calls);
      })
      .catch(() => {
        if (live) setCalls([]);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId]);

  if (calls === null) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading recent sessions">
        {[...Array(3)].map((_, i) => (
          <div key={i} className="rounded-md" style={{ height: 54, background: 'var(--surface-hover)' }} />
        ))}
      </div>
    );
  }

  if (calls.length === 0) {
    return <FirstRunSessionsRail />;
  }

  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-2">
        {calls.map((call) => {
          const endedEarly = call.status === 'error' || call.endedBy === 'timeout';
          return (
            <li key={call.callId}>
              <Link
                href={`/calls/${call.callId}`}
                className="focus-inset flex flex-col gap-1 rounded-md px-3 py-2 transition-colors duration-[120ms] hover:bg-[var(--surface-hover)]"
                style={{ border: '1px solid var(--line-hairline)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-caption font-medium" style={{ color: 'var(--fg-ink)' }}>
                    {formatTime(call.createdAt)}
                  </span>
                  {endedEarly && <span className="badge">Ended early</span>}
                </div>
                <span className="num text-micro" style={{ color: 'var(--fg-muted)' }}>
                  {call.durationMs != null ? formatDuration(call.durationMs) : '—'} · {call.turnCount}{' '}
                  {call.turnCount === 1 ? 'turn' : 'turns'} · {call.cost ? formatUsd(call.cost.totalUsd) : '—'}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <Link
        href="/calls"
        className="focus-inset self-start text-caption font-medium transition-colors duration-[120ms] hover:text-[var(--fg-ink)]"
        style={{ color: 'var(--fg-body)' }}
      >
        View all in Calls →
      </Link>
    </div>
  );
}
