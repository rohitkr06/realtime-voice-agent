import { defaultIdleLines, idleSettingMs, nextIdleAction } from './idle-policy';

const S = { reminderMs: 15_000, hangupMs: 60_000, maxReminders: 1 };

describe('nextIdleAction', () => {
  it('reminds after the quiet window, then hangs up measured from the last real activity', () => {
    const clock = { quietSince: 0, lastActivityAt: 0, remindersSent: 0 };
    expect(nextIdleAction(S, clock)).toEqual({ kind: 'remind', at: 15_000 });

    // The reminder was spoken and ended at 17 s: quiet restarts, activity doesn't.
    const after = { quietSince: 17_000, lastActivityAt: 0, remindersSent: 1 };
    expect(nextIdleAction(S, after)).toEqual({ kind: 'hangup', at: 60_000 });
  });

  it('skips a reminder that would land at or after the hang-up', () => {
    const late = { quietSince: 50_000, lastActivityAt: 0, remindersSent: 0 };
    expect(nextIdleAction(S, late)).toEqual({ kind: 'hangup', at: 60_000 });
  });

  it('treats 0 as off for either step', () => {
    const clock = { quietSince: 0, lastActivityAt: 0, remindersSent: 0 };
    expect(nextIdleAction({ ...S, hangupMs: 0 }, clock)).toEqual({
      kind: 'remind',
      at: 15_000,
    });
    expect(nextIdleAction({ ...S, reminderMs: 0 }, clock)).toEqual({
      kind: 'hangup',
      at: 60_000,
    });
    expect(
      nextIdleAction({ ...S, reminderMs: 0, hangupMs: 0 }, clock),
    ).toBeNull();
  });
});

describe('idle settings', () => {
  it('uses the default when unset and turns off at 0', () => {
    expect(idleSettingMs(undefined, 15)).toBe(15_000);
    expect(idleSettingMs(null, 15)).toBe(15_000);
    expect(idleSettingMs(0, 15)).toBe(0);
    expect(idleSettingMs(30, 15)).toBe(30_000);
  });

  it('has default lines in the agent’s language where available', () => {
    expect(defaultIdleLines('hi').reminder).toMatch(/लाइन/);
    expect(defaultIdleLines('hinglish')).toBe(defaultIdleLines('hi'));
    expect(defaultIdleLines('ta')).toBe(defaultIdleLines('en'));
  });
});
