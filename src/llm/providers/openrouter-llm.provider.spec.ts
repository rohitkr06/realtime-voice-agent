import {
  OpenRouterLlmProvider,
  OPENROUTER_DEFAULT_MODEL,
} from './openrouter-llm.provider';

function sseResponse(lines: string[]): Response {
  const bytes = new TextEncoder().encode(lines.join('\n\n') + '\n\n');
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    }),
    { status: 200 },
  );
}

function config(values: Record<string, string> = {}) {
  return { get: (key: string) => values[key] } as any;
}

describe('OpenRouterLlmProvider', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  function mockStream(lines: string[]) {
    const fetchMock = jest.fn(async () => sseResponse(lines));
    global.fetch = fetchMock as any;
    const body = () =>
      JSON.parse(
        (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1]
          .body as string,
      ) as Record<string, unknown>;
    const url = () => (fetchMock.mock.calls[0] as unknown as [string])[0];
    return { body, url };
  }

  it('calls OpenRouter with the free Nemotron model, reasoning off, and no OpenAI-only fields', async () => {
    const { body, url } = mockStream([
      ': OPENROUTER PROCESSING',
      `data: ${JSON.stringify({ model: 'nvidia/nemotron-3-ultra-550b-a55b', choices: [{ delta: { content: 'Namaste!' } }] })}`,
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 9, completion_tokens: 2 } })}`,
      'data: [DONE]',
    ]);
    const tokens: string[] = [];

    const result = await new OpenRouterLlmProvider(config()).generateResponse(
      { conversationHistory: [], userUtterance: 'hi' },
      'or-key',
      undefined,
      (t) => tokens.push(t),
    );

    expect(url()).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(body().model).toBe(OPENROUTER_DEFAULT_MODEL);
    expect(body().reasoning).toEqual({ effort: 'none' });
    expect(body()).not.toHaveProperty('service_tier');
    expect(tokens).toEqual(['Namaste!']); // keep-alive comment ignored
    // Priced as the requested :free id, not the echoed base model.
    expect(result.model).toBe(OPENROUTER_DEFAULT_MODEL);
    expect(result.usage).toEqual({ promptTokens: 9, completionTokens: 2 });
  });

  it('honours a configured model and "default" reasoning', async () => {
    const { body } = mockStream([
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}`,
      'data: [DONE]',
    ]);
    await new OpenRouterLlmProvider(
      config({
        'openrouter.model': 'meta-llama/llama-3.3-70b-instruct',
        'openrouter.reasoningEffort': 'default',
      }),
    ).generateResponse(
      { conversationHistory: [], userUtterance: 'hi' },
      'k',
      undefined,
      () => undefined,
    );

    expect(body().model).toBe('meta-llama/llama-3.3-70b-instruct');
    expect(body()).not.toHaveProperty('reasoning');
  });

  it('throws on an in-stream error (sent with HTTP 200) instead of returning a partial reply', async () => {
    mockStream([
      `data: ${JSON.stringify({ error: { code: 502, message: 'Provider returned error' }, choices: [{ delta: {}, finish_reason: 'error' }] })}`,
    ]);
    await expect(
      new OpenRouterLlmProvider(config()).generateResponse(
        { conversationHistory: [], userUtterance: 'hi' },
        'k',
        undefined,
        () => undefined,
      ),
    ).rejects.toThrow(/OpenRouter stream error \(502\)/);
  });

  it('treats an empty reply as a failure so the turn can fall back', async () => {
    mockStream(['data: [DONE]']);
    await expect(
      new OpenRouterLlmProvider(config()).generateResponse(
        { conversationHistory: [], userUtterance: 'hi' },
        'k',
        undefined,
        () => undefined,
      ),
    ).rejects.toThrow(/empty response/);
  });
});
