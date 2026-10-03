/**
 * What to do about silence on a call. Two clocks, deliberately different:
 *
 * - `quietSince`: the line last went quiet — the agent finished speaking
 *   (any speech, reminders included) or the caller said something. The
 *   reminder ("Are you still there?") fires this long after it.
 * - `lastActivityAt`: the caller last spoke, or the agent finished a real
 *   reply. Reminders don't move it, or a call with nobody on it would loop
 *   reminders forever instead of hanging up.
 *
 * The service owns the clocks and timers; this only decides. 0 disables a
 * step. See VoiceAgentService.scheduleIdleCheck.
 */

export interface IdleSettings {
  reminderMs: number;
  hangupMs: number;
  maxReminders: number;
}

export interface IdleClock {
  quietSince: number;
  lastActivityAt: number;
  remindersSent: number;
}

export type IdleAction = { kind: 'remind' | 'hangup'; at: number } | null;

export const DEFAULT_IDLE_REMINDER_SECONDS = 15;
export const DEFAULT_IDLE_HANGUP_SECONDS = 60;

/** The next idle step and when it is due, or null when both are off. */
export function nextIdleAction(
  settings: IdleSettings,
  clock: IdleClock,
): IdleAction {
  const hangupAt =
    settings.hangupMs > 0 ? clock.lastActivityAt + settings.hangupMs : Infinity;
  const remindAt =
    settings.reminderMs > 0 && clock.remindersSent < settings.maxReminders
      ? clock.quietSince + settings.reminderMs
      : Infinity;
  if (remindAt < hangupAt) return { kind: 'remind', at: remindAt };
  if (Number.isFinite(hangupAt)) return { kind: 'hangup', at: hangupAt };
  return null;
}

/**
 * Agent setting → milliseconds: unset (null/undefined) = the default, 0 = off.
 */
export function idleSettingMs(
  seconds: number | null | undefined,
  fallbackSeconds: number,
): number {
  return Math.max(0, seconds ?? fallbackSeconds) * 1000;
}

/** Default lines by agent language; anything else falls back to English. */
const LINES: Record<string, { reminder: string; hangup: string }> = {
  en: {
    reminder: 'Are you still there?',
    hangup: "It seems you've stepped away, so I'll end the call now. Goodbye!",
  },
  hi: {
    reminder: 'क्या आप अभी भी लाइन पर हैं?',
    hangup:
      'लगता है आप व्यस्त हैं, इसलिए मैं अभी कॉल समाप्त कर रही हूँ। धन्यवाद!',
  },
};
LINES.hinglish = LINES.hi;

export function defaultIdleLines(language: string | undefined) {
  return LINES[language ?? 'en'] ?? LINES.en;
}
