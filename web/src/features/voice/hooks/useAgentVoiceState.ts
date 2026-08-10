'use client';

import { useMemo } from 'react';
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
 *   2. Agent attribute state (lk.agent.state via useVoiceAssistant) when the
 *      room is already Connected.
 *
 * Note: our Nest rtc-node agent is not always detected as a LiveKit "Agent"
 * participant, so useVoiceAssistant can linger on connecting/initializing.
 * Once the room is Connected, treat those as listening so the UI is usable.
 */
export function useAgentVoiceState(): VoiceState {
  const connectionState = useConnectionState();
  const { state: agentState } = useVoiceAssistant();

  return useMemo<VoiceState>(() => {
    if (
      connectionState === ConnectionState.Connecting ||
      connectionState === ConnectionState.Reconnecting
    ) {
      return 'connecting';
    }

    if (connectionState === ConnectionState.Disconnected) {
      return 'disconnected';
    }

    // Room is Connected — map agent states; don't stay stuck on connecting.
    switch (agentState) {
      case 'thinking':
        return 'thinking';
      case 'speaking':
        return 'speaking';
      case 'listening':
        return 'listening';
      case 'connecting':
      case 'initializing':
      default:
        return 'listening';
    }
  }, [connectionState, agentState]);
}
