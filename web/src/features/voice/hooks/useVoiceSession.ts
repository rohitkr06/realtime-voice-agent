'use client';

import { useCallback } from 'react';
import {
  interruptSession,
  sessionConnectionSchema,
  submitTextTurn,
  updateSessionPrompt,
  type StartSessionOptions,
} from '@/lib/api/session';
import { useVoiceStore } from '../state/voice.store';

/**
 * Owns the connection lifecycle: request a session from the BFF, expose the
 * resulting connection envelope, and reset on disconnect. Pure business logic —
 * no UI. Components call `start()` / `stop()` and read state from the store.
 */
export function useVoiceSession() {
  const { phase, connection, error, startRequest, setConnected, setError, signalAgentError, reset } =
    useVoiceStore();

  const start = useCallback(
    async (options?: StartSessionOptions) => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setError("You're offline. Reconnect and try again.");
        return;
      }

      startRequest();
      try {
        const res = await fetch('/api/session/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(options ?? {}),
        });

        if (!res.ok) {
          const data = (await res.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(data?.error ?? 'Failed to start session.');
        }

        const parsed = sessionConnectionSchema.safeParse(await res.json());
        if (!parsed.success) {
          throw new Error('Received an invalid session from the server.');
        }

        setConnected(parsed.data);
      } catch (err) {
        // A fetch-level TypeError means the request never reached the server
        // (DNS, offline, CORS) — distinct from a provider/config error the
        // backend already explained in its own message.
        if (err instanceof TypeError) {
          setError("Can't reach the server. Check your connection and try again.");
        } else {
          setError(err instanceof Error ? err.message : 'Something went wrong.');
        }
      }
    },
    [startRequest, setConnected, setError],
  );

  const stop = useCallback(() => {
    reset();
  }, [reset]);

  const interrupt = useCallback(() => {
    if (!connection) return Promise.resolve(false);
    return interruptSession(connection.roomName).catch(() => false);
  }, [connection]);

  const sendText = useCallback(
    (text: string) => {
      if (!connection) return Promise.resolve();
      return submitTextTurn(connection.roomName, text);
    },
    [connection],
  );

  const editPrompt = useCallback(
    (systemPrompt: string) => {
      if (!connection) return Promise.resolve();
      return updateSessionPrompt(connection.roomName, systemPrompt);
    },
    [connection],
  );

  return {
    phase,
    connection,
    error,
    start,
    stop,
    signalAgentError,
    /** Report a client/room-detected failure (mic denied, timeout, ...) with a specific message. */
    reportError: setError,
    interrupt,
    sendText,
    editPrompt,
  };
}
