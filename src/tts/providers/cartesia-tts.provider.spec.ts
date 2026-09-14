import { CartesiaTtsProvider } from './cartesia-tts.provider';

function pcmStreamResponse(chunks: number[][]): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(new Uint8Array(c));
      controller.close();
    },
  });
  return new Response(stream, { status: 200 });
}

describe('CartesiaTtsProvider', () => {
  const originalFetch = global.fetch;
  const configService = { get: () => 'ct-test-key' } as any;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('requests a non-sunsetted model on the current API version', async () => {
    let capturedInit: any;
    global.fetch = jest.fn(async (_url: any, init: any) => {
      capturedInit = init;
      return pcmStreamResponse([[0, 0]]);
    }) as any;

    const provider = new CartesiaTtsProvider(configService);
    await provider.synthesizeSpeech({ text: 'hello' }, 'ct-test-key');

    expect(capturedInit.headers['Cartesia-Version']).toBe('2026-08-14');
    const body = JSON.parse(capturedInit.body);
    expect(body.model_id).not.toBe('sonic-english');
    expect(body.model_id).toBe('sonic-3.6');
    expect(body.voice).toEqual({ id: expect.any(String) });
  });

  it('clamps a requested speed into generation_config.speed', async () => {
    let capturedBody: any;
    global.fetch = jest.fn(async (_url: any, init: any) => {
      capturedBody = JSON.parse(init.body);
      return pcmStreamResponse([[0, 0]]);
    }) as any;

    const provider = new CartesiaTtsProvider(configService);
    await provider.synthesizeSpeech({ text: 'hello', speed: 3 }, 'ct-test-key');

    expect(capturedBody.generation_config.speed).toBe(1.5);
  });

  it('omits generation_config entirely when no speed is requested', async () => {
    let capturedBody: any;
    global.fetch = jest.fn(async (_url: any, init: any) => {
      capturedBody = JSON.parse(init.body);
      return pcmStreamResponse([[0, 0]]);
    }) as any;

    const provider = new CartesiaTtsProvider(configService);
    await provider.synthesizeSpeech({ text: 'hello' }, 'ct-test-key');

    expect(capturedBody.generation_config).toBeUndefined();
  });

  it('returns silent audio with no fetch call when no API key is configured', async () => {
    global.fetch = jest.fn() as any;
    const noKeyConfig = { get: () => undefined } as any;
    const provider = new CartesiaTtsProvider(noKeyConfig);

    const result = await provider.synthesizeSpeech({ text: 'hello' });

    expect(global.fetch).not.toHaveBeenCalled();
    expect(result.audio.length).toBeGreaterThan(0);
  });
});
