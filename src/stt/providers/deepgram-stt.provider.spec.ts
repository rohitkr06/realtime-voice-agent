import {
  AudioReplayBuffer,
  DeepgramSttProvider,
  speechEndedAt,
} from './deepgram-stt.provider';
import WebSocketModule from 'ws';
import type { SttEvent } from '../../common/types/stt.types';

type Handler = (...args: any[]) => void;

jest.mock('ws', () => {
  /** Minimal fake of the `ws` WebSocket, mirroring the one in
   *  cartesia-tts.provider.spec.ts — lets a test drive open/error/close. */
  class FakeWebSocket {
    static instances: FakeWebSocket[] = [];
    static OPEN = 1;
    static CONNECTING = 0;

    readyState = FakeWebSocket.CONNECTING;
    url: string;
    sent: unknown[] = [];
    private handlers: Record<string, Handler[]> = {};

    constructor(url: string) {
      this.url = url;
      FakeWebSocket.instances.push(this);
    }

    on(event: string, cb: Handler) {
      (this.handlers[event] ??= []).push(cb);
      return this;
    }

    send(data: unknown) {
      this.sent.push(data);
    }

    close() {
      this.readyState = 3;
    }

    emit(event: string, ...args: any[]) {
      for (const cb of this.handlers[event] ?? []) cb(...args);
    }

    simulateOpen() {
      this.readyState = FakeWebSocket.OPEN;
      this.emit('open');
    }
  }
  return { __esModule: true, default: FakeWebSocket };
});

const FakeWebSocket = WebSocketModule as unknown as { instances: any[] };

/**
 * A dropped transcription socket used to be invisible: it logged, reconnected
 * for up to five attempts, and told nobody. These cover the signal that makes
 * it visible — see VoiceAgentService.publishNotice.
 */
describe('DeepgramSttProvider stream-health events', () => {
  const configService = { get: () => 'dg-test-key' } as any;
  const options = {
    callId: 'call-1',
    roomName: 'room-1',
    participantId: 'p-1',
  };

  let events: SttEvent[];

  beforeEach(() => {
    jest.useFakeTimers();
    FakeWebSocket.instances = [];
    events = [];
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  function start() {
    const provider = new DeepgramSttProvider(configService);
    const handle = provider.transcribeStream(options);
    handle.onEvent((e) => events.push(e));
    return handle;
  }

  const socket = () => FakeWebSocket.instances.at(-1)!;
  const statuses = () => events.filter((e) => e.type === 'status');

  it('says nothing on a clean first connect', () => {
    start();
    socket().simulateOpen();

    expect(statuses()).toHaveLength(0);
  });

  it('reports the underlying cause, not just a close code, when it drops', () => {
    start();
    socket().simulateOpen();

    socket().emit('error', new Error('connect ETIMEDOUT 208.184.56.201:443'));
    socket().emit('close', 1006, Buffer.from(''));

    expect(statuses()).toHaveLength(1);
    expect(statuses()[0].status).toBe('reconnecting');
    // The IP:port cause is the part an operator can act on.
    expect(statuses()[0].message).toContain(
      'connect ETIMEDOUT 208.184.56.201:443',
    );
    expect(statuses()[0].message).toContain('attempt 1');
  });

  it('falls back to the close code when the socket reported no error', () => {
    start();
    socket().simulateOpen();
    socket().emit('close', 1011, Buffer.from(''));

    expect(statuses()[0].message).toContain('code 1011');
  });

  it('announces recovery once the retry succeeds', () => {
    start();
    socket().simulateOpen();
    socket().emit('close', 1006, Buffer.from(''));

    // Let the backoff timer fire so a fresh socket is created.
    jest.advanceTimersByTime(1000);
    socket().simulateOpen();

    expect(statuses().map((e) => e.status)).toEqual([
      'reconnecting',
      'reconnected',
    ]);
    expect(statuses()[1].message).toContain('1 attempt');
  });

  it('gives up after five attempts and reports the cause as fatal', () => {
    const handle = start();
    const fatal: Error[] = [];
    handle.onFatalError?.((err) => fatal.push(err));

    socket().simulateOpen();
    socket().emit('error', new Error('connect ETIMEDOUT 208.184.56.201:443'));

    // Five reconnects, then the sixth close gives up.
    for (let i = 0; i < 6; i += 1) {
      socket().emit('close', 1006, Buffer.from(''));
      jest.advanceTimersByTime(8000);
    }

    expect(fatal).toHaveLength(1);
    expect(fatal[0].message).toContain('gave up after 5 attempts');
    expect(fatal[0].message).toContain('connect ETIMEDOUT 208.184.56.201:443');
  });

  it('dates speech_end to when the caller stopped, not when Deepgram said so', () => {
    const handle = start();
    socket().simulateOpen();
    // 3 s of 16 kHz mono PCM streamed so far…
    handle.writeAudio(Buffer.alloc(3 * 16000 * 2));
    // …and the last word ended at 2.6 s of that audio.
    const now = Date.now();
    socket().emit(
      'message',
      Buffer.from(
        JSON.stringify({
          type: 'Results',
          is_final: true,
          speech_final: true,
          start: 1.2,
          duration: 1.6,
          channel: {
            alternatives: [
              {
                transcript: 'what are your hours',
                words: [{ end: 2.1 }, { end: 2.6 }],
              },
            ],
          },
        }),
      ),
    );

    const end = events.find((e) => e.type === 'speech_end')!;
    expect(end.speechEndedAtMs).toBe(now - 400);
  });

  it('restarts the audio clock on reconnect (Deepgram timestamps do)', () => {
    const handle = start();
    socket().simulateOpen();
    handle.writeAudio(Buffer.alloc(10 * 16000 * 2));
    socket().emit('close', 1006, Buffer.from(''));
    jest.advanceTimersByTime(1000);
    socket().simulateOpen();
    handle.writeAudio(Buffer.alloc(1 * 16000 * 2));

    const now = Date.now();
    socket().emit(
      'message',
      Buffer.from(
        JSON.stringify({
          type: 'Results',
          is_final: true,
          speech_final: true,
          channel: {
            alternatives: [{ transcript: 'hi', words: [{ end: 0.7 }] }],
          },
        }),
      ),
    );

    expect(events.find((e) => e.type === 'speech_end')!.speechEndedAtMs).toBe(
      now - 300,
    );
  });
});

describe('speechEndedAt', () => {
  it('clamps implausible lags', () => {
    expect(speechEndedAt(10_000, 1, 2)).toBe(10_000); // negative lag → 0
    expect(speechEndedAt(10_000, 60, 1)).toBe(5_000); // capped at 5 s
  });
});

describe('AudioReplayBuffer', () => {
  it('drops the oldest audio past the byte cap', () => {
    const buf = new AudioReplayBuffer(10);
    buf.push(Buffer.alloc(4, 1));
    buf.push(Buffer.alloc(4, 2));
    buf.push(Buffer.alloc(4, 3));
    expect(buf.size).toBe(10);
    const out = buf.drain();
    expect(Buffer.concat(out)).toEqual(
      Buffer.from([1, 1, 2, 2, 2, 2, 3, 3, 3, 3]),
    );
    expect(buf.size).toBe(0);
  });

  it('keeps a single oversized chunk bounded, on a sample boundary', () => {
    const buf = new AudioReplayBuffer(10);
    buf.push(Buffer.alloc(18, 7));
    expect(buf.size).toBe(10);
    expect(buf.drain()[0].length % 2).toBe(0);
  });
});

describe('AudioReplayBuffer edge cases', () => {
  it('ignores empty frames', () => {
    const buf = new AudioReplayBuffer(10);
    buf.push(Buffer.alloc(0));
    expect(buf.size).toBe(0);
    expect(buf.drain()).toEqual([]);
  });

  it('never exceeds the cap with odd-length frames', () => {
    const buf = new AudioReplayBuffer(10);
    for (let i = 0; i < 20; i++) buf.push(Buffer.alloc(3, i));
    expect(buf.size).toBeLessThanOrEqual(10);
    const out = buf.drain();
    expect(out.reduce((n, b) => n + b.length, 0)).toBeLessThanOrEqual(10);
    expect(out.at(-1)![0]).toBe(19);
  });

  it('size matches drained bytes and drain empties the buffer', () => {
    const buf = new AudioReplayBuffer(8);
    buf.push(Buffer.alloc(5, 1));
    buf.push(Buffer.alloc(5, 2));
    const size = buf.size;
    expect(Buffer.concat(buf.drain()).length).toBe(size);
    expect(buf.drain()).toEqual([]);
  });

  it('a zero cap buffers nothing', () => {
    const buf = new AudioReplayBuffer(0);
    buf.push(Buffer.from([1, 2]));
    expect(buf.size).toBe(0);
  });
});

describe('DeepgramSttProvider reconnect replay', () => {
  const configService = {
    get: () => 'dg-test-key',
  } as unknown as ConstructorParameters<typeof DeepgramSttProvider>[0];
  // 16 kHz s16le = 32000 B/s, so the 2 s cap is 64000 bytes.
  const options = {
    callId: 'call-1',
    participantId: 'p-1',
    sampleRate: 16000,
  } as unknown as Parameters<DeepgramSttProvider['transcribeStream']>[0];
  interface Sock {
    readyState: number;
    sent: unknown[];
    emit(event: string, ...args: unknown[]): void;
    simulateOpen(): void;
  }
  const socket = () => FakeWebSocket.instances.at(-1) as Sock;
  const audioSent = (s: Sock): Buffer[] =>
    s.sent.filter((d): d is Buffer => Buffer.isBuffer(d));

  beforeEach(() => {
    jest.useFakeTimers();
    FakeWebSocket.instances = [];
  });
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  function start() {
    const handle = new DeepgramSttProvider(configService).transcribeStream(
      options,
    );
    handle.onEvent(() => undefined);
    return handle;
  }

  it('sends frames straight through when connected (nothing buffered)', () => {
    const handle = start();
    socket().simulateOpen();
    handle.writeAudio(Buffer.from([1]));
    handle.writeAudio(Buffer.from([2]));
    expect(audioSent(socket())).toEqual([Buffer.from([1]), Buffer.from([2])]);
  });

  it('replays frames written during a drop first, in order, after reconnect', () => {
    const handle = start();
    const first = socket();
    first.simulateOpen();
    handle.writeAudio(Buffer.from([1]));

    first.readyState = 3;
    first.emit('close', 1006, Buffer.from(''));
    handle.writeAudio(Buffer.from([2]));
    handle.writeAudio(Buffer.from([3]));

    jest.advanceTimersByTime(1000);
    const second = socket();
    expect(second).not.toBe(first);
    second.simulateOpen();
    handle.writeAudio(Buffer.from([4]));

    expect(audioSent(first)).toEqual([Buffer.from([1])]);
    expect(audioSent(second)).toEqual([
      Buffer.from([2]),
      Buffer.from([3]),
      Buffer.from([4]),
    ]);
  });

  it('bounds memory during a long outage, dropping the oldest', () => {
    const handle = start();
    const first = socket();
    first.simulateOpen();
    first.readyState = 3;
    first.emit('close', 1006, Buffer.from(''));

    // 5 s of 20 ms frames (640 B) — far beyond the 2 s cap.
    for (let i = 0; i < 250; i++) handle.writeAudio(Buffer.alloc(640, i % 256));

    jest.advanceTimersByTime(1000);
    socket().simulateOpen();
    const replayed = audioSent(socket());
    const total = replayed.reduce((n, b) => n + b.length, 0);
    expect(total).toBeLessThanOrEqual(64000);
    expect(total).toBeGreaterThan(60000);
    // Newest frame survives; oldest is gone.
    expect(replayed.at(-1)![0]).toBe(249 % 256);
    expect(replayed[0][0]).not.toBe(0);
  });

  it('discards buffered audio once the stream is ended', async () => {
    const handle = start();
    handle.writeAudio(Buffer.from([9])); // socket still connecting
    await handle.end();
    handle.writeAudio(Buffer.from([10]));
    expect(audioSent(socket())).toEqual([]);
  });
  const drop = (s: Sock) => {
    s.readyState = 3;
    s.emit('close', 1006, Buffer.from(''));
  };

  it('replays audio written while the first socket was still connecting', () => {
    const handle = start();
    handle.writeAudio(Buffer.from([1]));
    handle.writeAudio(Buffer.from([2]));
    socket().simulateOpen();
    handle.writeAudio(Buffer.from([3]));
    expect(audioSent(socket())).toEqual([
      Buffer.from([1]),
      Buffer.from([2]),
      Buffer.from([3]),
    ]);
  });

  it('keeps buffering across a failed reconnect (drop during connecting)', () => {
    const handle = start();
    const first = socket();
    first.simulateOpen();
    drop(first);
    handle.writeAudio(Buffer.from([1]));

    jest.advanceTimersByTime(1000);
    const second = socket();
    expect(second).not.toBe(first);
    handle.writeAudio(Buffer.from([2])); // second still CONNECTING
    drop(second); // never opened

    jest.advanceTimersByTime(2000);
    const third = socket();
    expect(third).not.toBe(second);
    handle.writeAudio(Buffer.from([3]));
    third.simulateOpen();

    expect(audioSent(second)).toEqual([]);
    expect(audioSent(third)).toEqual([
      Buffer.from([1]),
      Buffer.from([2]),
      Buffer.from([3]),
    ]);
  });

  it('does not replay the same audio twice across repeated drops', () => {
    const handle = start();
    const first = socket();
    first.simulateOpen();
    drop(first);
    handle.writeAudio(Buffer.from([1]));
    jest.advanceTimersByTime(1000);
    const second = socket();
    second.simulateOpen();
    drop(second);
    handle.writeAudio(Buffer.from([2]));
    jest.advanceTimersByTime(1000);
    const third = socket();
    third.simulateOpen();

    expect(audioSent(second)).toEqual([Buffer.from([1])]);
    expect(audioSent(third)).toEqual([Buffer.from([2])]);
  });

  it('ignores empty frames during a drop', () => {
    const handle = start();
    socket().simulateOpen();
    drop(socket());
    handle.writeAudio(Buffer.alloc(0));
    handle.writeAudio(Buffer.from([5, 6, 7]));
    jest.advanceTimersByTime(1000);
    socket().simulateOpen();
    expect(audioSent(socket())).toEqual([Buffer.from([5, 6, 7])]);
  });

  it('replay then immediate close: later audio is buffered once, not lost or doubled', () => {
    const handle = start();
    const first = socket();
    first.simulateOpen();
    drop(first);
    handle.writeAudio(Buffer.from([1]));
    jest.advanceTimersByTime(1000);
    const second = socket();
    second.simulateOpen();
    drop(second); // closes right after replay
    handle.writeAudio(Buffer.from([2]));
    jest.advanceTimersByTime(2000);
    const third = socket();
    third.simulateOpen();
    expect(audioSent(second)).toEqual([Buffer.from([1])]);
    expect(audioSent(third)).toEqual([Buffer.from([2])]);
  });

  it('end() during an outage cancels reconnect and buffers nothing further', async () => {
    const handle = start();
    socket().simulateOpen();
    drop(socket());
    handle.writeAudio(Buffer.from([1]));
    await handle.end();
    handle.writeAudio(Buffer.from([2]));
    const count = FakeWebSocket.instances.length;
    jest.advanceTimersByTime(10_000);
    expect(FakeWebSocket.instances.length).toBe(count);
    expect(audioSent(socket())).toEqual([]);
  });
});
