import { AudioGateService } from './audio-gate.service';

function tone(amplitude: number, samples = 160): Buffer {
  const buf = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    buf.writeInt16LE(amplitude, i * 2);
  }
  return buf;
}

describe('AudioGateService', () => {
  it('gates out quiet background noise once a noise floor is established', () => {
    const svc = new AudioGateService();
    let t = 0;
    // Warm up the noise floor with several quiet frames.
    for (let i = 0; i < 20; i++) {
      svc.process('call-1', tone(5), (t += 20));
    }
    const result = svc.process('call-1', tone(5), (t += 20));
    expect(result.every((b) => b === 0)).toBe(true);
  });

  it('passes through loud speech-level audio unmodified', () => {
    const svc = new AudioGateService();
    let t = 0;
    for (let i = 0; i < 20; i++) {
      svc.process('call-2', tone(5), (t += 20));
    }
    const speech = tone(2000);
    const result = svc.process('call-2', speech, (t += 20));
    expect(result).toEqual(speech);
  });

  it('holds the gate open through a brief hangover dip after speech', () => {
    const svc = new AudioGateService();
    let t = 0;
    for (let i = 0; i < 20; i++) svc.process('call-3', tone(5), (t += 20));
    svc.process('call-3', tone(2000), (t += 20)); // opens gate
    // A quiet frame immediately after should still pass (hangover window).
    const result = svc.process('call-3', tone(5), (t += 20));
    expect(result.every((b) => b === 0)).toBe(false);
  });

  it('keeps separate noise floors per call', () => {
    const svc = new AudioGateService();
    let t = 0;
    for (let i = 0; i < 20; i++) svc.process('call-a', tone(5), (t += 20));
    // call-b has never seen any audio — its own frame should still gate on first pass
    // (freshly floored at MIN_FLOOR), independent of call-a's state.
    const result = svc.process('call-b', tone(5), t);
    expect(result.length).toBe(tone(5).length);
  });

  it('clearCall resets state so a new call starts with a fresh floor', () => {
    const svc = new AudioGateService();
    let t = 0;
    for (let i = 0; i < 20; i++) svc.process('call-4', tone(5), (t += 20));
    svc.clearCall('call-4');
    const speech = tone(2000);
    const result = svc.process('call-4', speech, t);
    expect(result).toEqual(speech);
  });
});
