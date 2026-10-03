import type { Responsiveness } from '../common/types/voice-agent.types';

/**
 * How quickly an agent answers once the caller stops — one per-agent knob
 * over the three waits that decide it:
 *
 * - Deepgram `endpointing`: silence before it reports end of speech.
 * - `confirmMs`: our buffer after that before the turn is committed.
 * - `incompleteHoldMs`: how long to keep listening after an unfinished
 *   sentence ("…and", "…ki").
 *
 * and whether to start the reply speculatively at end of speech. A
 * speculative reply plays as soon as it's ready, so a longer confirm alone
 * would not make an agent wait: "patient" turns speculation off, so it
 * replies only once the turn is confirmed. "normal" is exactly the
 * behaviour before this setting existed.
 */

export interface TurnTiming {
  confirmMs: number;
  incompleteHoldMs: number;
  speculative: boolean;
}

const TIMING: Record<
  Responsiveness,
  TurnTiming & { endpointingShiftMs: number }
> = {
  snappy: {
    confirmMs: 150,
    incompleteHoldMs: 1000,
    speculative: true,
    endpointingShiftMs: -80,
  },
  normal: {
    confirmMs: 250,
    incompleteHoldMs: 1500,
    speculative: true,
    endpointingShiftMs: 0,
  },
  patient: {
    confirmMs: 600,
    incompleteHoldMs: 2500,
    speculative: false,
    endpointingShiftMs: 200,
  },
};

export const DEFAULT_TURN_TIMING: TurnTiming = turnTimingFor('normal');

export function turnTimingFor(level: Responsiveness | undefined): TurnTiming {
  const { confirmMs, incompleteHoldMs, speculative } =
    TIMING[level ?? 'normal'];
  return { confirmMs, incompleteHoldMs, speculative };
}

/**
 * Deepgram endpointing for this level. The base is Deepgram's own advice —
 * 100 ms for code-switching (`multi`), 200 ms otherwise — shifted by the
 * level, never below 100 ms (shorter splits sentences at every comma).
 */
export function endpointingMsFor(
  level: Responsiveness | undefined,
  sttLanguage: string | undefined,
): number {
  const base = sttLanguage === 'multi' ? 100 : 200;
  return Math.max(100, base + TIMING[level ?? 'normal'].endpointingShiftMs);
}
