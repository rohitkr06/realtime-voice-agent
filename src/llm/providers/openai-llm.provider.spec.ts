import { OpenAiLlmProvider } from './openai-llm.provider';

function sseResponse(events: string[], splitMidChunk = false): Response {
  const body = events.map((e) => `data: ${e}\n\n`).join('');
  const encoder = new TextEncoder();
  const bytes = encoder.encode(body);

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      if (splitMidChunk) {
        // Feed one byte at a time to exercise chunk-boundary buffering.
        for (const b of bytes) controller.enqueue(new Uint8Array([b]));
      } else {
        controller.enqueue(bytes);
      }
      controller.close();
    },
  });

  return new Response(stream, { status: 200 });
}

describe('OpenAiLlmProvider streaming', () => {
  const originalFetch = global.fetch;
  const configService = { get: () => 'sk-test' } as any;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('forwards plain-text deltas via onToken and returns the full accumulated text', async () => {
    global.fetch = jest.fn(async () =>
      sseResponse([
        JSON.stringify({
          model: 'gpt-4.1-nano',
          choices: [{ delta: { content: 'Hello' }, finish_reason: null }],
        }),
        JSON.stringify({
          choices: [{ delta: { content: ' world.' }, finish_reason: null }],
        }),
        JSON.stringify({
          choices: [{ delta: {}, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 3 },
        }),
        '[DONE]',
      ]),
    ) as any;

    const provider = new OpenAiLlmProvider(configService);
    const chunks: string[] = [];
    const result = await provider.generateResponse(
      { conversationHistory: [], userUtterance: 'hi' },
      'sk-test',
      undefined,
      (delta) => chunks.push(delta),
    );

    expect(chunks).toEqual(['Hello', ' world.']);
    expect(result.text).toBe('Hello world.');
    expect(result.finishReason).toBe('stop');
    expect(result.toolCalls).toBeUndefined();
    expect(result.usage).toEqual({ promptTokens: 10, completionTokens: 3 });
  });

  it('detects a streamed tool call, stops emitting onToken, and returns the assembled call', async () => {
    global.fetch = jest.fn(async () =>
      sseResponse(
        [
          JSON.stringify({
            model: 'gpt-4.1-nano',
            choices: [
              {
                delta: {
                  tool_calls: [
                    { index: 0, id: 'call_1', function: { name: 'get_weather', arguments: '' } },
                  ],
                },
                finish_reason: null,
              },
            ],
          }),
          JSON.stringify({
            choices: [
              {
                delta: { tool_calls: [{ index: 0, function: { arguments: '{"city":' } }] },
                finish_reason: null,
              },
            ],
          }),
          JSON.stringify({
            choices: [
              {
                delta: { tool_calls: [{ index: 0, function: { arguments: '"Paris"}' } }] },
                finish_reason: 'tool_calls',
              },
            ],
          }),
          '[DONE]',
        ],
        true, // exercise byte-at-a-time chunk-boundary buffering too
      ),
    ) as any;

    const provider = new OpenAiLlmProvider(configService);
    const chunks: string[] = [];
    const result = await provider.generateResponse(
      { conversationHistory: [], userUtterance: "what's the weather" },
      'sk-test',
      undefined,
      (delta) => chunks.push(delta),
    );

    expect(chunks).toEqual([]);
    expect(result.finishReason).toBe('tool_calls');
    expect(result.toolCalls).toEqual([
      { id: 'call_1', name: 'get_weather', arguments: { city: 'Paris' } },
    ]);
  });

  it('does not stream when onToken is omitted (existing non-streaming behavior unchanged)', async () => {
    global.fetch = jest.fn(async () =>
      new Response(
        JSON.stringify({
          model: 'gpt-4.1-nano',
          choices: [{ message: { content: 'Hi there' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 5, completion_tokens: 2 },
        }),
        { status: 200 },
      ),
    ) as any;

    const provider = new OpenAiLlmProvider(configService);
    const result = await provider.generateResponse(
      { conversationHistory: [], userUtterance: 'hi' },
      'sk-test',
    );

    expect(result.text).toBe('Hi there');
    expect(result.finishReason).toBe('stop');
  });
});
