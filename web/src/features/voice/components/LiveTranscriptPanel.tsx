'use client';

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, User, Wrench, ChevronDown, Pencil, AlertTriangle, Info } from 'lucide-react';
import type {
  LiveLine,
  LiveToolEvent,
  LiveLatencyEvent,
  LiveNotice,
} from '../hooks/useLiveTranscript';

interface LiveTranscriptPanelProps {
  lines: LiveLine[];
  ready: boolean;
  agentName?: string;
  /** Tool executions surfaced live, interleaved with turns by timestamp. */
  toolEvents?: LiveToolEvent[];
  /** Per-turn STT/LLM/TTS split, matched to agent lines in arrival order. */
  latencyEvents?: LiveLatencyEvent[];
  /** Timestamps where the system prompt was hot-swapped mid-session. */
  promptMarkers?: number[];
  /** Pipeline degradations (STT dropped, turn failed), interleaved by time. */
  notices?: LiveNotice[];
  /** Call start epoch ms — timestamps render relative to it (m:ss). */
  callStartMs?: number;
}

type TimelineItem =
  | { kind: 'msg'; ts: number; line: LiveLine; latency?: LiveLatencyEvent }
  | { kind: 'tool'; ts: number; ev: LiveToolEvent }
  | { kind: 'prompt'; ts: number }
  | { kind: 'notice'; ts: number; notice: LiveNotice };

/**
 * Full-height live-call transcript rail — Agent / Caller turns paired with the
 * orb. Separation is carried by hairlines and by three steps of neutral surface,
 * never by an accent edge: the orb is the product visual on this screen and the
 * rail beside it is chrome.
 */
// VoiceRoom re-renders on every audio-level tick (~20/sec) while a call is
// active; none of this panel's props are level-derived, so memoizing keeps
// its whole tree (motion wrappers, per-line SVGs) out of that reconciliation.
export const LiveTranscriptPanel = memo(function LiveTranscriptPanel({
  lines,
  ready,
  agentName = 'Agent',
  toolEvents = [],
  latencyEvents = [],
  promptMarkers = [],
  notices = [],
  callStartMs,
}: LiveTranscriptPanelProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const lastText = lines.at(-1)?.text ?? '';

  // Weave speech + tool executions + prompt markers into one time-ordered
  // stream so each appears exactly where it happened, between the turns
  // around it. A latency event has no shared key with its transcript line
  // (an interrupted turn produces a line but never a latency event, which
  // rules out simple position-matching), so each final agent line claims the
  // nearest not-yet-claimed latency event published shortly after it —
  // exact for the common case, and a line simply shows nothing if no event
  // lands close enough to trust the match.
  const items = useMemo<TimelineItem[]>(() => {
    const unclaimed = [...latencyEvents];
    const claim = (line: LiveLine): LiveLatencyEvent | undefined => {
      if (line.role !== 'assistant' || !line.isFinal) return undefined;
      let bestIdx = -1;
      let bestDelta = Infinity;
      unclaimed.forEach((ev, i) => {
        const delta = ev.timestamp - line.timestamp;
        if (delta >= -500 && delta < 8000 && delta < bestDelta) {
          bestDelta = delta;
          bestIdx = i;
        }
      });
      if (bestIdx === -1) return undefined;
      return unclaimed.splice(bestIdx, 1)[0];
    };

    const merged: TimelineItem[] = [
      ...lines.map((line) => ({ kind: 'msg' as const, ts: line.timestamp, line, latency: claim(line) })),
      ...toolEvents.map((ev) => ({ kind: 'tool' as const, ts: ev.timestamp, ev })),
      ...promptMarkers.map((ts) => ({ kind: 'prompt' as const, ts })),
      ...notices.map((notice) => ({ kind: 'notice' as const, ts: notice.timestamp, notice })),
    ];
    return merged.sort((a, b) => a.ts - b.ts);
  }, [lines, toolEvents, latencyEvents, promptMarkers, notices]);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [items.length, lastText]);

  return (
    <div
      ref={scrollerRef}
      className="h-full overflow-y-auto"
      style={{ scrollbarGutter: 'stable' }}
      aria-label="Live transcription"
    >
      {!ready || items.length === 0 ? (
        <EmptyState listening={ready} />
      ) : (
        <ul className="flex flex-col" style={{ gap: 'var(--space-2)' }}>
          {items.map((item) => {
            if (item.kind === 'msg') {
              return (
                <TranscriptLine
                  key={item.line.id}
                  line={item.line}
                  latency={item.latency}
                  agentName={agentName}
                  callStartMs={callStartMs}
                />
              );
            }
            if (item.kind === 'tool') {
              return <ToolRow key={item.ev.id} ev={item.ev} callStartMs={callStartMs} />;
            }
            if (item.kind === 'notice') {
              return (
                <NoticeRow key={item.notice.id} notice={item.notice} callStartMs={callStartMs} />
              );
            }
            return <PromptMarkerRow key={`prompt-${item.ts}`} ts={item.ts} callStartMs={callStartMs} />;
          })}
        </ul>
      )}
    </div>
  );
});

function EmptyState({ listening }: { listening: boolean }) {
  return (
    <div className="empty-state empty-state--bare">
      <p
        className="m-0"
        style={{
          maxWidth: 'var(--measure-prose)',
          fontSize: 'var(--text-body)',
          lineHeight: 'var(--leading-body)',
          color: 'var(--fg-muted)',
        }}
      >
        {listening
          ? 'Start talking — words appear as you speak.'
          : 'Connecting transcript…'}
      </p>
    </div>
  );
}

function TranscriptLine({
  line,
  latency,
  agentName,
  callStartMs,
}: {
  line: LiveLine;
  latency?: LiveLatencyEvent;
  agentName: string;
  callStartMs?: number;
}) {
  const isAgent = line.role === 'assistant';
  const label = isAgent ? agentName : 'Caller';

  return (
    <li className={`flex ${isAgent ? 'justify-start' : 'justify-end'}`}>
      <div
        className="relative max-w-[92%]"
        style={{
          padding: 'var(--space-2) var(--space-3)',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--line-hairline)',
          // Two neutral steps rather than two hues: the agent sits back into the
          // panel, the caller sits forward off it.
          background: isAgent ? 'var(--surface-recessed)' : 'var(--surface-selected)',
        }}
      >
        <div className="mb-1 flex items-center" style={{ gap: 'var(--space-1)' }}>
          {isAgent ? (
            <AudioLines size={14} strokeWidth={2} style={{ color: 'var(--fg-muted)' }} aria-hidden />
          ) : (
            <User size={14} strokeWidth={2} style={{ color: 'var(--fg-muted)' }} aria-hidden />
          )}
          <span
            style={{
              fontSize: 'var(--text-caption)',
              fontWeight: 'var(--weight-medium)',
              color: isAgent ? 'var(--fg-ink)' : 'var(--fg-body)',
            }}
          >
            {label}
          </span>
          <time
            className="num ml-auto"
            style={{ fontSize: 'var(--text-micro)', color: 'var(--fg-muted)' }}
            dateTime={new Date(line.timestamp).toISOString()}
          >
            {formatClock(line.timestamp, callStartMs)}
          </time>
        </div>
        <p
          className="m-0 whitespace-pre-wrap"
          style={{
            fontSize: 'var(--text-body)',
            lineHeight: 'var(--leading-body)',
            // An open utterance is still being revised by STT, so it reads back
            // a step until it commits.
            color: line.isFinal ? 'var(--fg-ink)' : 'var(--fg-body)',
          }}
        >
          {line.text}
          {!line.isFinal ? <Caret /> : null}
          {latency?.totalResponseLatencyMs != null && (
            <span
              className="num ml-2 align-middle text-micro"
              style={{ color: latency.totalResponseLatencyMs >= 1800 ? 'var(--status-warning)' : 'var(--fg-muted)' }}
              title={[
                latency.sttLatencyMs != null ? `STT ${latency.sttLatencyMs}ms` : null,
                latency.llmLatencyMs != null ? `LLM ${latency.llmLatencyMs}ms` : null,
                latency.ttsLatencyMs != null ? `TTS ${latency.ttsLatencyMs}ms` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            >
              {(latency.totalResponseLatencyMs / 1000).toFixed(1)}s
            </span>
          )}
        </p>
      </div>
    </li>
  );
}

/** Compact inline tool execution — status + latency, expandable for details. */
function ToolRow({ ev, callStartMs }: { ev: LiveToolEvent; callStartMs?: number }) {
  const [open, setOpen] = useState(false);
  const running = ev.status === 'running';
  const failed = ev.status === 'error';
  // A tool outcome is a status, which is the one thing besides the orb that
  // earns a hue. Everything else in this row is furniture.
  const tone = failed
    ? 'var(--status-error)'
    : running
      ? 'var(--fg-body)'
      : 'var(--status-success)';
  const expandable = ev.args !== undefined || ev.output !== undefined || ev.error != null;
  const status = running ? 'Running…' : failed ? 'Failed' : 'Completed';
  const caption = [status, ev.latencyMs != null ? `${ev.latencyMs}ms` : null]
    .filter(Boolean)
    .join(' · ');

  return (
    <li className="flex justify-center">
      <div
        className="w-full overflow-hidden"
        style={{
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--line-hairline)',
          background: 'var(--surface-recessed)',
        }}
      >
        <button
          type="button"
          onClick={() => expandable && setOpen((v) => !v)}
          className="focus-inset flex w-full items-center text-left"
          style={{
            gap: 'var(--space-2)',
            padding: 'var(--space-1) var(--space-3)',
            minHeight: 'var(--icon-button-size)',
            cursor: expandable ? 'pointer' : 'default',
          }}
          aria-expanded={expandable ? open : undefined}
        >
          <Wrench size={14} strokeWidth={2} style={{ color: 'var(--fg-muted)' }} aria-hidden />
          <span
            className="font-mono"
            style={{ fontSize: 'var(--text-caption)', color: 'var(--fg-ink)' }}
          >
            {ev.name}
          </span>
          <span
            className="min-w-0 flex-1 truncate"
            style={{
              fontSize: 'var(--text-micro)',
              color: failed ? tone : 'var(--fg-muted)',
            }}
          >
            {caption}
          </span>
          <time
            className="num"
            style={{ fontSize: 'var(--text-micro)', color: 'var(--fg-muted)' }}
          >
            {formatClock(ev.timestamp, callStartMs)}
          </time>
          {running ? (
            <span
              aria-hidden
              style={{
                width: 'var(--dot-size)',
                height: 'var(--dot-size)',
                flex: '0 0 auto',
                borderRadius: 'var(--radius-pill)',
                background: tone,
                animation: 'dotPulse 1.4s var(--ease-standard) infinite',
              }}
            />
          ) : expandable ? (
            <ChevronDown
              size={16}
              strokeWidth={2}
              className="transition-transform"
              style={{ color: 'var(--fg-muted)', transform: open ? 'rotate(180deg)' : 'none' }}
              aria-hidden
            />
          ) : null}
        </button>
        {open && expandable && (
          <div
            className="flex flex-col"
            style={{
              gap: 'var(--space-2)',
              padding: 'var(--space-2) var(--space-3)',
              borderTop: '1px solid var(--line-hairline)',
            }}
          >
            {ev.args !== undefined && <MiniJson label="Input" value={ev.args} />}
            {ev.output !== undefined && <MiniJson label="Output" value={ev.output} />}
            {ev.error != null && (
              <p
                className="m-0"
                style={{ fontSize: 'var(--text-caption)', color: 'var(--status-error)' }}
              >
                {ev.error}
              </p>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

/** A visible marker where the system prompt changed mid-session, so it's
 * clear which turns around it saw the old vs new instructions. */
/**
 * A pipeline degradation, inline where it happened. Like ToolRow, an outcome
 * is a status and so earns a hue; `info` (a recovery) stays furniture-grey
 * because nothing is wrong any more.
 */
function NoticeRow({ notice, callStartMs }: { notice: LiveNotice; callStartMs?: number }) {
  const bad = notice.severity !== 'info';
  const tone = notice.severity === 'fatal' ? 'var(--status-error)' : 'var(--status-warning)';
  const Icon = bad ? AlertTriangle : Info;

  return (
    <li className="flex justify-center">
      <div
        className="flex w-full items-start"
        style={{
          gap: 'var(--space-2)',
          padding: 'var(--space-1) var(--space-3)',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--line-hairline)',
          background: 'var(--surface-recessed)',
          borderLeft: bad ? `2px solid ${tone}` : '1px solid var(--line-hairline)',
        }}
        // Failures should interrupt a screen reader; a recovery should not.
        role={notice.severity === 'fatal' ? 'alert' : 'status'}
      >
        <Icon
          size={14}
          strokeWidth={2}
          aria-hidden
          className="flex-shrink-0"
          style={{ marginTop: 2, color: bad ? tone : 'var(--fg-muted)' }}
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span
            style={{
              fontSize: 'var(--text-overline)',
              fontWeight: 'var(--weight-medium)',
              letterSpacing: 'var(--tracking-overline)',
              textTransform: 'uppercase',
              color: bad ? tone : 'var(--fg-muted)',
            }}
          >
            {notice.source}
          </span>
          <span
            style={{
              fontSize: 'var(--text-caption)',
              lineHeight: 'var(--leading-body)',
              color: 'var(--fg-body)',
              overflowWrap: 'anywhere',
            }}
          >
            {notice.message}
          </span>
        </span>
        <time
          className="num flex-shrink-0 text-micro"
          style={{ color: 'var(--fg-muted)' }}
          dateTime={new Date(notice.timestamp).toISOString()}
        >
          {formatClock(notice.timestamp, callStartMs)}
        </time>
      </div>
    </li>
  );
}

function PromptMarkerRow({ ts, callStartMs }: { ts: number; callStartMs?: number }) {
  return (
    <li className="flex items-center" style={{ gap: 'var(--space-2)' }}>
      <span aria-hidden className="h-px flex-1" style={{ background: 'var(--line-hairline)' }} />
      <span className="flex items-center gap-1 text-micro" style={{ color: 'var(--fg-muted)' }}>
        <Pencil size={11} strokeWidth={2} aria-hidden />
        Prompt updated
        <time className="num" dateTime={new Date(ts).toISOString()}>
          {formatClock(ts, callStartMs)}
        </time>
      </span>
      <span aria-hidden className="h-px flex-1" style={{ background: 'var(--line-hairline)' }} />
    </li>
  );
}

function MiniJson({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="flex flex-col gap-1">
      <span
        style={{
          fontSize: 'var(--text-overline)',
          fontWeight: 'var(--weight-medium)',
          letterSpacing: 'var(--tracking-overline)',
          color: 'var(--fg-muted)',
        }}
      >
        {label}
      </span>
      <pre className="code-block" style={{ padding: 'var(--space-1) var(--space-2)' }}>
        {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

function Caret() {
  return (
    <span
      aria-hidden
      className="ml-0.5 inline-block align-[-0.1em]"
      style={{
        width: 2,
        height: '0.9em',
        background: 'var(--fg-ink)',
        animation: 'dotPulse 1.1s var(--ease-standard) infinite',
      }}
    />
  );
}

/** Call-relative elapsed offset (m:ss) when a start time is known, else clock. */
function formatClock(ts: number, startMs?: number): string {
  if (startMs && ts >= startMs) {
    const total = Math.floor((ts - startMs) / 1000);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }
  return new Date(ts).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}
