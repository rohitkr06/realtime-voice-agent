import {
  DEFAULT_LANGUAGE,
  replyLanguageInstruction,
} from '../tts/voice-catalog';

/**
 * Appends the agent's "Always reply in <language>" instruction to a system
 * prompt. Used at session start and again on a live prompt edit, which
 * replaces the whole prompt. Idempotent: an editor that round-trips the
 * effective prompt (instruction included) must not stack a second copy.
 */
export function withReplyLanguage(
  prompt: string,
  language: string | undefined,
): string {
  if (!language || language === DEFAULT_LANGUAGE) return prompt;
  const instruction = replyLanguageInstruction(language);
  if (prompt.includes(instruction)) return prompt;
  return [prompt, `\n${instruction}`].join('\n');
}
