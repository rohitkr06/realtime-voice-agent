import { OrchestratorService } from './orchestrator.service';
import { ConversationState } from './interfaces/orchestration.types';

/**
 * Parallel tool execution (Stage 5 of the runtime-hardening pass): when a
 * single LLM response returns multiple independent tool calls, they must
 * run concurrently (Promise.all), not additively via a sequential loop —
 * and the result-to-call correspondence must still hold by index even when
 * a faster call resolves before a slower one ahead of it.
 */
describe('OrchestratorService parallel tool execution', () => {
  function makeState(): ConversationState {
    return {
      callId: 'call-1',
      roomName: 'room-1',
      dynamicVariables: {},
      transcriptHistory: [],
      llmMessages: [],
      toolCallHistory: [],
      currentStep: 'listening',
      retryCount: 0,
      startedAt: Date.now(),
      updatedAt: Date.now(),
    };
  }

  function makeService(toolDurationsMs: Record<string, number>) {
    const state = makeState();

    const configService = {
      get: (key: string) => {
        if (key === 'orchestration.fallbackResponse') return 'fallback';
        if (key === 'orchestration.maxToolLoops') return 3;
        return undefined;
      },
    };

    let loop = 0;
    const llmService = {
      generateResponse: async () => {
        loop += 1;
        if (loop === 1) {
          return {
            text: '',
            toolCalls: [
              { id: 'call_slow', name: 'slow', arguments: {} },
              { id: 'call_fast', name: 'fast', arguments: {} },
            ],
            finishReason: 'tool_calls' as const,
          };
        }
        return { text: 'Done.', finishReason: 'stop' as const };
      },
    };

    let saveCount = 0;
    const conversationState = {
      getOrCreate: async () => state,
      save: async () => {
        saveCount += 1;
      },
    };

    const promptBuilder = { build: () => ({ messages: [], tools: [] }) };
    const toolRegistry = { validateToolCall: () => undefined };

    const executionOrder: string[] = [];
    const toolExecution = {
      execute: async (name: string) => {
        await new Promise((r) => setTimeout(r, toolDurationsMs[name] ?? 0));
        executionOrder.push(name);
        return { success: true, toolName: name, output: { name } };
      },
    };

    const responsePlanner = {
      plan: (p: { llmText: string }) => ({ speakableText: p.llmText || 'ok', source: 'llm' }),
    };
    const guardrailService = { check: (text: string) => ({ allowed: true, text }) };
    const eventLogger = { log: async () => {} };

    const service = new OrchestratorService(
      configService as any,
      llmService as any,
      conversationState as any,
      promptBuilder as any,
      toolRegistry as any,
      toolExecution as any,
      responsePlanner as any,
      guardrailService as any,
      eventLogger as any,
    );

    return { service, executionOrder, getSaveCount: () => saveCount };
  }

  it('runs independent tool calls concurrently, not additively', async () => {
    const { service, executionOrder } = makeService({ slow: 60, fast: 5 });

    const start = Date.now();
    const result = await service.handleUserTurn({
      callId: 'call-1',
      roomName: 'room-1',
      userUtterance: 'do two things',
    });
    const elapsed = Date.now() - start;

    // Sequential would be ~65ms+; concurrent should land close to the
    // slower call alone (~60ms), well under the additive sum.
    expect(elapsed).toBeLessThan(120);
    expect(result.toolCallsExecuted.sort()).toEqual(['fast', 'slow']);
    // Fast genuinely finishes first even though it was the second call.
    expect(executionOrder).toEqual(['fast', 'slow']);
  });

  it('preserves result-to-call correspondence by index regardless of completion order', async () => {
    const { service } = makeService({ slow: 40, fast: 2 });

    const result = await service.handleUserTurn({
      callId: 'call-1',
      roomName: 'room-1',
      userUtterance: 'do two things',
    });

    // toolCallsExecuted is derived from results in original call order
    // (slow was call index 0, fast was index 1), not completion order.
    expect(result.toolCallsExecuted).toEqual(['slow', 'fast']);
  });
});

/**
 * Conversation-state save reduction (Stage 6): a turn with one tool round
 * used to persist 4 times before its final save (top-of-turn, pre-tool
 * "tool_running", inside executeToolCalls, post-tool "thinking") — the
 * middle two collapsed into the existing post-tool save, since nothing
 * reads the intermediate "tool_running" step back for crash recovery.
 * The top-of-turn save went too (2026-09-23): it sat between end-of-turn and
 * the LLM request, and every exit path saves the full state anyway.
 */
describe('OrchestratorService conversation-state save count', () => {
  function makeState(): ConversationState {
    return {
      callId: 'call-1',
      roomName: 'room-1',
      dynamicVariables: {},
      transcriptHistory: [],
      llmMessages: [],
      toolCallHistory: [],
      currentStep: 'listening',
      retryCount: 0,
      startedAt: Date.now(),
      updatedAt: Date.now(),
    };
  }

  it('saves 2 times for a 1-tool-call turn, none before the first LLM call', async () => {
    const state = makeState();
    let saveCount = 0;
    let loop = 0;

    const service = new OrchestratorService(
      {
        get: (key: string) =>
          key === 'orchestration.fallbackResponse'
            ? 'fallback'
            : key === 'orchestration.maxToolLoops'
              ? 3
              : undefined,
      } as any,
      {
        generateResponse: async () => {
          loop += 1;
          if (loop === 1) {
            expect(saveCount).toBe(0);
            return {
              text: '',
              toolCalls: [{ id: 'c1', name: 'only', arguments: {} }],
              finishReason: 'tool_calls' as const,
            };
          }
          return { text: 'Done.', finishReason: 'stop' as const };
        },
      } as any,
      {
        getOrCreate: async () => state,
        save: async () => {
          saveCount += 1;
        },
      } as any,
      { build: () => ({ messages: [], tools: [] }) } as any,
      { validateToolCall: () => undefined } as any,
      { execute: async (name: string) => ({ success: true, toolName: name, output: {} }) } as any,
      { plan: (p: { llmText: string }) => ({ speakableText: p.llmText || 'ok', source: 'llm' }) } as any,
      { check: (text: string) => ({ allowed: true, text }) } as any,
      { log: async () => {} } as any,
    );

    await service.handleUserTurn({
      callId: 'call-1',
      roomName: 'room-1',
      userUtterance: 'do one thing',
    });

    expect(saveCount).toBe(2);
  });
});

/**
 * Turn serialization + barge-in reconciliation. A persisted store is
 * simulated by cloning on load/save, so a turn that loads before its
 * predecessor saves really would lose that predecessor's messages.
 */
describe('OrchestratorService turn serialization and reconciliation', () => {
  function makeHarness(
    llm: (signal?: AbortSignal) => Promise<unknown>,
    check: (text: string, policy?: unknown) => Promise<unknown> = async (text) => ({
      allowed: true,
      text,
    }),
  ) {
    let stored: ConversationState = {
      callId: 'call-1',
      roomName: 'room-1',
      dynamicVariables: {},
      transcriptHistory: [],
      llmMessages: [],
      toolCallHistory: [],
      currentStep: 'listening',
      retryCount: 0,
      startedAt: Date.now(),
      updatedAt: Date.now(),
    };
    const clone = (s: ConversationState) =>
      JSON.parse(JSON.stringify(s)) as ConversationState;
    const llmCalls: string[] = [];

    const service = new OrchestratorService(
      { get: () => undefined } as any,
      {
        generateResponse: async (req: { userUtterance: string }, _p: unknown, _k: unknown, signal?: AbortSignal) => {
          llmCalls.push(req.userUtterance);
          return llm(signal);
        },
      } as any,
      {
        getOrCreate: async () => clone(stored),
        save: async (s: ConversationState) => {
          stored = clone(s);
        },
      } as any,
      { build: () => ({ messages: [], tools: [] }) } as any,
      { validateToolCall: () => undefined } as any,
      { execute: async () => ({ success: true, toolName: 'x' }) } as any,
      { plan: (p: { llmText: string }) => ({ speakableText: p.llmText, source: 'llm' }) } as any,
      { check } as any,
      { log: () => undefined } as any,
    );
    return { service, llmCalls, stored: () => stored };
  }

  const input = (utterance: string, turnId: number, extra = {}) => ({
    callId: 'call-1',
    roomName: 'room-1',
    userUtterance: utterance,
    turnId,
    ...extra,
  });

  it('rewrites an interrupted reply to what was heard, on the next turn', async () => {
    const { service, stored } = makeHarness(async () => ({
      text: 'We open at nine. We close at five.',
      finishReason: 'stop',
    }));

    await service.handleUserTurn(input('hours?', 1));
    await service.handleUserTurn(
      input('and weekends?', 2, {
        reconcilePrevious: { turnId: 1, heard: 'We open at nine.', dropTurn: false },
      }),
    );

    expect(stored().llmMessages.map((m) => m.content)).toEqual([
      'hours?',
      'We open at nine. [interrupted by caller]',
      'and weekends?',
      'We open at nine. We close at five.',
    ]);
  });

  it('waits for an aborted turn to save before the next turn loads state', async () => {
    const abort = new AbortController();
    const { service, stored } = makeHarness(
      (signal) =>
        new Promise((resolve, reject) => {
          if (!signal) return resolve({ text: 'Answer.', finishReason: 'stop' });
          signal.addEventListener('abort', () =>
            setTimeout(() => reject(new DOMException('Aborted', 'AbortError')), 20),
          );
        }),
    );

    const speculative = service.handleUserTurn(input('my number is', 1), undefined, abort.signal);
    await new Promise((r) => setTimeout(r, 0));
    abort.abort();
    // Starts while turn 1 is still unwinding; must still see (and drop) it.
    const real = service.handleUserTurn(
      input('my number is 555 1234', 2, {
        reconcilePrevious: { turnId: 1, heard: '', dropTurn: true },
      }),
    );
    await Promise.all([speculative, real]);

    expect(stored().llmMessages.map((m) => m.content)).toEqual([
      'my number is 555 1234',
      'Answer.',
    ]);
  });

  it('records the greeting ahead of the first turn without shifting turn numbers', async () => {
    const { service, stored } = makeHarness(async () => ({
      text: 'Sure, I can help.',
      finishReason: 'stop',
    }));

    // Queued first (greeting audio started); the caller's turn lands after it.
    const greeting = service.recordAgentUtterance(
      { callId: 'call-1', roomName: 'room-1' },
      'Namaste! How can I help?',
      1,
    );
    const turn = service.handleUserTurn(input('I need help', 1));
    await Promise.all([greeting, turn]);

    expect(stored().llmMessages.map((m) => m.content)).toEqual([
      'Namaste! How can I help?',
      'I need help',
      'Sure, I can help.',
    ]);
    expect(stored().transcriptHistory.map((e) => [e.role, e.turnIndex])).toEqual([
      ['assistant', 0],
      ['user', 1],
      ['assistant', 1],
    ]);
  });

  it('never "fixes" a turn that did not commit, and skips the LLM when already aborted', async () => {
    const { service, stored, llmCalls } = makeHarness(async () => ({
      text: 'Full reply.',
      finishReason: 'stop',
    }));
    await service.handleUserTurn(input('first', 1));

    const aborted = new AbortController();
    aborted.abort();
    await service.handleUserTurn(input('superseded', 2), undefined, aborted.signal);
    // Turn 2 never committed, so a fix-up aimed at it must not touch turn 1.
    await service.handleUserTurn(
      input('third', 3, { reconcilePrevious: { turnId: 2, heard: '', dropTurn: true } }),
    );

    expect(llmCalls).toEqual(['first', 'third']);
    expect(stored().llmMessages.map((m) => m.content)).toEqual([
      'first',
      'Full reply.',
      'third',
      'Full reply.',
    ]);
  });

  it('hands the call provider and BYOK key to the guardrail, and speaks its refusal on a classifier timeout', async () => {
    const seen: unknown[] = [];
    const { service, stored } = makeHarness(
      async () => ({ text: 'You are legally entitled to a refund.', finishReason: 'stop' }),
      async (_text, policy) => {
        seen.push(policy);
        return { allowed: false, text: 'REFUSAL', reason: 'classifier_timeout' };
      },
    );
    const result = await service.handleUserTurn(
      input('refund?', 1, { llmProvider: 'openai', llmApiKey: 'sk-byok' }),
    );
    expect(seen[0]).toMatchObject({ llmProvider: 'openai', llmApiKey: 'sk-byok' });
    expect(result.speakableText).toBe('REFUSAL');
    expect(stored().llmMessages.at(-1)?.content).toBe('REFUSAL');
  });
});
