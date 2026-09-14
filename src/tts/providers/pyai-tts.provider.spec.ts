import { PyaiTtsProvider } from './pyai-tts.provider';

function pcmStreamResponse(chunks: number[][], headers?: Record<string, string>): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(new Uint8Array(c));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers });
}

describe('PyaiTtsProvider', () => {
  const originalFetch = global.fetch;
  const configService = { get: () => 'pyai-test-key' } as any;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('posts to the Speak endpoint with the requested sample rate, streaming enabled, and Bearer auth', async () => {
    let capturedUrl: string | undefined;
    let capturedInit: any;
    global.fetch = jest.fn(async (url: any, init: any) => {
      capturedUrl = String(url);
      capturedInit = init;
      return pcmStreamResponse([[0, 0, 1, 1]]);
    }) as any;

    const provider = new PyaiTtsProvider(configService);
    await provider.synthesizeSpeech({ text: 'hello', sampleRate: 24000 }, 'pyai-test-key');

    expect(capturedUrl).toBe('https://api.pyai.com/v1/audio/speech');
    expect(capturedInit.headers.Authorization).toBe('Bearer pyai-test-key');
    const body = JSON.parse(capturedInit.body);
    expect(body).toMatchObject({
      model: 'pyai-speak',
      input: 'hello',
      response_format: 'pcm',
      sample_rate: 24000,
      stream: true,
    });
  });

  it('truncates text over the 2000-char Speak input cap instead of sending it as-is', async () => {
    let capturedBody: any;
    global.fetch = jest.fn(async (_url: any, init: any) => {
      capturedBody = JSON.parse(init.body);
      return pcmStreamResponse([[0, 0]]);
    }) as any;

    const provider = new PyaiTtsProvider(configService);
    const longText = 'a'.repeat(2500);
    await provider.synthesizeSpeech({ text: longText }, 'pyai-test-key');

    expect(capturedBody.input.length).toBe(2000);
  });

  it('forwards raw PCM chunks via onChunk with no decode step', async () => {
    global.fetch = jest.fn(async () => pcmStreamResponse([[1, 2], [3, 4, 5, 6]])) as any;

    const provider = new PyaiTtsProvider(configService);
    const seen: Buffer[] = [];
    const result = await provider.synthesizeSpeech(
      { text: 'hello', sampleRate: 24000 },
      'pyai-test-key',
      undefined,
      (chunk) => seen.push(chunk),
    );

    expect(seen.map((b) => Array.from(b))).toEqual([[1, 2], [3, 4, 5, 6]]);
    expect(Array.from(result.audio)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(result.format).toBe('pcm');
    expect(result.sampleRate).toBe(24000);
  });

  it('logs when a voice is served on PyAI\'s buffered (non-streaming) lane', async () => {
    global.fetch = jest.fn(
      async () => pcmStreamResponse([[0, 0]], { 'x-pyai-stream': 'buffered' }),
    ) as any;
    const provider = new PyaiTtsProvider(configService);
    const debugSpy = jest.spyOn((provider as any).logger, 'debug');

    await provider.synthesizeSpeech({ text: 'hello', voiceId: 'stock_hindi' }, 'pyai-test-key');

    expect(debugSpy).toHaveBeenCalledWith(expect.stringContaining('buffered lane'));
  });

  it('does not log when a voice streams normally', async () => {
    global.fetch = jest.fn(
      async () => pcmStreamResponse([[0, 0]], { 'x-pyai-stream': 'true' }),
    ) as any;
    const provider = new PyaiTtsProvider(configService);
    const debugSpy = jest.spyOn((provider as any).logger, 'debug');

    await provider.synthesizeSpeech({ text: 'hello' }, 'pyai-test-key');

    expect(debugSpy).not.toHaveBeenCalled();
  });

  it('returns silent audio with no fetch call when no API key is configured', async () => {
    global.fetch = jest.fn() as any;
    const noKeyConfig = { get: () => undefined } as any;
    const provider = new PyaiTtsProvider(noKeyConfig);

    const result = await provider.synthesizeSpeech({ text: 'hello' });

    expect(global.fetch).not.toHaveBeenCalled();
    expect(result.audio.length).toBeGreaterThan(0);
  });
});
