export interface BargeInPolicy {
  minVoiceMs: number;
  startHoldoffMs: number;
  backoffMs: number;
}

/**
 * Per-agent `interruptionSensitivity` (0-1, Retell-style single scalar)
 * overrides the global env-configured barge-in timing when set. Higher
 * sensitivity = agent interrupts faster/more readily = lower ms values
 * across all three knobs. Unset falls back to the given defaults untouched,
 * so agents with no opinion behave exactly as before this existed.
 */
export function resolveBargeInPolicy(
  sensitivity: number | undefined,
  defaults: BargeInPolicy,
): BargeInPolicy {
  if (sensitivity === undefined) return defaults;

  const t = Math.min(1, Math.max(0, sensitivity));
  const lerp = (max: number, min: number) => Math.round(max - t * (max - min));
  return {
    minVoiceMs: lerp(600, 150),
    startHoldoffMs: lerp(800, 200),
    backoffMs: lerp(1200, 400),
  };
}
