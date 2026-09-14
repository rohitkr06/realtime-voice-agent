import { CartesiaTtsProvider } from './cartesia-tts.provider';
import WebSocketModule from 'ws';

type Handler = (...args: any[]) => void;

jest.mock('ws', () => {
  /** Minimal fake of the `ws` WebSocket used by CartesiaTtsProvider —
   *  captures the request it was sent and lets tests drive it via
   *  simulated messages. */
  class FakeWebSocket {
    static instances: FakeWebSocket[] = [];
    static OPEN = 1;
    static CONNECTING = 0;

    readyState = FakeWebSocket.CONNECTING;
    url: string;
    opts: any;
    sent: string[] = [];
    private handlers: Record<string, Handler[]> = {};

    constructor(url: string, opts: any) {
      this.url = url;
      this.opts = opts;
      FakeWebSocket.instances.push(this);
    }

    on(event: string, cb: Handler) {
      (this.handlers[event] ??= []).push(cb);
      return this;
    }

    send(data: string) {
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

    simulateMessage(obj: unknown) {
      this.emit('message', Buffer.from(JSON.stringify(obj)));
    }

    lastSentRequest(): any {
      return JSON.parse(this.sent[this.sent.length - 1]!);
    }
  }
  return { __esModule: true, default: FakeWebSocket };
});

const FakeWebSocket = WebSocketModule as unknown as {
  instances: any[];
};

describe('CartesiaTtsProvider', () => {
  const configService = { get: () => 'ct-test-key' } as any;

  beforeEach(() => {
    FakeWebSocket.instances = [];
  });

  function latestSocket(): any {
    return FakeWebSocket.instances[FakeWebSocket.instances.length - 1]!;
  }

  it('opens the current WebSocket version and requests timestamps on a non-sunsetted model', async () => {
    const provider = new CartesiaTtsProvider(configService);
    const promise = provider.synthesizeSpeech({ text: 'hello' }, 'ct-test-key');

    const socket = latestSocket();
    expect(socket.url).toContain('cartesia_version=2026-08-14');
    expect(socket.opts.headers['X-API-Key']).toBe('ct-test-key');
    socket.simulateOpen();

    const req = socket.lastSentRequest();
    expect(req.model_id).toBe('sonic-3.6');
    expect(req.model_id).not.toBe('sonic-english');
    expect(req.add_timestamps).toBe(true);
    expect(req.voice).toEqual({ id: expect.any(String) });

    socket.simulateMessage({ type: 'done' });
    await promise;
  });

  it('decodes base64 chunk messages and forwards them via onChunk', async () => {
    const provider = new CartesiaTtsProvider(configService);
    const seen: Buffer[] = [];
    const promise = provider.synthesizeSpeech(
      { text: 'hello' },
      'ct-test-key',
      undefined,
      (chunk) => seen.push(chunk),
    );

    const socket = latestSocket();
    socket.simulateOpen();
    const audioB64 = Buffer.from([1, 2, 3, 4]).toString('base64');
    socket.simulateMessage({ type: 'chunk', data: audioB64 });
    socket.simulateMessage({ type: 'done' });

    const result = await promise;
    expect(seen).toEqual([Buffer.from([1, 2, 3, 4])]);
    expect(Array.from(result.audio)).toEqual([1, 2, 3, 4]);
  });

  it('converts word_timestamps into ms offsets, forwards incrementally, and returns them all on done', async () => {
    const provider = new CartesiaTtsProvider(configService);
    const batches: any[] = [];
    const promise = provider.synthesizeSpeech(
      { text: 'hello world' },
      'ct-test-key',
      undefined,
      undefined,
      (words) => batches.push(words),
    );

    const socket = latestSocket();
    socket.simulateOpen();
    socket.simulateMessage({
      type: 'timestamps',
      word_timestamps: { words: ['Hello', 'world'], start: [0, 0.5], end: [0.4, 0.9] },
    });
    socket.simulateMessage({ type: 'done' });

    const result = await promise;
    expect(batches).toEqual([
      [
        { word: 'Hello', startMs: 0, endMs: 400 },
        { word: 'world', startMs: 500, endMs: 900 },
      ],
    ]);
    expect(result.wordTimestamps).toEqual(batches[0]);
  });

  it('rejects with the provider error message on an error frame', async () => {
    const provider = new CartesiaTtsProvider(configService);
    const promise = provider.synthesizeSpeech({ text: 'hello' }, 'ct-test-key');

    const socket = latestSocket();
    socket.simulateOpen();
    socket.simulateMessage({ type: 'error', message: 'bad voice', error_code: 'invalid_voice' });

    await expect(promise).rejects.toThrow(/bad voice/);
  });

  it('rejects immediately without opening a socket when the signal is already aborted', async () => {
    const provider = new CartesiaTtsProvider(configService);
    const controller = new AbortController();
    controller.abort();

    await expect(
      provider.synthesizeSpeech({ text: 'hello' }, 'ct-test-key', controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('clamps a requested speed into generation_config.speed', async () => {
    const provider = new CartesiaTtsProvider(configService);
    const promise = provider.synthesizeSpeech({ text: 'hello', speed: 3 }, 'ct-test-key');

    const socket = latestSocket();
    socket.simulateOpen();
    expect(socket.lastSentRequest().generation_config.speed).toBe(1.5);
    socket.simulateMessage({ type: 'done' });
    await promise;
  });

  it('returns silent audio with no socket opened when no API key is configured', async () => {
    const noKeyConfig = { get: () => undefined } as any;
    const provider = new CartesiaTtsProvider(noKeyConfig);

    const result = await provider.synthesizeSpeech({ text: 'hello' });

    expect(FakeWebSocket.instances.length).toBe(0);
    expect(result.audio.length).toBeGreaterThan(0);
  });
});
