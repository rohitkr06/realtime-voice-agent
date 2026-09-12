import { z } from 'zod';

/**
 * Shape of the connection envelope returned by the backend's POST /session/start.
 * Validated at runtime so a backend contract change surfaces immediately.
 */
export const sessionConnectionSchema = z.object({
  serverUrl: z.string().url(),
  token: z.string().min(1),
  roomName: z.string().min(1),
  callId: z.string().min(1),
  participantIdentity: z.string().min(1),
  agentIdentity: z.string().min(1),
});

export type SessionConnection = z.infer<typeof sessionConnectionSchema>;

/** Optional per-session agent configuration (forward-compatible). */
export interface StartSessionOptions {
  agentConfig?: {
    systemPrompt?: string;
    agentId?: string;
    voiceId?: string;
    language?: string;
    enabledTools?: string[];
  };
}

/** Manually interrupt the agent mid-speech. Returns false if it wasn't speaking. */
export async function interruptSession(roomName: string): Promise<boolean> {
  const res = await fetch(`/api/session/${encodeURIComponent(roomName)}/interrupt`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error('Failed to interrupt the agent');
  const data = (await res.json()) as { interrupted: boolean };
  return data.interrupted;
}

/** Text-input fallback — submits typed text through the same turn pipeline a spoken turn takes. */
export async function submitTextTurn(roomName: string, text: string): Promise<void> {
  const res = await fetch(`/api/session/${encodeURIComponent(roomName)}/text-turn`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) throw new Error('Failed to send message');
}

/** In-place prompt editing — hot-reloads the session's system prompt for the next turn. */
export async function updateSessionPrompt(roomName: string, systemPrompt: string): Promise<void> {
  const res = await fetch(`/api/session/${encodeURIComponent(roomName)}/prompt`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ systemPrompt }),
  });
  if (!res.ok) throw new Error('Failed to update the prompt');
}
