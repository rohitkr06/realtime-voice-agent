import { ElevenLabsTtsProvider } from './elevenlabs-tts.provider';

function pcmStreamResponse(chunks: number[][]): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(new Uint8Array(c));
      controller.close();
    },
  });
  return new Response(stream, { status: 200 });
}

describe('ElevenLabsTtsProvider', () => {
  const originalFetch = global.fetch;
  const configService = { get: () => 'sk-el-test' } as any;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('requests the streaming PCM endpoint with output_format matching the requested sample rate', async () => {
    let capturedUrl: string | undefined;
    global.fetch = jest.fn(async (url: any) => {
      capturedUrl = String(url);
      return pcmStreamResponse([[0, 0, 1, 1]]);
    }) as any;

    const provider = new ElevenLabsTtsProvider(configService);
    await provider.synthesizeSpeech({ text: 'hello', sampleRate: 24000 }, 'sk-el-test');

    expect(capturedUrl).toContain('/stream?output_format=pcm_24000');
  });

  it('clamps to the nearest ElevenLabs-supported PCM rate for an unsupported sample rate', async () => {
    let capturedUrl: string | undefined;
    global.fetch = jest.fn(async (url: any) => {
      capturedUrl = String(url);
      return pcmStreamResponse([[0, 0]]);
    }) as any;

    const provider = new ElevenLabsTtsProvider(configService);
    await provider.synthesizeSpeech({ text: 'hello', sampleRate: 24500 }, 'sk-el-test');

    // 24500 is closer to 24000 than to 22050 or 44100.
    expect(capturedUrl).toContain('output_format=pcm_24000');
  });

  it('forwards raw PCM chunks via onChunk with no decode step (no MP3/ffmpeg involved)', async () => {
    global.fetch = jest.fn(async () => pcmStreamResponse([[1, 2], [3, 4, 5, 6]])) as any;

    const provider = new ElevenLabsTtsProvider(configService);
    const seen: Buffer[] = [];
    const result = await provider.synthesizeSpeech(
      { text: 'hello', sampleRate: 24000 },
      'sk-el-test',
      undefined,
      (chunk) => seen.push(chunk),
    );

    // read-body-chunks.spec.ts covers odd/misaligned chunk realignment in
    // depth — here both chunks are already even-length, so they pass
    // through unchanged; this just confirms the wiring end to end.
    expect(seen.map((b) => Array.from(b))).toEqual([[1, 2], [3, 4, 5, 6]]);
    expect(Array.from(result.audio)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(result.format).toBe('pcm');
    expect(result.sampleRate).toBe(24000);
  });

  it('clamps a requested speed outside 0.7-1.2 into voice_settings.speed', async () => {
    let capturedBody: any;
    global.fetch = jest.fn(async (_url: any, init: any) => {
      capturedBody = JSON.parse(init.body);
      return pcmStreamResponse([[0, 0]]);
    }) as any;

    const provider = new ElevenLabsTtsProvider(configService);
    await provider.synthesizeSpeech({ text: 'hello', speed: 2.0 }, 'sk-el-test');

    expect(capturedBody.voice_settings.speed).toBe(1.2);
  });

  it('omits voice_settings.speed entirely when no speed is requested', async () => {
    let capturedBody: any;
    global.fetch = jest.fn(async (_url: any, init: any) => {
      capturedBody = JSON.parse(init.body);
      return pcmStreamResponse([[0, 0]]);
    }) as any;

    const provider = new ElevenLabsTtsProvider(configService);
    await provider.synthesizeSpeech({ text: 'hello' }, 'sk-el-test');

    expect(capturedBody.voice_settings.speed).toBeUndefined();
  });

  it('returns silent audio with no fetch call when no API key is configured', async () => {
    global.fetch = jest.fn() as any;
    const noKeyConfig = { get: () => undefined } as any;
    const provider = new ElevenLabsTtsProvider(noKeyConfig);

    const result = await provider.synthesizeSpeech({ text: 'hello' });

    expect(global.fetch).not.toHaveBeenCalled();
    expect(result.audio.length).toBeGreaterThan(0);
  });
});
