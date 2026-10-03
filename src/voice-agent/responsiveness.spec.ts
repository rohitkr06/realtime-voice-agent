import { endpointingMsFor, turnTimingFor } from './responsiveness';

describe('responsiveness', () => {
  it('keeps today’s timing as the default', () => {
    expect(turnTimingFor(undefined)).toEqual({
      confirmMs: 250,
      incompleteHoldMs: 1500,
      speculative: true,
    });
    expect(endpointingMsFor(undefined, 'en')).toBe(200);
    expect(endpointingMsFor('normal', 'multi')).toBe(100);
  });

  it('makes patient genuinely wait: longer waits and no speculative reply', () => {
    expect(turnTimingFor('patient')).toMatchObject({
      speculative: false,
      confirmMs: 600,
    });
    expect(endpointingMsFor('patient', 'en')).toBe(400);
    expect(endpointingMsFor('patient', 'multi')).toBe(300);
  });

  it('shortens waits for snappy, but never endpointing below 100 ms', () => {
    expect(turnTimingFor('snappy').confirmMs).toBeLessThan(250);
    expect(endpointingMsFor('snappy', 'en')).toBe(120);
    expect(endpointingMsFor('snappy', 'multi')).toBe(100);
  });
});
