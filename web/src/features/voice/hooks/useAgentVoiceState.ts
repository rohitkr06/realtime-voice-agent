'use client';

import { useMemo, useRef } from 'react';
import { ConnectionState } from 'livekit-client';
import {
  useConnectionState,
  useVoiceAssistant,
} from '@livekit/components-react';
import type { VoiceState } from '../types';

/**
 * Single source of truth for the canonical VoiceState, derived from LiveKit.
 *
 * Precedence:
 *   1. Local room connection → connecting / disconnected.
 *   2. Raw `lk.agent.state` participant attribute read directly from the
 *      participant object — avoids useParticipantAttribute which requires a
 *      ParticipantContext and throws when agent is null on mount.
 */
export function useAgentVoiceState(): VoiceState {
  const connectionState = useConnectionState();
  const { agent } = useVoiceAssistant();

  // Read the raw string attribute directly — covers 'error' which the SDK's
  // typed AgentState enum does not include.
  const rawState = agent?.attributes?.['lk.agent.state'];

  // The room reads Disconnected on its first renders, before connect() starts,
  // which showed "Ended" on a call that was only beginning. Disconnected only
  // means ended once the room has actually been connected.
  const wasConnected = useRef(false);
  if (connectionState === ConnectionState.Connected) wasConnected.current = true;
  const hasConnected = wasConnected.current;

  return useMemo<VoiceState>(() => {
    if (
      connectionState === ConnectionState.Connecting ||
      connectionState === ConnectionState.Reconnecting
    ) {
      return 'connecting';
    }

    if (connectionState === ConnectionState.Disconnected) {
      return hasConnected ? 'disconnected' : 'connecting';
    }

    switch (rawState) {
      case 'thinking':
        return 'thinking';
      case 'speaking':
        return 'speaking';
      case 'listening':
        return 'listening';
      case 'error':
        return 'error';
      default:
        return 'listening';
    }
  }, [connectionState, rawState, hasConnected]);
}
