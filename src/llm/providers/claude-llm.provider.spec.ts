import { ClaudeLlmProvider } from './claude-llm.provider';

function sseResponse(events: string[]): Response {
  const body = events.map((e) => `data: ${e}\n\n`).join('');
  const encoder = new TextEncoder();
  const bytes = encoder.encode(body);

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });

  return new Response(stream, { status: 200 });
}

describe('ClaudeLlmProvider streaming', () => {
  const originalFetch = global.fetch;
  const configService = { get: () => 'sk-ant-test' } as any;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('forwards text_delta chunks via onToken and returns the full accumulated text', async () => {
    global.fetch = jest.fn(async () =>
      sseResponse([
        JSON.stringify({
          type: 'message_start',
          message: {
            model: 'claude-haiku-4-5-20251001',
            usage: { input_tokens: 12 },
          },
        }),
        JSON.stringify({
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'text' },
        }),
        JSON.stringify({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: 'Hello' },
        }),
        JSON.stringify({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: ' there.' },
        }),
        JSON.stringify({ type: 'content_block_stop', index: 0 }),
        JSON.stringify({
          type: 'message_delta',
          delta: { stop_reason: 'end_turn' },
          usage: { output_tokens: 4 },
        }),
        JSON.stringify({ type: 'message_stop' }),
      ]),
    ) as any;

    const provider = new ClaudeLlmProvider(configService);
    const chunks: string[] = [];
    const result = await provider.generateResponse(
      { conversationHistory: [], userUtterance: 'hi' },
      'sk-ant-test',
      undefined,
      (delta) => chunks.push(delta),
    );

    expect(chunks).toEqual(['Hello', ' there.']);
    expect(result.text).toBe('Hello there.');
    expect(result.finishReason).toBe('stop');
    expect(result.usage).toEqual({ promptTokens: 12, completionTokens: 4 });
  });

  it('anchors a history that opens on the agent greeting with a user turn', async () => {
    const fetchMock = jest.fn(async () =>
      sseResponse([
        JSON.stringify({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: 'Hi!' },
        }),
        JSON.stringify({ type: 'message_stop' }),
      ]),
    );
    global.fetch = fetchMock as any;

    await new ClaudeLlmProvider(configService).generateResponse(
      {
        conversationHistory: [],
        userUtterance: 'hi',
        messages: [
          { role: 'system', content: 'Be brief.' },
          { role: 'assistant', content: 'Namaste! How can I help?' },
          { role: 'user', content: 'hi' },
        ],
      },
      'sk-ant-test',
      undefined,
      () => undefined,
    );

    const sent = JSON.parse(
      (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1]
        .body as string,
    ) as { messages: { role: string }[] };
    expect(sent.messages.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'user',
    ]);
  });

  it('detects a streamed tool_use block, stops emitting onToken, and returns the assembled call', async () => {
    global.fetch = jest.fn(async () =>
      sseResponse([
        JSON.stringify({
          type: 'message_start',
          message: {
            model: 'claude-haiku-4-5-20251001',
            usage: { input_tokens: 8 },
          },
        }),
        JSON.stringify({
          type: 'content_block_start',
          index: 0,
          content_block: {
            type: 'tool_use',
            id: 'tool_1',
            name: 'get_weather',
          },
        }),
        JSON.stringify({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'input_json_delta', partial_json: '{"city":' },
        }),
        JSON.stringify({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'input_json_delta', partial_json: '"Paris"}' },
        }),
        JSON.stringify({ type: 'content_block_stop', index: 0 }),
        JSON.stringify({
          type: 'message_delta',
          delta: { stop_reason: 'tool_use' },
          usage: { output_tokens: 6 },
        }),
      ]),
    ) as any;

    const provider = new ClaudeLlmProvider(configService);
    const chunks: string[] = [];
    const result = await provider.generateResponse(
      { conversationHistory: [], userUtterance: "what's the weather" },
      'sk-ant-test',
      undefined,
      (delta) => chunks.push(delta),
    );

    expect(chunks).toEqual([]);
    expect(result.finishReason).toBe('tool_calls');
    expect(result.toolCalls).toEqual([
      { id: 'tool_1', name: 'get_weather', arguments: { city: 'Paris' } },
    ]);
  });
});
