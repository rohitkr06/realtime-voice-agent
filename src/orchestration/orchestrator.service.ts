import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LlmMessage, LlmToolCall } from '../common/types/llm.types';
import { LlmService } from '../llm/llm.service';
import { ConversationStateService } from './conversation-state.service';
import { PromptBuilderService } from './prompt-builder.service';
import { ToolRegistryService } from './tool-registry.service';
import { ToolExecutionService } from './tool-execution.service';
import { ResponsePlannerService } from './response-planner.service';
import { GuardrailService } from './guardrail.service';
import { EventLoggerService } from './event-logger.service';
import {
  ConversationState,
  OrchestrationTurnInput,
  OrchestrationTurnResult,
  ToolExecutionResult,
} from './interfaces/orchestration.types';
import { ToolExecutionContext } from './interfaces/tool-execution-context.interface';
import { resolveExecutionFiller } from './tools/execution-filler';
import { reconcileLastTurn } from './reconcile-turn';
import { readableProviderError } from '../common/utils/readable-provider-error';
import type { ConversationStateCreateParams } from './interfaces/conversation-state-repository.interface';

export interface ToolLiveEvent {
  id: string;
  name: string;
  status: 'running' | 'ok' | 'error';
  latencyMs?: number;
  args?: unknown;
  output?: unknown;
  error?: string;
}

export interface OrchestrationTurnHooks {
  /**
   * Called once per tool round before tools execute.
   * Should return quickly after *starting* filler playback (do not await full TTS).
   */
  onBeforeToolExecution?: (info: {
    toolNames: string[];
    fillerText: string | null;
  }) => Promise<void>;
  /** Per-tool lifecycle (running → ok/error), for live surfacing in the UI. */
  onToolEvent?: (event: ToolLiveEvent) => void;
  /**
   * Streamed plain-text deltas from the LLM response, as they arrive — only
   * fires for a plain conversational turn (a turn that resolves to a tool
   * call never streams text; the caller gets the complete result as usual).
   * Lets the caller start speaking sentence 1 while the LLM is still
   * generating the rest of the reply.
   */
  onAssistantTextChunk?: (chunk: string) => void;
  /** Fires before every LLM request in the turn: loop 1, then once per tool round. */
  onLlmRequestStart?: (loop: number) => void;
  /** The LLM failed before its first token and the turn moved to `next`. */
  onLlmFallback?: (failed: string, next: string, error: Error) => void;
}

/**
 * Generic turn pipeline:
 * state → prompt → LLM → (tool loop) → ResponsePlanner → speakable text.
 *
 * Tool-specific behavior lives in AgentTool implementations + ResponsePlanner
 * fallbacks — not in this service.
 */
@Injectable()
export class OrchestratorService {
  private readonly logger = new Logger(OrchestratorService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly llmService: LlmService,
    private readonly conversationState: ConversationStateService,
    private readonly promptBuilder: PromptBuilderService,
    private readonly toolRegistry: ToolRegistryService,
    private readonly toolExecution: ToolExecutionService,
    private readonly responsePlanner: ResponsePlannerService,
    private readonly guardrailService: GuardrailService,
    private readonly eventLogger: EventLoggerService,
  ) {}

  /** Tail of each call's turn chain — see handleUserTurn. */
  private readonly turnChains = new Map<string, Promise<unknown>>();
  /** Last turnId per call whose messages reached conversation state. */
  private readonly committedTurns = new Map<string, number>();

  /**
   * Turns of one call run strictly one after another. Each turn loads the
   * whole conversation state and saves it back, so an aborted turn still
   * unwinding could otherwise save after its successor loaded — silently
   * dropping one of them, and making any history fix-up (reconcilePrevious)
   * race. An aborted turn unwinds in milliseconds, so the wait is negligible.
   */
  handleUserTurn(
    input: OrchestrationTurnInput,
    hooks?: OrchestrationTurnHooks,
    signal?: AbortSignal,
  ): Promise<OrchestrationTurnResult> {
    return this.serialized(input.callId, () =>
      this.runTurn(input, hooks, signal),
    );
  }

  /**
   * Record something the agent said outside a turn — the greeting — in both
   * the LLM history and the transcript. It is spoken before any user turn,
   * so no turn ever committed it: the call-logs transcript opened on the
   * caller's first line, and the model didn't know it had already greeted.
   * turnIndex 0 keeps it out of per-turn numbering (turns start at 1).
   */
  recordAgentUtterance(
    params: ConversationStateCreateParams,
    text: string,
    timestamp: number,
  ): Promise<void> {
    return this.serialized(params.callId, async () => {
      const state = await this.conversationState.getOrCreate(params);
      state.llmMessages.push({ role: 'assistant', content: text });
      state.transcriptHistory.push({
        role: 'assistant',
        text,
        timestamp,
        turnIndex: 0,
      });
      await this.conversationState.save(state);
    });
  }

  /** Run `work` after everything already queued for this call has settled. */
  private async serialized<T>(
    callId: string,
    work: () => Promise<T>,
  ): Promise<T> {
    const previous = this.turnChains.get(callId) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(work);
    this.turnChains.set(callId, run);
    try {
      return await run;
    } finally {
      if (this.turnChains.get(callId) === run) {
        this.turnChains.delete(callId);
      }
    }
  }

  /** Forget per-call bookkeeping. Called when the session ends. */
  releaseCall(callId: string): void {
    this.committedTurns.delete(callId);
  }

  private async runTurn(
    input: OrchestrationTurnInput,
    hooks?: OrchestrationTurnHooks,
    signal?: AbortSignal,
  ): Promise<OrchestrationTurnResult> {
    const startedAt = Date.now();
    const fallback =
      this.configService.get<string>('orchestration.fallbackResponse') ??
      "I'm sorry, I had trouble with that. Could you try again?";
    const maxLoops =
      this.configService.get<number>('orchestration.maxToolLoops') ?? 3;

    this.logger.log(
      `[${input.callId}] Turn start: "${input.userUtterance}" agentId=${input.agentId ?? 'none'} enabledTools=${JSON.stringify(input.enabledTools ?? null)}`,
    );

    const state = await this.conversationState.getOrCreate({
      callId: input.callId,
      roomName: input.roomName,
      agentId: input.agentId,
      participantId: input.participantId,
      dynamicVariables: input.dynamicVariables,
      enabledTools: input.enabledTools,
      toolConfigs: input.toolConfigs,
      systemPrompt: input.systemPrompt,
      llmProvider: input.llmProvider,
      disallowedTopics: input.disallowedTopics,
    });
    // In front of the LLM request: a database read on the call's first turn,
    // memory after that (see ConversationStateService).
    this.logger.log(
      `[${input.callId}] Conversation state ready in ${Date.now() - startedAt}ms`,
    );

    // Only if that turn actually committed: one superseded while it was still
    // queued behind the lock never wrote anything, and "fixing" the turn
    // before it would corrupt a turn the caller heard in full.
    const fix = input.reconcilePrevious;
    if (fix && this.committedTurns.get(input.callId) === fix.turnId) {
      reconcileLastTurn(state, fix);
    }

    // Superseded while waiting for the previous turn to unwind — don't spend
    // an LLM call on it. The caller discards the result by generation id.
    if (signal?.aborted) {
      if (fix) await this.conversationState.save(state);
      return {
        speakableText: '',
        toolCallsExecuted: [],
        finishReason: 'error',
      };
    }

    // Not saved yet: nothing reads the persisted step mid-turn, and a DB
    // round-trip here sits directly in front of the LLM request. Every exit
    // path below saves the whole state.
    state.lastUserUtterance = input.userUtterance;
    state.currentStep = 'thinking';

    this.eventLogger.log(input.callId, 'orchestration_start', {
      roomName: input.roomName,
      participantId: input.participantId,
      data: {
        userUtterance: input.userUtterance,
        enabledTools: input.enabledTools,
        agentId: input.agentId,
      },
    });

    try {
      const { messages, tools } = this.promptBuilder.build(
        state,
        input.userUtterance,
        input.contentMode,
        input.replyLength,
        input.knowledgeContext,
      );

      this.logger.log(
        `[${input.callId}] Prompt built: messages=${messages.length} tools=[${tools.map((t) => t.name).join(', ')}]`,
      );

      this.eventLogger.log(input.callId, 'prompt_built', {
        roomName: input.roomName,
        data: {
          messageCount: messages.length,
          toolCount: tools.length,
          toolNames: tools.map((t) => t.name),
        },
      });

      // Append user turn to durable message history once.
      state.llmMessages.push({ role: 'user', content: input.userUtterance });
      // Every exit path from here saves, so this turn's messages will land.
      if (input.turnId !== undefined) {
        this.committedTurns.set(input.callId, input.turnId);
      }
      const userTurnIndex =
        state.transcriptHistory.filter((e) => e.role === 'user').length + 1;
      state.transcriptHistory.push({
        role: 'user',
        text: input.userUtterance,
        timestamp: Date.now(),
        turnIndex: userTurnIndex,
      });

      let workingMessages = [...messages];
      let toolResults: ToolExecutionResult[] = [];
      let lastText = '';
      let loops = 0;

      // Token usage summed across every LLM call in this turn (the loop may call
      // the LLM multiple times when tools are involved).
      let promptTokens = 0;
      let completionTokens = 0;
      let usageModel: string | undefined;
      let sawUsage = false;

      while (loops < maxLoops) {
        loops += 1;
        this.logger.log(
          `[${input.callId}] LLM loop ${loops}/${maxLoops} starting`,
        );
        hooks?.onLlmRequestStart?.(loops);

        const llmRequest = {
          conversationHistory: state.llmMessages,
          userUtterance: input.userUtterance,
          messages: workingMessages,
          tools,
          temperature: input.llmTemperature,
          model: input.llmModel,
        };
        const primaryLlm = input.llmProvider ?? state.llmProvider;
        let llmResponse = input.llmFallback?.length
          ? await this.llmService.generateWithFallback(
              llmRequest,
              [
                { provider: primaryLlm ?? '', apiKey: input.llmApiKey },
                ...input.llmFallback,
              ].filter((r) => r.provider),
              signal,
              hooks?.onAssistantTextChunk,
              hooks?.onLlmFallback,
            )
          : await this.llmService.generateResponse(
              llmRequest,
              primaryLlm,
              input.llmApiKey,
              signal,
              hooks?.onAssistantTextChunk,
            );

        this.logger.log(
          `[${input.callId}] LLM loop ${loops} done: finishReason=${llmResponse.finishReason} textLen=${(llmResponse.text ?? '').length} toolCalls=${JSON.stringify((llmResponse.toolCalls ?? []).map((c) => ({ name: c.name, args: c.arguments })))}`,
        );

        this.eventLogger.log(input.callId, 'llm_response', {
          roomName: input.roomName,
          data: {
            text: llmResponse.text,
            toolCalls: llmResponse.toolCalls,
            finishReason: llmResponse.finishReason,
            model: llmResponse.model,
          },
        });

        if (llmResponse.usage) {
          promptTokens += llmResponse.usage.promptTokens || 0;
          completionTokens += llmResponse.usage.completionTokens || 0;
          sawUsage = true;
        }
        if (llmResponse.model) usageModel = llmResponse.model;

        lastText = llmResponse.text ?? '';

        if (!llmResponse.toolCalls?.length) {
          this.logger.log(
            `[${input.callId}] No tool calls — proceeding to response planner`,
          );
          break;
        }

        this.logger.log(
          `[${input.callId}] Executing ${llmResponse.toolCalls.length} tool call(s): ${llmResponse.toolCalls.map((c) => c.name).join(', ')}`,
        );

        // Not persisted separately — this step transition has no crash-
        // recovery reader today, and the round's actual results get one
        // combined save below instead of two round trips per tool round.
        state.currentStep = 'tool_running';

        const toolNames = llmResponse.toolCalls.map((c) => c.name);
        const filler = resolveExecutionFiller(
          toolNames,
          input.toolConfigs ?? state.toolConfigs,
        );

        if (filler) {
          this.logger.log(
            `[${input.callId}] Filler for ${filler.toolName}: "${filler.text}"`,
          );
        } else {
          this.logger.log(
            `[${input.callId}] No execution filler for tools=[${toolNames.join(', ')}]`,
          );
        }

        if (hooks?.onBeforeToolExecution) {
          await hooks.onBeforeToolExecution({
            toolNames,
            fillerText: filler?.text ?? null,
          });
        }

        const assistantToolMessage: LlmMessage = {
          role: 'assistant',
          content: llmResponse.text || '',
          toolCalls: llmResponse.toolCalls,
        };
        state.llmMessages.push(assistantToolMessage);
        workingMessages = [...workingMessages, assistantToolMessage];

        const roundResults = await this.executeToolCalls(
          llmResponse.toolCalls,
          state,
          input,
          hooks,
          signal,
        );
        toolResults = [...toolResults, ...roundResults];

        for (const result of roundResults) {
          this.logger.log(
            `[${input.callId}] Tool result ${result.toolName}: success=${result.success}${result.error ? ` error=${result.error}` : ''}`,
          );
        }

        for (let i = 0; i < llmResponse.toolCalls.length; i++) {
          const call = llmResponse.toolCalls[i];
          const result = roundResults[i];
          const toolMessage: LlmMessage = {
            role: 'tool',
            name: call.name,
            toolCallId: call.id ?? `call_${i}`,
            content: JSON.stringify(
              result.success
                ? { success: true, output: result.output }
                : { success: false, error: result.error },
            ),
          };
          state.llmMessages.push(toolMessage);
          workingMessages = [...workingMessages, toolMessage];
        }

        state.currentStep = 'thinking';
        await this.conversationState.save(state);
      }

      if (loops >= maxLoops && toolResults.length > 0 && !lastText.trim()) {
        this.logger.warn(
          `[${input.callId}] Max tool loops (${maxLoops}) reached without final text`,
        );
      }

      const planned = this.responsePlanner.plan({
        llmText: lastText,
        toolResults,
        fallbackResponse: fallback,
      });

      const guarded = await this.guardrailService.check(planned.speakableText, {
        disallowedTopics: state.disallowedTopics,
        contentMode: input.contentMode,
        llmProvider: input.llmProvider ?? state.llmProvider,
        llmApiKey: input.llmApiKey,
      });

      this.logger.log(
        `[${input.callId}] Turn complete in ${Date.now() - startedAt}ms source=${planned.source} speakableLen=${guarded.text.length} tools=${JSON.stringify(toolResults.map((r) => r.toolName))}`,
      );

      this.eventLogger.log(input.callId, 'response_planned', {
        roomName: input.roomName,
        data: {
          source: planned.source,
          speakableText: guarded.text,
        },
      });

      this.eventLogger.log(input.callId, 'guardrail_check', {
        roomName: input.roomName,
        data: {
          allowed: guarded.allowed,
          reason: guarded.reason,
        },
      });

      state.llmMessages.push({
        role: 'assistant',
        content: guarded.text,
      });
      // The greeting (turnIndex 0) is not a turn.
      const agentTurnIndex =
        state.transcriptHistory.filter(
          (e) => e.role === 'assistant' && e.turnIndex !== 0,
        ).length + 1;
      state.transcriptHistory.push({
        role: 'assistant',
        text: guarded.text,
        timestamp: Date.now(),
        turnIndex: agentTurnIndex,
        toolCallNames:
          toolResults.length > 0
            ? toolResults.map((r) => r.toolName)
            : undefined,
      });
      state.lastAgentResponse = guarded.text;
      state.currentStep = 'speaking';
      await this.conversationState.save(state);

      this.eventLogger.log(input.callId, 'orchestration_complete', {
        roomName: input.roomName,
        data: {
          toolCallsExecuted: toolResults.map((r) => r.toolName),
        },
        latencyMs: Date.now() - startedAt,
      });

      return {
        speakableText: guarded.text,
        toolCallsExecuted: toolResults.map((r) => r.toolName),
        finishReason: 'stop',
        shouldEndCall: toolResults.some(
          (r) =>
            r.success &&
            r.toolName === 'end_call' &&
            (r.output as { action?: string } | undefined)?.action ===
              'end_call',
        ),
        llmUsage: sawUsage
          ? { model: usageModel, promptTokens, completionTokens }
          : undefined,
      };
    } catch (err) {
      const message = (err as Error).message;
      if (signal?.aborted) {
        // Barge-in or a superseding turn — expected, not a failure. The
        // state is still saved: the user message is committed, and the next
        // turn reconciles what was heard.
        this.logger.log(`[${input.callId}] Turn cancelled: ${message}`);
        state.currentStep = 'listening';
        await this.conversationState.save(state);
        return {
          speakableText: '',
          toolCallsExecuted: [],
          finishReason: 'error',
        };
      }
      this.logger.error(`[${input.callId}] Orchestration failed: ${message}`);
      state.retryCount += 1;
      state.currentStep = 'listening';
      await this.conversationState.save(state);

      this.eventLogger.log(input.callId, 'orchestration_error', {
        roomName: input.roomName,
        error: message,
        latencyMs: Date.now() - startedAt,
      });

      // No canned "sorry" line: every model in the chain already failed, so
      // the next turn would fail the same way and the caller would hear that
      // line on repeat (paying TTS for it). The voice agent shows the reason
      // and ends the call instead.
      return {
        speakableText: '',
        toolCallsExecuted: [],
        finishReason: 'error',
        failure: readableProviderError(message),
      };
    }
  }

  private async executeToolCalls(
    toolCalls: LlmToolCall[],
    state: ConversationState,
    input: OrchestrationTurnInput,
    hooks?: OrchestrationTurnHooks,
    signal?: AbortSignal,
  ): Promise<ToolExecutionResult[]> {
    const context: ToolExecutionContext = {
      callId: input.callId,
      roomName: input.roomName,
      participantId: input.participantId ?? state.participantId,
      agentId: input.agentId ?? state.agentId,
      dynamicVariables: state.dynamicVariables,
      metadata: {},
      toolConfigs: input.toolConfigs ?? state.toolConfigs,
    };

    // Independent tool calls from the same LLM turn run concurrently —
    // Promise.all preserves the input-index-to-output-index correspondence
    // the caller relies on (it zips roundResults[i] with toolCalls[i]),
    // regardless of which call finishes first. No tool implementation here
    // throws past ToolExecutionService.execute (it catches internally and
    // returns a {success:false, error} shape), so a plain Promise.all is
    // sufficient — no individual failure can reject the whole batch.
    const results = await Promise.all(
      toolCalls.map(async (call, i): Promise<ToolExecutionResult> => {
        const liveId = call.id ?? `${call.name}-${Date.now()}-${i}`;
        const args = call.arguments ?? {};

        const validationError = this.toolRegistry.validateToolCall(
          call.name,
          args,
          state.enabledTools,
          state.toolConfigs,
        );

        if (validationError) {
          this.logger.warn(
            `[${input.callId}] Tool validation failed for ${call.name}: ${validationError}`,
          );
          hooks?.onToolEvent?.({
            id: liveId,
            name: call.name,
            status: 'error',
            error: validationError,
          });
          const failed: ToolExecutionResult = {
            success: false,
            toolName: call.name,
            error: validationError,
          };
          state.toolCallHistory.push({
            name: call.name,
            input: call.arguments,
            error: validationError,
            success: false,
            timestamp: Date.now(),
          });
          return failed;
        }

        hooks?.onToolEvent?.({
          id: liveId,
          name: call.name,
          status: 'running',
          args,
        });
        const startedAt = Date.now();
        const result = await this.toolExecution.execute(
          call.name,
          args,
          context,
          signal,
        );
        const latencyMs = Date.now() - startedAt;
        hooks?.onToolEvent?.({
          id: liveId,
          name: call.name,
          status: result.success ? 'ok' : 'error',
          latencyMs,
          args,
          output: result.output,
          error: result.error,
        });
        state.toolCallHistory.push({
          name: call.name,
          input: call.arguments,
          output: result.output,
          error: result.error,
          success: result.success,
          timestamp: Date.now(),
        });
        return result;
      }),
    );

    // Not saved here — the caller (handleUserTurn) does one combined save
    // after appending the tool-result messages this batch produced, instead
    // of two round trips per tool round.
    return results;
  }
}
