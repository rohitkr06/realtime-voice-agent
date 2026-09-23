import { ConversationState } from './interfaces/orchestration.types';
import { INTERRUPTED_MARKER, reconcileLastTurn } from './reconcile-turn';

function stateWith(
  llmMessages: ConversationState['llmMessages'],
  transcriptHistory: ConversationState['transcriptHistory'],
): ConversationState {
  return { llmMessages, transcriptHistory } as unknown as ConversationState;
}

describe('reconcileLastTurn', () => {
  it('replaces an interrupted reply with the words actually heard', () => {
    const state = stateWith(
      [
        { role: 'user', content: 'what are your hours' },
        { role: 'assistant', content: 'We open at nine. We close at five.' },
      ],
      [
        {
          role: 'user',
          text: 'what are your hours',
          timestamp: 1,
          turnIndex: 1,
        },
        {
          role: 'assistant',
          text: 'We open at nine. We close at five.',
          timestamp: 2,
          turnIndex: 1,
        },
      ],
    );

    reconcileLastTurn(state, { heard: 'We open at nine.', dropTurn: false });

    expect(state.llmMessages).toEqual([
      { role: 'user', content: 'what are your hours' },
      { role: 'assistant', content: `We open at nine. ${INTERRUPTED_MARKER}` },
    ]);
    expect(state.transcriptHistory).toHaveLength(2);
    expect(state.transcriptHistory[1].text).toBe(
      `We open at nine. ${INTERRUPTED_MARKER}`,
    );
    expect(state.transcriptHistory[1].turnIndex).toBe(1);
  });

  it('removes a reply the caller heard none of, keeping their question', () => {
    const state = stateWith(
      [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: 'Hello there!' },
      ],
      [
        { role: 'user', text: 'hi', timestamp: 1, turnIndex: 1 },
        { role: 'assistant', text: 'Hello there!', timestamp: 2, turnIndex: 1 },
      ],
    );

    reconcileLastTurn(state, { heard: '', dropTurn: false });

    expect(state.llmMessages).toEqual([{ role: 'user', content: 'hi' }]);
    expect(state.transcriptHistory).toHaveLength(1);
  });

  it('keeps tool calls and results — they happened even if the reply was cut', () => {
    const state = stateWith(
      [
        { role: 'user', content: 'weather?' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 't', name: 'get_weather', arguments: {} }],
        },
        { role: 'tool', name: 'get_weather', toolCallId: 't', content: '{}' },
        { role: 'assistant', content: 'It is sunny and 20 degrees.' },
      ],
      [],
    );

    reconcileLastTurn(state, { heard: 'It is sunny', dropTurn: false });

    expect(state.llmMessages.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant',
    ]);
    expect(state.llmMessages[1].toolCalls).toHaveLength(1);
    expect(state.llmMessages[3].content).toBe(
      `It is sunny ${INTERRUPTED_MARKER}`,
    );
  });

  it('adds what was heard when the turn was aborted before the reply was committed', () => {
    const state = stateWith([{ role: 'user', content: 'tell me a story' }], []);
    reconcileLastTurn(state, { heard: 'Once upon a time', dropTurn: false });
    expect(state.llmMessages[1]).toEqual({
      role: 'assistant',
      content: `Once upon a time ${INTERRUPTED_MARKER}`,
    });
  });

  it('drops a superseded speculative turn entirely', () => {
    const state = stateWith(
      [
        { role: 'user', content: 'earlier' },
        { role: 'assistant', content: 'reply' },
        { role: 'user', content: 'my number is' },
      ],
      [
        { role: 'user', text: 'earlier', timestamp: 1, turnIndex: 1 },
        { role: 'assistant', text: 'reply', timestamp: 2, turnIndex: 1 },
        { role: 'user', text: 'my number is', timestamp: 3, turnIndex: 2 },
      ],
    );

    reconcileLastTurn(state, { heard: '', dropTurn: true });

    expect(state.llmMessages).toEqual([
      { role: 'user', content: 'earlier' },
      { role: 'assistant', content: 'reply' },
    ]);
    expect(state.transcriptHistory).toHaveLength(2);
  });
});
