/**
 * The free allowance on the operator's provider keys. A call that runs any
 * stage on them (the account has no key of its own for that provider) is a
 * free call: metered by duration per calendar month (UTC), capped in length
 * and concurrency. Calls on the account's own keys are never limited here.
 *
 * Usage is the sum of `durationMs` over the month's free calls, read from the
 * call records (agentSnapshot.usesPlatformKeys), so there is no separate
 * counter to drift. A call in progress isn't counted until it ends; the
 * concurrency cap (default 1) is what stops two calls spending one balance.
 */

export interface FreeTierLimits {
  minutesPerMonth: number;
  maxCallMinutes: number;
  maxConcurrentCalls: number;
  /** Providers never funded: the account must connect its own key. */
  byokOnlyProviders: string[];
}

export interface FreeUsage {
  limitMinutes: number;
  usedMs: number;
  remainingMs: number;
  /** Epoch ms when the allowance resets (start of next UTC month). */
  resetsAt: number;
  maxCallMinutes: number;
  maxConcurrentCalls: number;
  byokOnlyProviders: string[];
}

export function monthStartUtc(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

export function nextMonthStartUtc(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

export function freeUsage(
  usedMs: number,
  limits: FreeTierLimits,
  now: number,
): FreeUsage {
  const limitMs = Math.max(0, limits.minutesPerMonth) * 60_000;
  return {
    limitMinutes: limits.minutesPerMonth,
    usedMs,
    remainingMs: Math.max(0, limitMs - usedMs),
    resetsAt: nextMonthStartUtc(now),
    maxCallMinutes: limits.maxCallMinutes,
    maxConcurrentCalls: limits.maxConcurrentCalls,
    byokOnlyProviders: limits.byokOnlyProviders,
  };
}

/** Less than this left counts as used up: a call cut off seconds in helps no one. */
export const MIN_FREE_CALL_MS = 30_000;

/** How long the next free call may run: the per-call cap or what's left, whichever is less. */
export function freeCallMaxMs(usage: FreeUsage): number {
  const perCall = Math.max(0, usage.maxCallMinutes) * 60_000;
  return Math.min(usage.remainingMs, perCall);
}
