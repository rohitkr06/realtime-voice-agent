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

    const conversationState = {
      getOrCreate: async () => state,
      save: async () => {},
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

    return { service, executionOrder };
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
