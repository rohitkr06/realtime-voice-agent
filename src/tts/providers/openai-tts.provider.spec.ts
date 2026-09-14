import { OpenAiTtsProvider } from './openai-tts.provider';

function pcmStreamResponse(chunks: number[][]): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(new Uint8Array(c));
      controller.close();
    },
  });
  return new Response(stream, { status: 200 });
}

describe('OpenAiTtsProvider', () => {
  const originalFetch = global.fetch;
  const configService = { get: () => 'sk-oai-test' } as any;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('forwards a requested speed within OpenAI bounds unchanged', async () => {
    let capturedBody: any;
    global.fetch = jest.fn(async (_url: any, init: any) => {
      capturedBody = JSON.parse(init.body);
      return pcmStreamResponse([[0, 0]]);
    }) as any;

    const provider = new OpenAiTtsProvider(configService);
    await provider.synthesizeSpeech({ text: 'hello', speed: 1.5 }, 'sk-oai-test');

    expect(capturedBody.speed).toBe(1.5);
  });

  it('clamps a requested speed outside 0.25-4.0', async () => {
    let capturedBody: any;
    global.fetch = jest.fn(async (_url: any, init: any) => {
      capturedBody = JSON.parse(init.body);
      return pcmStreamResponse([[0, 0]]);
    }) as any;

    const provider = new OpenAiTtsProvider(configService);
    await provider.synthesizeSpeech({ text: 'hello', speed: 10 }, 'sk-oai-test');

    expect(capturedBody.speed).toBe(4.0);
  });

  it('omits speed entirely when none is requested', async () => {
    let capturedBody: any;
    global.fetch = jest.fn(async (_url: any, init: any) => {
      capturedBody = JSON.parse(init.body);
      return pcmStreamResponse([[0, 0]]);
    }) as any;

    const provider = new OpenAiTtsProvider(configService);
    await provider.synthesizeSpeech({ text: 'hello' }, 'sk-oai-test');

    expect(capturedBody.speed).toBeUndefined();
  });
});
