import { GROQ_DEFAULT_MODEL, GroqLlmProvider } from './groq-llm.provider';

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

const config = { get: () => undefined } as any;

describe('GroqLlmProvider', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  function run(model?: string) {
    const fetchMock = jest.fn(async () =>
      sseResponse([
        `data: ${JSON.stringify({ choices: [{ delta: { content: 'Hi' } }] })}`,
        // Groq can send streamed usage under x_groq.
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], x_groq: { usage: { prompt_tokens: 12, completion_tokens: 1 } } })}`,
        'data: [DONE]',
      ]),
    );
    global.fetch = fetchMock as any;
    const result = new GroqLlmProvider(config).generateResponse(
      {
        conversationHistory: [],
        userUtterance: 'hi',
        model,
        messages: [
          { role: 'user', content: 'weather?' },
          { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'get_weather', arguments: {} }] },
          { role: 'tool', content: '{"temp":20}', toolCallId: 'c1', name: 'get_weather' },
        ],
      },
      'gsk_test',
      undefined,
      () => undefined,
    );
    const call = () => fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = () => JSON.parse(call()[1].body as string) as Record<string, any>;
    return { result, call, body };
  }

  it('calls Groq without OpenAI-only fields or message names, and reads x_groq usage', async () => {
    const { result, call, body } = run('llama-3.3-70b-versatile');
    const res = await result;

    expect(call()[0]).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(body().model).toBe('llama-3.3-70b-versatile');
    expect(body()).not.toHaveProperty('service_tier');
    expect(body()).not.toHaveProperty('reasoning_effort');
    // Groq rejects messages[].name with a 400.
    expect(body().messages.every((m: Record<string, unknown>) => !('name' in m))).toBe(true);
    expect(res.usage).toEqual({ promptTokens: 12, completionTokens: 1 });
    expect(res.model).toBe('llama-3.3-70b-versatile');
  });

  it('defaults to a model every Groq account can run', async () => {
    const { result, body } = run();
    await result;
    expect(body().model).toBe(GROQ_DEFAULT_MODEL);
    expect(GROQ_DEFAULT_MODEL).toBe('openai/gpt-oss-20b');
  });

  it('keeps GPT-OSS reasoning low and out of the reply; turns Qwen reasoning off', async () => {
    const oss = run('openai/gpt-oss-20b');
    await oss.result;
    expect(oss.body()).toMatchObject({ reasoning_effort: 'low', include_reasoning: false });

    const qwen = run('qwen/qwen3.8-27b');
    await qwen.result;
    expect(qwen.body()).toMatchObject({ reasoning_effort: 'none' });
  });
});
