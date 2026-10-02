import {
  freeCallMaxMs,
  freeUsage,
  monthStartUtc,
  nextMonthStartUtc,
  type FreeTierLimits,
} from './free-tier';
import { SessionConcurrencyService } from '../voice-agent/session-concurrency.service';

const LIMITS: FreeTierLimits = {
  minutesPerMonth: 30,
  maxCallMinutes: 5,
  maxConcurrentCalls: 1,
  byokOnlyProviders: ['elevenlabs'],
};
const MIN = 60_000;

describe('free tier', () => {
  it('meters by UTC calendar month, rolling over the year', () => {
    const dec31 = Date.UTC(2026, 11, 31, 23, 59);
    expect(monthStartUtc(dec31)).toBe(Date.UTC(2026, 11, 1));
    expect(nextMonthStartUtc(dec31)).toBe(Date.UTC(2027, 0, 1));
  });

  it('caps a free call at the per-call limit or what is left, whichever is less', () => {
    const now = Date.UTC(2026, 9, 3);
    expect(freeCallMaxMs(freeUsage(0, LIMITS, now))).toBe(5 * MIN);
    expect(freeCallMaxMs(freeUsage(28 * MIN, LIMITS, now))).toBe(2 * MIN);
    const spent = freeUsage(31 * MIN, LIMITS, now);
    expect(spent.remainingMs).toBe(0);
    expect(freeCallMaxMs(spent)).toBe(0);
  });
});

describe('SessionConcurrencyService free-call slots', () => {
  const config = {
    get: (k: string) =>
      ({
        'concurrency.maxSessionsPerOwner': 10,
        'freeTier.maxConcurrentCalls': 1,
      })[k],
  };

  it('allows one free call at a time per account, on top of the overall limit', () => {
    const c = new SessionConcurrencyService(config as never);
    c.acquire('a', true);
    expect(() => c.assertAvailable('a', true)).toThrow(/one at a time/);
    expect(() => c.assertAvailable('a', false)).not.toThrow(); // own-key calls unaffected
    expect(() => c.assertAvailable('b', true)).not.toThrow(); // per account
    c.release('a', true);
    expect(() => c.assertAvailable('a', true)).not.toThrow();
  });
});
