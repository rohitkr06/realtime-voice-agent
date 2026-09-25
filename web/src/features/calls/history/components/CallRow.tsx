'use client';

import { Play, Pause } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { CallSummary } from '@/lib/api/calls';
import type { CallStatus } from '@/lib/types/call-log';
import { RowMenu } from '@/components/ui/RowMenu';
import { useToast } from '@/components/ui/Toast';
import {
  formatDateTime,
  formatDuration,
  getAgentLabel,
  getCallerPhone,
  getContactLabel,
  getDestinationPhone,
} from '../utils';

const PAUSE_OTHERS = 'call-history:pause-recordings';

function recordingSrc(callId: string): string {
  return `/api/calls/${encodeURIComponent(callId)}/recording`;
}

function fmtTime(s: number): string {
  if (!Number.isFinite(s) || s < 0) return '0:00';
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

/** In-flight reads neutral, not warning: in-flight is not a problem. */
function statusTag(status: CallStatus): string {
  if (status === 'completed') return 'tag tag--ok tag--strong';
  if (status === 'in_progress') return 'tag tag--strong';
  return 'tag tag--bad tag--strong';
}

function statusLabel(status: CallStatus, endedBy?: string): string {
  if (status === 'completed' && endedBy === 'agent') return 'Agent ended';
  if (status === 'completed') return 'Completed';
  if (status === 'in_progress') return 'In progress';
  return 'Error';
}

export function sentimentTag(sentiment: string): string {
  if (sentiment === 'positive') return 'tag tag--ok';
  if (sentiment === 'negative') return 'tag tag--bad';
  return 'tag';
}

/**
 * Where the call came in: the phone line when there is one (the number that
 * was called, else the caller's), otherwise the browser Voice Console. This
 * replaces the old Number column, which was empty for every Console call.
 */
export function callSource(call: CallSummary): string {
  return getDestinationPhone(call) ?? getCallerPhone(call) ?? 'Console';
}

/** Compact in-row player — never navigates away from Call History. */
function InlineRecordingPlayer({ callId }: { callId: string }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState(false);

  useEffect(() => {
    const onPauseOthers = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (id === callId) return;
      audioRef.current?.pause();
    };
    window.addEventListener(PAUSE_OTHERS, onPauseOthers);
    return () => window.removeEventListener(PAUSE_OTHERS, onPauseOthers);
  }, [callId]);

  const toggle = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const audio = audioRef.current;
    if (!audio || error) return;
    if (playing) {
      audio.pause();
      return;
    }
    window.dispatchEvent(new CustomEvent(PAUSE_OTHERS, { detail: callId }));
    void audio.play().catch(() => setError(true));
  };

  return (
    <div
      className="inline-flex min-w-0 items-center"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <audio
        ref={audioRef}
        src={recordingSrc(callId)}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrent(0);
        }}
        onTimeUpdate={() => setCurrent(audioRef.current?.currentTime ?? 0)}
        onDurationChange={() => {
          const d = audioRef.current?.duration ?? 0;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onLoadedMetadata={() => {
          const audio = audioRef.current;
          if (!audio) return;
          if (Number.isFinite(audio.duration) && audio.duration > 0) {
            setDuration(audio.duration);
          } else {
            audio.currentTime = 1e9;
          }
        }}
        onSeeked={() => {
          const audio = audioRef.current;
          if (!audio) return;
          if (Number.isFinite(audio.duration) && audio.duration > 0) {
            setDuration(audio.duration);
            if (audio.currentTime >= audio.duration - 0.1) {
              audio.currentTime = 0;
            }
          }
        }}
        onError={() => setError(true)}
      />

      <button
        type="button"
        onClick={toggle}
        disabled={error}
        aria-label={playing ? 'Pause recording' : 'Play recording'}
        data-playing={playing || undefined}
        className="rec-btn focus-inset"
      >
        <span className="rec-btn__disc" aria-hidden="true">
          {playing ? (
            <Pause size={11} strokeWidth={2.4} fill="currentColor" />
          ) : (
            <Play size={11} strokeWidth={2.2} style={{ marginLeft: 1 }} />
          )}
        </span>
        {error ? (
          <span style={{ color: 'var(--bad)' }}>Unavailable</span>
        ) : (
          <span className="flex min-w-0 flex-col items-start leading-tight">
            <span>{playing ? 'Playing' : 'Play'}</span>
            {duration > 0 && (
              <span className="font-mono text-[11px]" style={{ color: 'var(--faint)' }}>
                {playing || current > 0 ? `${fmtTime(current)} / ${fmtTime(duration)}` : fmtTime(duration)}
              </span>
            )}
          </span>
        )}
      </button>
    </div>
  );
}

function RowActions({ call }: { call: CallSummary }) {
  const router = useRouter();
  const { toast, showToast } = useToast();

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(call.callId);
      showToast('Call ID copied');
    } catch {
      showToast('Could not copy to the clipboard');
    }
  };

  return (
    <>
      <RowMenu
        label="Call actions"
        items={[
          {
            label: 'Open details',
            onSelect: () => router.push(`/calls/${encodeURIComponent(call.callId)}`),
          },
          { label: 'Copy call ID', onSelect: () => void copyId() },
        ]}
      />
      {toast}
    </>
  );
}

/**
 * Screen-local grid geometry:
 * Contact · Source · Agent · Date · Duration · Recording · Outcome · ⋯
 */
export const CALL_TABLE_COLUMNS =
  'minmax(200px, 2.4fr) 118px 100px 116px 72px 120px 160px 32px';

/* Column minimums + 7 × 12px gaps + 36px row padding. Must match the
   container-query bucket on the wrapper (data-fit="1040"). */
export const CALL_TABLE_MIN_WIDTH = '1040px';

export function CallTableHeader() {
  return (
    <div className="listing__head hidden md:grid" role="row">
      <span role="columnheader">Contact</span>
      <span role="columnheader">Source</span>
      <span role="columnheader">Agent</span>
      {/* The list is served sorted by createdAt desc; the arrow reports the
          active column rather than offering to change it. */}
      <span role="columnheader" aria-sort="descending" style={{ color: 'var(--tx)' }}>
        Date <span aria-hidden="true">↓</span>
      </span>
      <span role="columnheader" className="listing__right">
        Duration
      </span>
      <span role="columnheader">Recording</span>
      <span role="columnheader">Outcome</span>
      <span role="columnheader">
        <span className="sr-only">Actions</span>
      </span>
    </div>
  );
}

export function CallRow({
  call,
  selected,
  onSelect,
}: {
  call: CallSummary;
  selected: boolean;
  onSelect: () => void;
}) {
  const router = useRouter();
  const contact = getContactLabel(call);
  const source = callSource(call);
  const agent = getAgentLabel(call);
  const { date, time } = formatDateTime(call.createdAt);
  const sentiment = call.analysis?.sentiment;
  const hasRecording = Boolean(call.recordingUrl);
  const href = `/calls/${encodeURIComponent(call.callId)}`;

  const openDetail = () => {
    onSelect();
    router.push(href);
  };

  return (
    <div
      role="link"
      tabIndex={0}
      onClick={openDetail}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openDetail();
        }
      }}
      className="focus-inset cursor-pointer"
      aria-current={selected ? 'true' : undefined}
    >
      <div className="listing__row hidden md:grid" role="row" data-selected={selected || undefined}>
        <span className="flex min-w-0 flex-col gap-[3px]" role="cell">
          <span className="truncate font-mono text-[13px] font-medium" style={{ color: 'var(--tx)' }}>
            {contact}
          </span>
          {call.analysis?.summary ? (
            <span className="truncate text-[13px]" style={{ color: 'var(--mut)' }}>
              {call.analysis.summary}
            </span>
          ) : null}
        </span>

        <span className={`truncate ${source === 'Console' ? '' : 'font-mono'}`} role="cell" title={source}>
          {source}
        </span>

        <span className="truncate" role="cell" title={agent}>
          {agent}
        </span>

        <span className="flex flex-col gap-0.5" role="cell">
          <span style={{ color: 'var(--tx)' }}>{date}</span>
          <span className="text-[12px]" style={{ color: 'var(--mut)' }}>
            {time}
          </span>
        </span>

        <span className="listing__right font-mono" role="cell">
          {formatDuration(call.durationMs)}
        </span>

        <span className="flex min-w-0 items-center" role="cell">
          {hasRecording ? (
            <InlineRecordingPlayer callId={call.callId} />
          ) : (
            <span style={{ color: 'var(--faint)' }}>—</span>
          )}
        </span>

        <span className="flex min-w-0 flex-wrap items-center gap-1.5" role="cell">
          <span className={statusTag(call.status)}>{statusLabel(call.status, call.endedBy)}</span>
          {sentiment ? <span className={`${sentimentTag(sentiment)} capitalize`}>{sentiment}</span> : null}
        </span>

        <span role="cell" onClick={(e) => e.stopPropagation()}>
          <RowActions call={call} />
        </span>
      </div>

      <div
        className="flex flex-col gap-2 px-4 py-3 transition-colors duration-[120ms] hover:bg-[var(--hov)] md:hidden"
        style={{
          borderBottom: '1px solid var(--line)',
          ...(selected ? { background: 'var(--sel)' } : {}),
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate font-mono text-[13px] font-medium" style={{ color: 'var(--tx)' }}>
              {contact}
            </p>
            <p className="truncate text-[13px]" style={{ color: 'var(--mut)' }}>
              {source} · {agent}
            </p>
          </div>
          <span className={statusTag(call.status)}>{statusLabel(call.status, call.endedBy)}</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]" style={{ color: 'var(--tx2)' }}>
          <span>
            {date} · {time}
          </span>
          <span className="font-mono">{formatDuration(call.durationMs)}</span>
          {hasRecording ? <InlineRecordingPlayer callId={call.callId} /> : null}
        </div>
      </div>
    </div>
  );
}
