import { ConversationState } from './interfaces/orchestration.types';

/**
 * What the caller actually experienced of a turn that was cut short, so the
 * next turn can fix the history the orchestrator committed optimistically.
 */
export interface TurnReconciliation {
  /** Generation id of the turn this describes (VoiceAgentService). */
  turnId: number;
  /** Words of the agent's reply the caller heard ('' = none). */
  heard: string;
  /**
   * Drop the whole turn, user message included. Only for a speculative turn
   * superseded before it spoke: the next turn carries the full utterance, so
   * keeping the partial one would duplicate what the caller said.
   */
  dropTurn: boolean;
}

export const INTERRUPTED_MARKER = '[interrupted by caller]';

function lastIndexOf<T>(items: T[], match: (item: T) => boolean): number {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    if (match(items[i])) return i;
  }
  return -1;
}

/**
 * Rewrite the last turn of `state` to match what was actually said aloud.
 *
 * The orchestrator commits the full reply before any audio plays, so after a
 * barge-in the model believed it had said everything (and would refer back to
 * sentences the caller never heard). Tool calls and results are kept — they
 * happened, whether or not the reply about them was heard. Mutates `state`.
 */
export function reconcileLastTurn(
  state: ConversationState,
  { heard, dropTurn }: Pick<TurnReconciliation, 'heard' | 'dropTurn'>,
): void {
  const text = heard.trim();

  const lastUser = lastIndexOf(state.llmMessages, (m) => m.role === 'user');
  if (lastUser !== -1) {
    if (dropTurn) {
      state.llmMessages.splice(lastUser);
    } else {
      const last = state.llmMessages[state.llmMessages.length - 1];
      if (
        state.llmMessages.length - 1 > lastUser &&
        last.role === 'assistant' &&
        !last.toolCalls?.length
      ) {
        state.llmMessages.pop();
      }
      if (text) {
        state.llmMessages.push({
          role: 'assistant',
          content: `${text} ${INTERRUPTED_MARKER}`,
        });
      }
    }
  }

  const transcript = state.transcriptHistory;
  const lastUserEntry = lastIndexOf(transcript, (e) => e.role === 'user');
  if (lastUserEntry === -1) return;
  if (dropTurn) {
    transcript.splice(lastUserEntry);
    return;
  }
  const { turnIndex } = transcript[lastUserEntry];
  transcript.splice(lastUserEntry + 1);
  if (text) {
    transcript.push({
      role: 'assistant',
      text: `${text} ${INTERRUPTED_MARKER}`,
      timestamp: Date.now(),
      turnIndex,
    });
  }
}
