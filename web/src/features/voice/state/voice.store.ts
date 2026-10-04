import { create } from 'zustand';
import type { SessionConnection } from '@/lib/api/session';
import type { ConnectionPhase } from '../types';

/**
 * App-level voice session state that lives OUTSIDE the LiveKit React context —
 * the connection lifecycle, the active connection envelope, and any error.
 * LiveKit runtime state (participants, tracks, agent state) is read from
 * LiveKit hooks and never duplicated here.
 */
interface VoiceStore {
  phase: ConnectionPhase;
  connection: SessionConnection | null;
  error: string | null;
  /** When the live session connected (epoch ms) — drives the sidebar timer. */
  connectedAt: number | null;

  startRequest: () => void;
  setConnected: (connection: SessionConnection) => void;
  setError: (message: string) => void;
  /** Mark an agent-side error mid-call so reset() after LiveKit disconnect
   *  lands on the error phase instead of idle. `message` is the agent's own
   *  reason (its fatal notice) when it sent one. */
  signalAgentError: (message?: string) => void;
  reset: () => void;
}

export const useVoiceStore = create<VoiceStore>((set) => ({
  phase: 'idle',
  connection: null,
  error: null,
  connectedAt: null,

  startRequest: () => set({ phase: 'requesting', error: null }),
  setConnected: (connection) => set({ phase: 'connected', connection, connectedAt: Date.now() }),
  setError: (message) => set({ phase: 'error', error: message, connectedAt: null }),
  signalAgentError: (message) =>
    set({
      phase: 'error',
      error: message ?? 'The agent encountered an error and ended the session.',
      connectedAt: null,
    }),
  reset: () => set((s) => s.phase === 'error'
    ? s  // preserve error — LiveKit disconnect must not wipe it
    : { phase: 'idle', connection: null, error: null, connectedAt: null }),
}));
