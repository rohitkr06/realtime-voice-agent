import { resolveBargeInPolicy } from './barge-in-policy';

describe('resolveBargeInPolicy', () => {
  const defaults = { minVoiceMs: 300, startHoldoffMs: 400, backoffMs: 700 };

  it('returns the global defaults untouched when sensitivity is unset', () => {
    expect(resolveBargeInPolicy(undefined, defaults)).toEqual(defaults);
  });

  it('produces the fastest/most aggressive timing at sensitivity 1', () => {
    const policy = resolveBargeInPolicy(1, defaults);
    expect(policy).toEqual({ minVoiceMs: 150, startHoldoffMs: 200, backoffMs: 400 });
  });

  it('produces the slowest/most resilient timing at sensitivity 0', () => {
    const policy = resolveBargeInPolicy(0, defaults);
    expect(policy).toEqual({ minVoiceMs: 600, startHoldoffMs: 800, backoffMs: 1200 });
  });

  it('interpolates monotonically between the two extremes', () => {
    const low = resolveBargeInPolicy(0.25, defaults);
    const mid = resolveBargeInPolicy(0.5, defaults);
    const high = resolveBargeInPolicy(0.75, defaults);
    expect(low.minVoiceMs).toBeGreaterThan(mid.minVoiceMs);
    expect(mid.minVoiceMs).toBeGreaterThan(high.minVoiceMs);
  });

  it('clamps an out-of-range sensitivity instead of extrapolating', () => {
    expect(resolveBargeInPolicy(1.5, defaults)).toEqual(resolveBargeInPolicy(1, defaults));
    expect(resolveBargeInPolicy(-0.5, defaults)).toEqual(resolveBargeInPolicy(0, defaults));
  });
});
