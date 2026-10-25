import { LlmMessage } from './llm.types';
import { VoiceConfigInput } from './voice-config.types';
import type { AnalysisField } from './call-log.types';

export type VoiceAgentSessionStatus =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'processing'
  | 'speaking'
  | 'stopped'
  | 'error';

export interface AgentConfig {
  systemPrompt?: string;
  /** Spoken at the start of the call. Empty string = no greeting. */
  greeting?: string;
  sttProvider?: string;
  llmProvider?: string;
  /**
   * TTS provider, voice, model and tuning as one unit — a voice id only means
   * something inside its provider, so they are never set independently.
   * Partial on the way in; startSession reconciles it to a complete config.
   */
  voice?: VoiceConfigInput;
  /** ISO 639-1. Fanned out to STT, TTS and an LLM prompt hint. */
  language?: string;
  /** Silence duration (ms) before declaring user turn complete */
  turnSilenceMs?: number;
  agentId?: string;
  /** Display name of the resolved agent profile. Snapshotted onto the call record. */
  agentName?: string;
  /**
   * Per-call `{{name}}` values from the API caller. After startSession this is
   * the fully resolved map (built-ins < agent defaults < per-call values).
   */
  dynamicVariables?: Record<string, string>;
  /** The agent's saved fallbacks. Set by the resolver from storage, never from the request. */
  variableDefaults?: Record<string, string>;
  /**
   * Tool names enabled for this session.
   * - undefined (no agentId): legacy POC — all registered tools
   * - []: no tools
   * - non-empty: allowlist only
   * When agentId is set, resolver always supplies an explicit array.
   */
  enabledTools?: string[];
  /** Per-tool config snapshot for this session (from agent_tools) */
  toolConfigs?: Record<string, Record<string, unknown>>;
  /** Topics this agent must never discuss — enforced by GuardrailService and named in the system prompt. */
  disallowedTopics?: string[];
  /**
   * 0-1, higher = interrupts the agent faster/more readily. Maps to
   * minVoiceMs/startHoldoffMs/backoffMs via BargeInPolicy; unset falls back
   * to the global env-configured defaults.
   */
  interruptionSensitivity?: number;
  /**
   * Owner opt-in to adult (18+) conversation. Comes only from the stored
   * agent (AgentToolResolverService) — never from a per-call override.
   */
  matureContent?: boolean;
  /** LLM temperature 0–1 from the stored agent; unset = provider default. */
  llmTemperature?: number;
  /** Terms the STT should boost, from the stored agent. */
  sttKeywords?: string[];
  /** STT model from the stored agent; resolved per language at session start. */
  sttModel?: string;
  /** LLM model from the stored agent; resolved against the catalog at session start. */
  llmModel?: string;
  /** How long spoken replies should be (prompt word budget). Unset = medium. */
  replyLength?: ReplyLength;
  /** Per-agent call cap in minutes, within the global cap. */
  maxCallMinutes?: number;
  /** Silence handling (idle-policy.ts): seconds, unset = default, 0 = off. */
  idleReminderSeconds?: number;
  idleHangupSeconds?: number;
  /** Custom silence lines; unset = defaults in the agent's language. */
  idleReminderText?: string;
  idleHangupText?: string;
  /** Custom fields post-call analysis extracts from every call (analysis-fields.ts). */
  analysisFields?: AnalysisField[];
  /** How quickly the agent replies after the caller stops (responsiveness.ts). Unset = normal. */
  responsiveness?: Responsiveness;
  /** false = calls aren't recorded. Unset = recorded. */
  recordingEnabled?: boolean;
  /** Knowledge bases the agent answers from (src/knowledge). */
  knowledgeBaseIds?: string[];
  /** Call events go here, signed with webhookSecret (webhook.service.ts). */
  webhookUrl?: string;
  /** Never logged: redactAgentConfig strips it. */
  webhookSecret?: string;
}

export const REPLY_LENGTHS = ['short', 'medium', 'long'] as const;
export type ReplyLength = (typeof REPLY_LENGTHS)[number];

export const RESPONSIVENESS_LEVELS = ['patient', 'normal', 'snappy'] as const;
export type Responsiveness = (typeof RESPONSIVENESS_LEVELS)[number];

export interface VoiceAgentSession {
  roomName: string;
  callId: string;
  status: VoiceAgentSessionStatus;
  agentConfig: AgentConfig;
  conversationHistory: LlmMessage[];
  interimTranscript: string;
  finalTranscript: string;
  startedAt: number;
  updatedAt: number;
  participantId?: string;
  error?: string;
}
