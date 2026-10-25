import { LlmMessage } from '../../common/types/llm.types';
import type { TurnReconciliation } from '../reconcile-turn';
import type { ContentMode } from '../mature-content';
import type { ReplyLength } from '../../common/types/voice-agent.types';

export type OrchestrationStep =
  | 'listening'
  | 'thinking'
  | 'tool_running'
  | 'speaking'
  | 'ended';

export interface TranscriptEntry {
  role: 'user' | 'assistant';
  text: string;
  timestamp: number;
  /** 1-based turn number within the call. User and agent entries share the same index. */
  turnIndex?: number;
  /** Tool names invoked during this agent turn (only set on role='assistant'). */
  toolCallNames?: string[];
}

export interface ToolCallHistoryEntry {
  name: string;
  input: unknown;
  output?: unknown;
  error?: string;
  success: boolean;
  timestamp: number;
}

export interface ConversationState {
  callId: string;
  roomName: string;
  agentId?: string;
  participantId?: string;
  dynamicVariables: Record<string, string>;
  transcriptHistory: TranscriptEntry[];
  llmMessages: LlmMessage[];
  toolCallHistory: ToolCallHistoryEntry[];
  lastUserUtterance?: string;
  lastAgentResponse?: string;
  currentStep: OrchestrationStep;
  retryCount: number;
  enabledTools?: string[];
  toolConfigs?: Record<string, Record<string, unknown>>;
  systemPrompt?: string;
  llmProvider?: string;
  /** Topics this agent must never discuss — named in the system prompt and enforced by GuardrailService. */
  disallowedTopics?: string[];
  startedAt: number;
  updatedAt: number;
}

export interface OrchestrationTurnInput {
  callId: string;
  roomName: string;
  userUtterance: string;
  agentId?: string;
  participantId?: string;
  systemPrompt?: string;
  llmProvider?: string;
  /** Caller's BYOK key for llmProvider, if any (falls back to operator env key when absent). */
  llmApiKey?: string;
  /** Agent's LLM temperature (0–1); unset = the provider integration's default. */
  llmTemperature?: number;
  /** Model of llmProvider (resolved via llmModelFor); unset = the integration's default. */
  llmModel?: string;
  /** Spoken reply length the prompt asks for; unset = medium. */
  replyLength?: ReplyLength;
  /** Providers to try, in order, if llmProvider fails before its first token. */
  llmFallback?: { provider: string; apiKey?: string }[];
  dynamicVariables?: Record<string, string>;
  enabledTools?: string[];
  toolConfigs?: Record<string, Record<string, unknown>>;
  disallowedTopics?: string[];
  /** Mature-content mode for this turn; decided per turn (see mature-content.ts). */
  contentMode?: ContentMode;
  /** Caller-side id for this turn (VoiceAgentService generation id). */
  turnId?: number;
  /** Fix-up for the previous turn if it was cut short — see reconcile-turn.ts. */
  reconcilePrevious?: TurnReconciliation;
  /**
   * Reference material for this turn only (knowledge-context.ts knowledgeBlock).
   * Goes into this turn's system prompt, never into state.llmMessages, so
   * passages don't pile up in the history window.
   */
  knowledgeContext?: string;
}

export interface OrchestrationTurnResult {
  speakableText: string;
  toolCallsExecuted: string[];
  finishReason: 'stop' | 'tool_calls' | 'fallback' | 'error';
  /**
   * Set when the turn failed (every LLM in the fallback chain, or the tool
   * loop, threw), as a readable reason. Unset for a cancelled turn, which is
   * also finishReason 'error' but not a failure.
   */
  failure?: string;
  /** Set when end_call tool was invoked successfully */
  shouldEndCall?: boolean;
  /**
   * Token usage summed across every LLM call in this turn's tool loop, plus the
   * model id. Undefined when no provider reported usage. Consumed for cost
   * accounting.
   */
  llmUsage?: {
    model?: string;
    promptTokens: number;
    completionTokens: number;
  };
}

export interface ToolExecutionResult {
  success: boolean;
  toolName: string;
  output?: unknown;
  error?: string;
}
