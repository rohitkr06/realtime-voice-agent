import { Injectable, Inject, Logger } from '@nestjs/common';
import {
  ConversationState,
  OrchestrationStep,
} from './interfaces/orchestration.types';
import { CONVERSATION_STATE_REPOSITORY } from './interfaces/conversation-state-repository.interface';
import type {
  ConversationStateCreateParams,
  ConversationStateRepository,
} from './interfaces/conversation-state-repository.interface';

/**
 * Facade over ConversationStateRepository — orchestration code uses this service.
 *
 * Live calls are served from memory. A call runs in one process and its
 * turns are serialized (OrchestratorService.handleUserTurn), so the state
 * this process last wrote IS the stored state: reading it back from Mongo
 * every turn only put a findOne + updateOne in front of each LLM request.
 * Mongo is read once, on the call's first turn, and written behind: saves
 * return at once and run in order per call. release() waits for them, so a
 * finished call's transcript is complete before anything reads it.
 */
@Injectable()
export class ConversationStateService {
  private readonly logger = new Logger(ConversationStateService.name);
  private readonly live = new Map<string, ConversationState>();
  /** Tail of each call's save queue. */
  private readonly saving = new Map<string, Promise<void>>();

  constructor(
    @Inject(CONVERSATION_STATE_REPOSITORY)
    private readonly repository: ConversationStateRepository,
  ) {}

  async getOrCreate(
    params: ConversationStateCreateParams,
  ): Promise<ConversationState> {
    const cached = this.live.get(params.callId);
    if (cached) {
      // The same per-turn refresh the repository applies on load; it reaches
      // storage with the next save.
      applyParams(cached, params);
      return cached;
    }
    const state = await this.repository.getOrCreate(params);
    // Persistent repositories don't store toolConfigs (secrets), so a state
    // loaded from storage may lack it; the caller's copy is authoritative.
    if (params.toolConfigs !== undefined)
      state.toolConfigs = params.toolConfigs;
    this.live.set(params.callId, state);
    return state;
  }

  async findByCallId(callId: string): Promise<ConversationState | null> {
    return this.repository.findByCallId(callId);
  }

  /**
   * Queues a write and returns without waiting for it. A failed write is
   * logged, not thrown: the call keeps its in-memory state either way, and
   * the next save writes the whole state again.
   */
  save(state: ConversationState): Promise<void> {
    this.live.set(state.callId, state);
    const previous = this.saving.get(state.callId) ?? Promise.resolve();
    const next = previous
      .then(() => this.repository.save(state))
      .catch((err: Error) =>
        this.logger.warn(
          `[${state.callId}] Conversation state save failed: ${err.message}`,
        ),
      );
    this.saving.set(state.callId, next);
    void next.then(() => {
      if (this.saving.get(state.callId) === next)
        this.saving.delete(state.callId);
    });
    return Promise.resolve();
  }

  async setStep(callId: string, step: OrchestrationStep): Promise<void> {
    await this.repository.setStep(callId, step);
  }

  /** Flushes queued saves first, so the archived record has the last turn. */
  async release(callId: string): Promise<void> {
    await this.saving.get(callId);
    this.live.delete(callId);
    await this.repository.release(callId);
  }
}

/** Mirrors the repositories' merge of per-turn params into a loaded state. */
function applyParams(
  state: ConversationState,
  params: ConversationStateCreateParams,
): void {
  if (params.participantId) state.participantId = params.participantId;
  if (params.agentId) state.agentId = params.agentId;
  if (params.enabledTools !== undefined)
    state.enabledTools = params.enabledTools;
  if (params.toolConfigs !== undefined) state.toolConfigs = params.toolConfigs;
  if (params.systemPrompt) state.systemPrompt = params.systemPrompt;
  if (params.llmProvider) state.llmProvider = params.llmProvider;
  if (params.disallowedTopics !== undefined) {
    state.disallowedTopics = params.disallowedTopics;
  }
  if (params.dynamicVariables) {
    state.dynamicVariables = {
      ...state.dynamicVariables,
      ...params.dynamicVariables,
    };
  }
  state.updatedAt = Date.now();
}
