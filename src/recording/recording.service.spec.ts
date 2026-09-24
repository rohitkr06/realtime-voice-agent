import {
  mixSession,
  RecordingService,
  RecordingSession,
} from './recording.service';

const T0 = 1_000_000;
const OUT = 16_000; // output samples per second

/** `seconds` of constant-level PCM at `rate`. */
function tone(seconds: number, rate: number, level = 1000): Buffer {
  const buf = Buffer.alloc(Math.round(seconds * rate) * 2);
  for (let i = 0; i < buf.length / 2; i++) buf.writeInt16LE(level, i * 2);
  return buf;
}

/** [firstNonSilentSecond, lastNonSilentSecond] of the mixed output. */
function audibleSpan(mixed: Int16Array): [number, number] {
  let first = -1;
  let last = -1;
  mixed.forEach((s, i) => {
    if (s !== 0) {
      if (first === -1) first = i;
      last = i;
    }
  });
  return [first / OUT, (last + 1) / OUT];
}

function harness() {
  const service = new RecordingService();
  service.startRecording('room', 'call', T0);
  const session = (
    service as unknown as { sessions: Map<string, RecordingSession> }
  ).sessions.get('room')!;
  return { service, session };
}

describe('RecordingService timeline', () => {
  it('drops agent audio a barge-in cleared from the queue', () => {
    const { service, session } = harness();
    // A 4 s reply is queued all at once at t=1 s (TTS is faster than real time)…
    service.appendAgentAudio('room', tone(4, 24_000), T0 + 1000);
    // …and the caller interrupts at t=2 s.
    service.clearAgentAudio('room', T0 + 2000);

    const [start, end] = audibleSpan(mixSession(session, T0 + 10_000)!);
    expect(start).toBeCloseTo(1, 2);
    expect(end).toBeCloseTo(2, 2); // not 5 s — the rest was never heard
  });

  it('plays a sentence queued mid-reply after the one before it, not over it', () => {
    const { service, session } = harness();
    service.appendAgentAudio('room', tone(2, 24_000, 1000), T0 + 1000);
    // Sentence 2 arrives at t=1.5 s while sentence 1 still has 1.5 s to play.
    service.appendAgentAudio('room', tone(2, 24_000, 2000), T0 + 1500);

    const mixed = mixSession(session, T0 + 10_000)!;
    expect(mixed[Math.round(2.5 * OUT)]).toBe(1000); // still sentence 1
    expect(mixed[Math.round(3.5 * OUT)]).toBe(2000); // sentence 2 starts at 3 s
    expect(audibleSpan(mixed)[1]).toBeCloseTo(5, 2);
  });

  it('places the caller where they joined, not at time zero', () => {
    const { service, session } = harness();
    // The caller's first 20 ms chunk arrives 3 s after the recording started.
    service.appendUserAudio('room', tone(0.02, 16_000), T0 + 3000);
    const [start] = audibleSpan(mixSession(session, T0 + 10_000)!);
    expect(start).toBeCloseTo(2.98, 2);
  });

  it('keeps real caller-audio gaps as silence', () => {
    const { service, session } = harness();
    service.appendUserAudio('room', tone(1, 16_000), T0 + 1000);
    // Nothing for 2 s (muted / dropped), then another second of audio.
    service.appendUserAudio('room', tone(1, 16_000), T0 + 4000);
    const mixed = mixSession(session, T0 + 10_000)!;
    expect(mixed[Math.round(2 * OUT)]).toBe(0);
    expect(mixed[Math.round(3.5 * OUT)]).toBe(1000);
  });

  it('never records agent audio still queued when the call ended', () => {
    const { service, session } = harness();
    service.appendAgentAudio('room', tone(5, 24_000), T0 + 1000);
    expect(audibleSpan(mixSession(session, T0 + 3000)!)[1]).toBeCloseTo(3, 2);
  });

  it('mixes at full level instead of halving each speaker', () => {
    const { service, session } = harness();
    service.appendUserAudio('room', tone(1, 16_000, 1000), T0 + 1000);
    const mixed = mixSession(session, T0 + 10_000)!;
    expect(mixed[Math.round(0.5 * OUT)]).toBe(1000);
  });
});
