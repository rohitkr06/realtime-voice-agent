'use client';

import { memo, useCallback, useState } from 'react';
import { useLocalParticipant } from '@livekit/components-react';
import { Mic, MicOff, RotateCcw, SquareX, Zap } from 'lucide-react';

interface AudioControlsProps {
  onDisconnect: () => void;
  onReconnect: () => void;
  /** Real server-side barge-in — stops the agent mid-speech. Absent (or a
   *  no-op) when there's nothing to interrupt; the button disables itself. */
  onInterrupt?: () => void;
  /** Whether the agent is currently speaking — gates the Interrupt button. */
  canInterrupt?: boolean;
  /** Live mic loudness 0..1 — drives the ring around the mute button. */
  micLevel?: number;
}

/**
 * In-call control dock: four labeled pills — Mute, Interrupt, Restart, End
 * session. Every action names itself; nothing here is an icon standing alone.
 * End session is the one danger-toned control, set apart by tone and a small
 * gap rather than by size, so ending a call badly reads as a genuine status
 * rather than decoration.
 */
// VoiceRoom re-renders on every audio-level tick (~20/sec) while a call is
// active; memoizing keeps this dock out of that reconciliation except for the
// live mic-level ring, which still updates every tick while listening.
export const AudioControls = memo(function AudioControls({
  onDisconnect,
  onReconnect,
  onInterrupt,
  canInterrupt = false,
  micLevel = 0,
}: AudioControlsProps) {
  const { localParticipant, isMicrophoneEnabled } = useLocalParticipant();
  const [interrupting, setInterrupting] = useState(false);

  const toggleMic = useCallback(() => {
    void localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
  }, [localParticipant, isMicrophoneEnabled]);

  const handleInterrupt = useCallback(async () => {
    if (!onInterrupt || interrupting) return;
    setInterrupting(true);
    try {
      await onInterrupt();
    } finally {
      setInterrupting(false);
    }
  }, [onInterrupt, interrupting]);

  const level = Math.min(micLevel, 1);

  return (
    <div className="flex items-center" style={{ gap: 'var(--space-2)' }}>
      {/* Mute — the ring reads real mic input while the track is open. A
          meter, so it moves on opacity and scale and stays a neutral
          hairline: it is chrome, and only the orb is licensed to be the
          product accent. */}
      <div className="relative flex items-center justify-center">
        {isMicrophoneEnabled && (
          <span
            aria-hidden
            className="pointer-events-none absolute"
            style={{
              inset: -3,
              borderRadius: 'var(--radius-pill)',
              border: '1px solid var(--line-strong)',
              opacity: 0.2 + level * 0.6,
              transform: `scale(${1 + level * 0.18})`,
              transition:
                'transform var(--duration-instant) var(--ease-standard), opacity var(--duration-hover) var(--ease-standard)',
            }}
          />
        )}
        <DockButton
          active={!isMicrophoneEnabled}
          label={isMicrophoneEnabled ? 'Mute' : 'Unmute'}
          onClick={toggleMic}
        >
          {isMicrophoneEnabled ? <Mic size={15} strokeWidth={2} /> : <MicOff size={15} strokeWidth={2} />}
        </DockButton>
      </div>

      <DockButton
        label="Interrupt"
        onClick={() => void handleInterrupt()}
        disabled={!onInterrupt || !canInterrupt || interrupting}
        title={canInterrupt ? 'Stop the agent mid-reply' : 'Nothing to interrupt right now'}
      >
        <Zap size={15} strokeWidth={2} />
      </DockButton>

      <DockButton label="Restart" onClick={onReconnect} title="End this session and start a fresh one">
        <RotateCcw size={15} strokeWidth={2} />
      </DockButton>

      {/* Spacer keeps the destructive action visually apart from the rest */}
      <span aria-hidden style={{ width: 'var(--space-1)' }} />

      <button
        type="button"
        onClick={onDisconnect}
        aria-label="End session"
        title="End session"
        className="btn btn--danger"
      >
        <SquareX size={15} strokeWidth={2} />
        End session
      </button>
    </div>
  );
});

/** A labeled pill, matching the rest of this language's control vocabulary —
 * the word is what makes each action unmistakable, never the glyph alone. */
function DockButton({
  children,
  label,
  onClick,
  active = false,
  disabled = false,
  title,
}: {
  children: React.ReactNode;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      title={title ?? label}
      className="btn btn--secondary disabled:cursor-not-allowed disabled:opacity-40"
      style={active ? { background: 'var(--surface-selected)', color: 'var(--fg-ink)' } : undefined}
    >
      {children}
      {label}
    </button>
  );
}
