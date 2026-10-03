import { LlmMessage } from '../common/types/llm.types';
import { ConversationState } from './interfaces/orchestration.types';
import { PromptBuilderService, windowHistory } from './prompt-builder.service';

const user = (content: string): LlmMessage => ({ role: 'user', content });
const assistant = (content: string): LlmMessage => ({
  role: 'assistant',
  content,
});

describe('windowHistory', () => {
  it('returns everything (minus system) when under the cap', () => {
    const msgs = [
      { role: 'system', content: 's' } as LlmMessage,
      user('a'),
      assistant('b'),
    ];
    expect(windowHistory(msgs, 10)).toEqual([user('a'), assistant('b')]);
  });

  it('keeps only the newest messages, starting on a user turn', () => {
    const msgs = [
      user('1'),
      assistant('1'),
      user('2'),
      assistant('2'),
      user('3'),
      assistant('3'),
    ];
    // Last 3 would open on assistant('2') — must advance to user('3').
    expect(windowHistory(msgs, 3)).toEqual([user('3'), assistant('3')]);
    expect(windowHistory(msgs, 4)).toEqual([
      user('2'),
      assistant('2'),
      user('3'),
      assistant('3'),
    ]);
  });

  it('never opens on an orphaned tool result', () => {
    const msgs: LlmMessage[] = [
      user('weather?'),
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 't1', name: 'get_weather', arguments: {} }],
      },
      { role: 'tool', name: 'get_weather', toolCallId: 't1', content: '{}' },
      assistant('Sunny.'),
      user('thanks'),
      assistant('Bye.'),
    ];
    const windowed = windowHistory(msgs, 4);
    expect(windowed[0]).toEqual(user('thanks'));
    expect(windowed.some((m) => m.role === 'tool')).toBe(false);
  });

  it('is disabled by a non-positive cap', () => {
    const msgs = [user('1'), assistant('1'), user('2')];
    expect(windowHistory(msgs, 0)).toEqual(msgs);
  });
});

describe('PromptBuilderService', () => {
  function build(
    llmMessages: LlmMessage[],
    maxHistory: number,
    enabledTools: string[] = [],
  ) {
    const toolRegistry = { listForPrompt: () => [] } as any;
    const config = { get: () => maxHistory } as any;
    const state = {
      llmMessages,
      enabledTools,
      dynamicVariables: {},
      systemPrompt: 'You are a test agent.',
    } as unknown as ConversationState;
    return new PromptBuilderService(toolRegistry, config).build(
      state,
      'latest',
    );
  }

  it('applies the history window to what the LLM receives', () => {
    const history = Array.from({ length: 50 }, (_, i) =>
      i % 2 ? assistant(`a${i}`) : user(`u${i}`),
    );
    const { messages } = build(history, 10);
    // system + ≤10 windowed + current user utterance
    expect(messages.length).toBeLessThanOrEqual(12);
    expect(messages[0].role).toBe('system');
    expect(messages[messages.length - 1]).toEqual(user('latest'));
  });

  it('adds the content policy only for mature agents, and the minor-safe one once locked', () => {
    const toolRegistry = { listForPrompt: () => [] } as any;
    const config = { get: () => 40 } as any;
    const state = {
      llmMessages: [],
      dynamicVariables: {},
      systemPrompt: 'You are Riya.',
    } as unknown as ConversationState;
    const builder = new PromptBuilderService(toolRegistry, config);
    const system = (mode?: 'mature' | 'minor_safe') =>
      builder.build(state, 'hi', mode).messages[0].content;

    expect(system()).not.toMatch(/Content policy/);
    expect(system('mature')).toMatch(/consenting adults/);
    expect(system('minor_safe')).toMatch(/under 18/);
    expect(system('minor_safe')).not.toMatch(/consenting adults/);
  });

  it('sets the reply word budget from the agent’s reply length, medium by default', () => {
    const builder = new PromptBuilderService(
      { listForPrompt: () => [] } as any,
      { get: () => 40 } as any,
    );
    const state = { llmMessages: [], dynamicVariables: {} } as unknown as ConversationState;
    const system = (length?: 'short' | 'medium' | 'long') =>
      builder.build(state, 'hi', undefined, length).messages[0].content;

    expect(system()).toContain('at most about 35 words');
    expect(system('short')).toContain('at most about 20 words');
    expect(system('long')).toContain('at most about 70 words');
    expect(system('long')).not.toContain('35 words');
  });

  it('does not mention the demo get_user_details tool unless it is enabled', () => {
    const { messages } = build([], 40);
    expect(messages[0].content).not.toContain('get_user_details');
  });

  it('fills {{variables}} inline and lists only unreferenced per-call extras', () => {
    const state = {
      llmMessages: [],
      enabledTools: [],
      systemPrompt: 'Help {{customer_name}} with plan {{plan}}.',
      dynamicVariables: { customer_name: 'Jordan', call_id: 'c1', account_tier: 'gold' },
    } as unknown as ConversationState;
    const prompt = new PromptBuilderService(
      { listForPrompt: () => [] } as any,
      { get: () => 40 } as any,
    ).build(state, 'hi').messages[0].content;

    expect(prompt).toContain('Help Jordan with plan {{plan}}.');
    expect(prompt).toContain('Call context:\n- account_tier: gold');
    expect(prompt).not.toContain('customer_name: Jordan');
    expect(prompt).not.toContain('call_id');
  });
});
