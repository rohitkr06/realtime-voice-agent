'use client';

import { useEffect, useRef, useState } from 'react';
import {
  RoomAudioRenderer,
  useLocalParticipant,
  useVoiceAssistant,
} from '@livekit/components-react';
import type { LocalAudioTrack, RemoteAudioTrack } from 'livekit-client';
import { motion } from 'motion/react';
import { Pencil, Send, Type, X } from 'lucide-react';
import type { Agent } from '@/lib/api/agents';
import { formatUsd } from '@/features/calls/detail/utils';
import { useAgentVoiceState } from '../hooks/useAgentVoiceState';
import { useAudioLevel } from '../hooks/useAudioLevel';
import { useLiveTranscript } from '../hooks/useLiveTranscript';
import type { LiveLine, LiveLatencyEvent } from '../hooks/useLiveTranscript';
import { ParticleOrb } from './ParticleOrb';
import { StatusIndicator } from './StatusIndicator';
import { AudioControls } from './AudioControls';
import { LiveTranscriptPanel } from './LiveTranscriptPanel';
import { ConsoleRail } from './ConsoleRail';

const ENTER_EASE = [0.22, 1, 0.36, 1] as const;

/** What VoiceExperience needs to render the transient "Ended" screen once
 *  this component unmounts and its live hooks go away with it. */
export interface EndedSummary {
  callId: string;
  turnCount: number;
  elapsedSec: number;
  medianLatencyMs: number | null;
  costUsd: number | null;
  lines: LiveLine[];
}

interface VoiceRoomProps {
  agent?: Agent | null;
  callId: string;
  onDisconnect: () => void;
  onReconnect: () => void;
  onInterrupt: () => Promise<boolean>;
  onSendText: (text: string) => Promise<void>;
  onEditPrompt: (prompt: string) => Promise<void>;
  /** Captures a snapshot right before End session tears the room down. */
  onEnded: (summary: EndedSummary) => void;
  /** The agent's reason for ending the call (a fatal notice), kept for the
   *  error screen: this component unmounts as soon as the room disconnects. */
  onFatal?: (message: string) => void;
  /** The agent hung up on purpose (end_call, silence). The summary has
   *  already gone to onEnded; the coming disconnect is not an error. */
  onAgentHangUp?: () => void;
}

/**
 * Rendered INSIDE the LiveKit RoomContext. A bounded "call stage" (orb +
 * status + control dock) paired with the right rail (live metrics + live
 * transcript). Identity chrome (agent name, provider chips) lives one level
 * up in the persistent top bar, so this only owns what's genuinely live.
 */
export function VoiceRoom({
  agent,
  callId,
  onDisconnect,
  onReconnect,
  onInterrupt,
  onSendText,
  onEditPrompt,
  onEnded,
  onFatal,
  onAgentHangUp,
}: VoiceRoomProps) {
  const liveState = useAgentVoiceState();
  const { audioTrack } = useVoiceAssistant();
  const { localParticipant, microphoneTrack, isMicrophoneEnabled } = useLocalParticipant();
  const { lines, ready, toolEvents, latencyEvents, promptMarkers, notices, interrupted, agentEnded } =
    useLiveTranscript(callId, isMicrophoneEnabled);

  // The newest notice, unless it has already been cleared by a recovery
  // ('info'). This is what makes a mid-call STT drop visible: the agent state
  // stays 'listening' the whole time it is reconnecting, so without this the
  // orb looks perfectly healthy while nothing is being heard.
  const activeFault = notices.at(-1)?.severity === 'info' ? undefined : notices.at(-1);
  const fatalMessage = activeFault?.severity === 'fatal' ? activeFault.message : undefined;
  useEffect(() => {
    if (fatalMessage) onFatal?.(fatalMessage);
  }, [fatalMessage, onFatal]);

  // A server barge signal briefly overrides the LiveKit-derived state so the
  // caller sees an explicit "Interrupted" flash before it settles to listening.
  // A fatal fault outranks both — the call is over and the orb should say so.
  const voiceState =
    activeFault?.severity === 'fatal'
      ? 'error'
      : interrupted && (liveState === 'listening' || liveState === 'speaking')
        ? 'interrupted'
        : liveState;

  const [callStart] = useState(() => Date.now());
  const elapsedSec = useElapsedSeconds(callStart);

  const isSpeaking = voiceState === 'speaking';
  const agentTrack = audioTrack?.publication?.track as RemoteAudioTrack | undefined;
  const micTrack = microphoneTrack?.track as LocalAudioTrack | undefined;

  const { level: agentLevel, dataRef: agentData } = useAudioLevel(agentTrack, isSpeaking);
  const { level: micLevel, dataRef: micData } = useAudioLevel(
    micTrack,
    !isSpeaking && isMicrophoneEnabled,
  );
  const audioLevel = isSpeaking ? agentLevel : micLevel;
  const audioData = isSpeaking ? agentData : micData;

  const agentName = agent?.name?.trim() || 'Agent';

  const summary = (): EndedSummary => {
    const totals = latencyEvents
      .map((e) => e.totalResponseLatencyMs)
      .filter((v): v is number => v != null);
    return {
      callId,
      turnCount: latencyEvents.length,
      elapsedSec,
      medianLatencyMs: median(totals),
      costUsd: latencyEvents.at(-1)?.runningCostUsd ?? null,
      lines,
    };
  };

  const handleEnd = () => {
    onEnded(summary());
    onDisconnect();
  };

  // The agent hung up: show the same "Session ended" summary as End session,
  // rather than letting the disconnect read as a crash.
  useEffect(() => {
    if (!agentEnded) return;
    onEnded(summary());
    onAgentHangUp?.();
    // Once per call: the snapshot is taken when the hang-up arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentEnded]);

  // Keyboard: M mutes, Esc ends the session — mirrors the hints shown before
  // connecting. Ignored while a text field owns focus (the text-turn input).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && /input|textarea/i.test(target.tagName)) return;
      if (e.key === 'm' || e.key === 'M') {
        void localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
      } else if (e.key === 'Escape') {
        handleEnd();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localParticipant, isMicrophoneEnabled]);

  return (
    <>
      {/* ── Stage ── */}
      <div className="flex min-h-0 w-full flex-1 flex-col items-center justify-center gap-6">
        <RoomAudioRenderer />

        <div className="flex aspect-square w-full items-center justify-center" style={{ maxWidth: 240 }}>
          <ParticleOrb size={240} state={voiceState} audioLevel={audioLevel} audioData={audioData} />
        </div>

        {/* A fault's own message replaces the state label — "Connection error"
            told an operator nothing they could act on. */}
        <StatusIndicator
          state={voiceState}
          label={
            activeFault
              ? activeFault.message
              : !isMicrophoneEnabled && voiceState === 'listening'
                ? 'Muted'
                : undefined
          }
        />

        {/* Controls and the rail slide in but never start invisible: when
            frames were starved the opacity-0 start state stuck, hiding End
            call mid-session. */}
        <motion.div
          initial={{ y: 14 }}
          animate={{ y: 0 }}
          transition={{ delay: 0.12, duration: 0.38, ease: ENTER_EASE }}
          className="flex flex-col items-center gap-3"
        >
          <div
            className="flex items-center"
            style={{
              padding: 'var(--space-1)',
              background: 'var(--surface-card)',
              border: '1px solid var(--line-hairline)',
              borderRadius: 'var(--radius-lg)',
            }}
          >
            <AudioControls
              onDisconnect={handleEnd}
              onReconnect={onReconnect}
              onInterrupt={() => void onInterrupt()}
              canInterrupt={voiceState === 'speaking'}
              micLevel={isSpeaking ? 0 : micLevel}
            />
          </div>
          <TextTurnInput onSend={onSendText} />
        </motion.div>
      </div>

      {/* ── Rail ── */}
      <motion.div
        className="flex min-h-0 w-full flex-1 items-start lg:w-[380px] lg:flex-none xl:w-[420px]"
        initial={{ x: 18 }}
        animate={{ x: 0 }}
        transition={{ delay: 0.18, duration: 0.38, ease: ENTER_EASE }}
      >
        <ConsoleRail
          title="Live transcript"
          meta={
            <span className="flex items-center gap-2">
              <span className="num text-micro" style={{ color: 'var(--fg-muted)' }}>
                {lines.length === 0 ? 'waiting' : `${latencyEvents.length} turns`}
              </span>
              <PromptEditorButton onSave={onEditPrompt} />
            </span>
          }
        >
          <div className="flex h-full min-h-0 flex-col gap-3">
            {latencyEvents.length > 0 && <LiveMetricStrip events={latencyEvents} />}
            <div className="min-h-0 flex-1">
              <LiveTranscriptPanel
                lines={lines}
                toolEvents={toolEvents}
                latencyEvents={latencyEvents}
                promptMarkers={promptMarkers}
                notices={notices}
                ready={ready}
                agentName={agentName}
                callStartMs={callStart}
              />
            </div>
            <p className="flex-none text-micro" style={{ color: 'var(--fg-muted)' }}>
              <span
                aria-hidden
                className="chip__dot chip__dot--success mr-1.5 inline-block"
                style={{ animation: 'dotPulse 2.4s var(--ease-standard) infinite' }}
              />
              Streaming · saved to Calls on end
            </p>
          </div>
        </ConsoleRail>
      </motion.div>
    </>
  );
}

// ─── Live metric strip ────────────────────────────────────────────────────

function LiveMetricStrip({ events }: { events: LiveLatencyEvent[] }) {
  const last = events.at(-1);
  const totals = events.map((e) => e.totalResponseLatencyMs).filter((v): v is number => v != null);
  const med = median(totals);

  const cells = [
    { label: 'Last turn', value: last?.totalResponseLatencyMs != null ? `${(last.totalResponseLatencyMs / 1000).toFixed(1)}s` : '—' },
    { label: 'Median', value: med != null ? `${(med / 1000).toFixed(1)}s` : '—' },
    { label: 'Cost', value: last?.runningCostUsd != null ? formatUsd(last.runningCostUsd) : '—' },
  ];

  return (
    <div
      className="flex flex-none"
      style={{ border: '1px solid var(--line-hairline)', borderRadius: 'var(--radius-md)' }}
    >
      {cells.map((c, i) => (
        <div
          key={c.label}
          className="flex flex-1 flex-col gap-0.5 px-3 py-2"
          style={{ borderLeft: i > 0 ? '1px solid var(--line-hairline)' : undefined }}
        >
          <span className="text-overline" style={{ color: 'var(--fg-muted)' }}>
            {c.label}
          </span>
          <span className="num text-caption font-medium" style={{ color: 'var(--fg-ink)' }}>
            {c.value}
          </span>
        </div>
      ))}
    </div>
  );
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// ─── Text-input fallback ──────────────────────────────────────────────────

/** Type a turn instead of speaking it — for testing in a shared office. */
function TextTurnInput({ onSend }: { onSend: (text: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [sending, setSending] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const send = async () => {
    const text = value.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      await onSend(text);
      setValue('');
    } finally {
      setSending(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="focus-inset flex items-center gap-1.5 text-caption transition-colors duration-[120ms] hover:text-[var(--fg-ink)]"
        style={{ color: 'var(--fg-muted)' }}
      >
        <Type size={13} strokeWidth={2} aria-hidden="true" />
        Type instead
      </button>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      className="flex items-center gap-1.5"
      style={{
        padding: 'var(--space-1)',
        background: 'var(--surface-card)',
        border: '1px solid var(--line-hairline)',
        borderRadius: 'var(--radius-lg)',
      }}
    >
      <input
        ref={inputRef}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Type what you'd say…"
        disabled={sending}
        className="input border-0"
        style={{ width: 240 }}
      />
      <button
        type="submit"
        disabled={!value.trim() || sending}
        aria-label="Send"
        className="icon-btn focus-inset disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Send size={14} strokeWidth={2} />
      </button>
      <button
        type="button"
        onClick={() => {
          setOpen(false);
          setValue('');
        }}
        aria-label="Close text input"
        className="icon-btn focus-inset"
      >
        <X size={14} strokeWidth={2} />
      </button>
    </form>
  );
}

// ─── In-place prompt editing ──────────────────────────────────────────────

function PromptEditorButton({ onSave }: { onSave: (prompt: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!value.trim() || saving) return;
    setSaving(true);
    try {
      await onSave(value.trim());
      setOpen(false);
      setValue('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <span className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Edit system prompt"
        title="Edit the running prompt — takes effect on the next turn"
        className="icon-btn focus-inset"
      >
        <Pencil size={13} strokeWidth={2} />
      </button>
      {open && (
        <div
          className="absolute right-0 top-full z-20 mt-2 w-80 rounded-md p-3"
          style={{ background: 'var(--surface-card)', border: '1px solid var(--line-hairline)', boxShadow: 'var(--shadow-soft)' }}
        >
          <p className="mb-2 text-caption" style={{ color: 'var(--fg-muted)' }}>
            Replaces the system prompt from the next turn onward — a marker appears in the transcript.
          </p>
          <textarea
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="New system prompt…"
            rows={4}
            autoFocus
            className="input w-full resize-none"
          />
          <div className="mt-2 flex items-center justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className="btn btn--ghost btn--sm">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void save()}
              disabled={!value.trim() || saving}
              className="btn btn--primary btn--sm"
            >
              {saving ? 'Applying…' : 'Apply'}
            </button>
          </div>
        </div>
      )}
    </span>
  );
}

// ─── Elapsed timer ──────────────────────────────────────────────────────────

function useElapsedSeconds(startMs: number): number {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  return Math.max(0, Math.floor((Date.now() - startMs) / 1000));
}
