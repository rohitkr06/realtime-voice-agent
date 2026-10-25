import { VoiceConfig } from '../../common/types/voice-config.types';
import type { ReplyLength, Responsiveness } from '../../common/types/voice-agent.types';
import type { AnalysisField } from '../../common/types/call-log.types';

export interface AgentDefaultProviders {
  stt?: string;
  llm?: string;
  /** @deprecated The TTS provider lives on `voice.provider`. Read-only, for legacy records. */
  tts?: string;
}

export interface AgentRecord {
  agentId: string;
  ownerId: string;
  name: string;
  systemPrompt?: string;
  greeting?: string;
  defaultProviders?: AgentDefaultProviders;
  /** TTS provider + voice + model + tuning, reconciled against the voice catalog. */
  voice?: VoiceConfig;
  /** ISO 639-1. Drives STT, TTS and an LLM prompt hint. */
  language?: string;
  /** Topics this agent must never discuss — enforced by GuardrailService and named in its system prompt. */
  disallowedTopics?: string[];
  /** Fallback values for `{{name}}` variables; a per-call value wins. See template-variables.ts. */
  variableDefaults?: Record<string, string>;
  /** 0-1, higher = interrupts the agent faster/more readily. Unset = global default. */
  interruptionSensitivity?: number;
  /** Owner opt-in to adult (18+) romantic/sensual conversation. See mature-content.ts. */
  matureContent?: boolean;
  /** LLM temperature 0–1; null/unset = the provider integration's default. */
  llmTemperature?: number | null;
  /** Terms the STT should boost (brand names, product words). */
  sttKeywords?: string[];
  /** Deepgram model (nova-2 / nova-3). Unset = the cheapest one that speaks the language. */
  sttModel?: string;
  /** LLM model within the provider (voice catalog list). Unset = the provider's default. */
  llmModel?: string;
  /** How long spoken replies should be. Unset = medium. */
  replyLength?: ReplyLength;
  /** Per-agent call cap in minutes, within the global MAX_CALL_DURATION_MS. Unset = the global cap. */
  maxCallMinutes?: number | null;
  /** Seconds of quiet before "Are you still there?". null = default (15), 0 = off. See idle-policy.ts. */
  idleReminderSeconds?: number | null;
  /** Seconds without the caller before hanging up. null = default (60), 0 = off. */
  idleHangupSeconds?: number | null;
  /** Custom reminder line; '' = the default in the agent's language. */
  idleReminderText?: string;
  /** Custom goodbye before an idle hang-up; '' = the default. */
  idleHangupText?: string;
  /** Fields post-call analysis extracts from every call. Replaced whole on update. */
  analysisFields?: AnalysisField[];
  /** How quickly the agent replies after the caller stops. Unset = normal. */
  responsiveness?: Responsiveness;
  /** false = calls aren't recorded. Unset = recorded. */
  recordingEnabled?: boolean;
  /** Knowledge bases this agent answers from (owner's, see src/knowledge). Replaced whole on update. */
  knowledgeBaseIds?: string[];
  /** HTTPS endpoint for call.started/ended/analyzed events; '' = off. See webhook.service.ts. */
  webhookUrl?: string;
  /** Signs webhook bodies (webhook-signing.ts). Server-generated, shown to the owner only. */
  webhookSecret?: string;
  /** Twilio DID in E.164 format (e.g. +15551234567). Inbound calls to this number are routed to this agent. */
  phoneNumber?: string;
  createdAt: number;
  updatedAt: number;
}

export interface AgentToolAssignment {
  agentId: string;
  toolName: string;
  enabled: boolean;
  config: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

export interface CreateAgentInput {
  /** Optional — the service derives one from `name` when omitted. */
  agentId?: string;
  ownerId: string;
  name: string;
  systemPrompt?: string;
  greeting?: string;
  defaultProviders?: AgentDefaultProviders;
  voice?: Partial<VoiceConfig>;
  /** @deprecated Folded into `voice` on write. */
  voiceId?: string;
  /** @deprecated Folded into `voice.speed` on write. */
  voiceSpeed?: number;
  language?: string;
  disallowedTopics?: string[];
  variableDefaults?: Record<string, string>;
  interruptionSensitivity?: number;
  /** Owner opt-in to adult (18+) romantic/sensual conversation. See mature-content.ts. */
  matureContent?: boolean;
  /** LLM temperature 0–1; null/unset = the provider integration's default. */
  llmTemperature?: number | null;
  /** Terms the STT should boost (brand names, product words). */
  sttKeywords?: string[];
  /** Deepgram model (nova-2 / nova-3). Unset = the cheapest one that speaks the language. */
  sttModel?: string;
  /** LLM model within the provider (voice catalog list). Unset = the provider's default. */
  llmModel?: string;
  /** How long spoken replies should be. Unset = medium. */
  replyLength?: ReplyLength;
  /** Per-agent call cap in minutes, within the global MAX_CALL_DURATION_MS. Unset = the global cap. */
  maxCallMinutes?: number | null;
  /** Seconds of quiet before "Are you still there?". null = default (15), 0 = off. See idle-policy.ts. */
  idleReminderSeconds?: number | null;
  /** Seconds without the caller before hanging up. null = default (60), 0 = off. */
  idleHangupSeconds?: number | null;
  /** Custom reminder line; '' = the default in the agent's language. */
  idleReminderText?: string;
  /** Custom goodbye before an idle hang-up; '' = the default. */
  idleHangupText?: string;
  /** Fields post-call analysis extracts from every call. Replaced whole on update. */
  analysisFields?: AnalysisField[];
  /** How quickly the agent replies after the caller stops. Unset = normal. */
  responsiveness?: Responsiveness;
  /** false = calls aren't recorded. Unset = recorded. */
  recordingEnabled?: boolean;
  /** Knowledge bases this agent answers from (owner's, see src/knowledge). Replaced whole on update. */
  knowledgeBaseIds?: string[];
  /** HTTPS endpoint for call.started/ended/analyzed events; '' = off. See webhook.service.ts. */
  webhookUrl?: string;
  /** Server-set by AgentsService; not part of any client DTO. */
  webhookSecret?: string;
  phoneNumber?: string;
}

export interface UpdateAgentInput {
  name?: string;
  systemPrompt?: string;
  greeting?: string;
  defaultProviders?: AgentDefaultProviders;
  voice?: Partial<VoiceConfig>;
  /** @deprecated Folded into `voice` on write. */
  voiceId?: string;
  /** @deprecated Folded into `voice.speed` on write. */
  voiceSpeed?: number;
  language?: string;
  disallowedTopics?: string[];
  variableDefaults?: Record<string, string>;
  interruptionSensitivity?: number;
  /** Owner opt-in to adult (18+) romantic/sensual conversation. See mature-content.ts. */
  matureContent?: boolean;
  /** LLM temperature 0–1; null/unset = the provider integration's default. */
  llmTemperature?: number | null;
  /** Terms the STT should boost (brand names, product words). */
  sttKeywords?: string[];
  /** Deepgram model (nova-2 / nova-3). Unset = the cheapest one that speaks the language. */
  sttModel?: string;
  /** LLM model within the provider (voice catalog list). Unset = the provider's default. */
  llmModel?: string;
  /** How long spoken replies should be. Unset = medium. */
  replyLength?: ReplyLength;
  /** Per-agent call cap in minutes, within the global MAX_CALL_DURATION_MS. Unset = the global cap. */
  maxCallMinutes?: number | null;
  /** Seconds of quiet before "Are you still there?". null = default (15), 0 = off. See idle-policy.ts. */
  idleReminderSeconds?: number | null;
  /** Seconds without the caller before hanging up. null = default (60), 0 = off. */
  idleHangupSeconds?: number | null;
  /** Custom reminder line; '' = the default in the agent's language. */
  idleReminderText?: string;
  /** Custom goodbye before an idle hang-up; '' = the default. */
  idleHangupText?: string;
  /** Fields post-call analysis extracts from every call. Replaced whole on update. */
  analysisFields?: AnalysisField[];
  /** How quickly the agent replies after the caller stops. Unset = normal. */
  responsiveness?: Responsiveness;
  /** false = calls aren't recorded. Unset = recorded. */
  recordingEnabled?: boolean;
  /** Knowledge bases this agent answers from (owner's, see src/knowledge). Replaced whole on update. */
  knowledgeBaseIds?: string[];
  /** HTTPS endpoint for call.started/ended/analyzed events; '' = off. See webhook.service.ts. */
  webhookUrl?: string;
  /** Issue a new webhookSecret (the old one stops verifying). Not stored. */
  rotateWebhookSecret?: boolean;
  /** Server-set by AgentsService; not part of any client DTO. */
  webhookSecret?: string;
  /** Pass null to clear a previously assigned phone number. */
  phoneNumber?: string | null;
}

export interface UpsertAgentToolInput {
  toolName: string;
  enabled: boolean;
  config?: Record<string, unknown>;
}

export interface ResolvedAgentSessionConfig {
  agentId: string;
  name: string;
  systemPrompt?: string;
  greeting?: string;
  sttProvider?: string;
  llmProvider?: string;
  voice?: VoiceConfig;
  language?: string;
  disallowedTopics?: string[];
  variableDefaults?: Record<string, string>;
  interruptionSensitivity?: number;
  /** Owner opt-in to adult (18+) romantic/sensual conversation. See mature-content.ts. */
  matureContent?: boolean;
  /** LLM temperature 0–1; unset = the provider integration's default. */
  llmTemperature?: number;
  /** Terms the STT should boost (brand names, product words). */
  sttKeywords?: string[];
  /** Deepgram model (nova-2 / nova-3). Unset = the cheapest one that speaks the language. */
  sttModel?: string;
  /** LLM model within the provider (voice catalog list). Unset = the provider's default. */
  llmModel?: string;
  /** How long spoken replies should be. Unset = medium. */
  replyLength?: ReplyLength;
  /** Per-agent call cap in minutes, within the global MAX_CALL_DURATION_MS. Unset = the global cap. */
  maxCallMinutes?: number | null;
  /** Seconds of quiet before "Are you still there?". null = default (15), 0 = off. See idle-policy.ts. */
  idleReminderSeconds?: number | null;
  /** Seconds without the caller before hanging up. null = default (60), 0 = off. */
  idleHangupSeconds?: number | null;
  /** Custom reminder line; '' = the default in the agent's language. */
  idleReminderText?: string;
  /** Custom goodbye before an idle hang-up; '' = the default. */
  idleHangupText?: string;
  /** Fields post-call analysis extracts from every call. Replaced whole on update. */
  analysisFields?: AnalysisField[];
  /** How quickly the agent replies after the caller stops. Unset = normal. */
  responsiveness?: Responsiveness;
  /** false = calls aren't recorded. Unset = recorded. */
  recordingEnabled?: boolean;
  /** Knowledge bases this agent answers from (owner's, see src/knowledge). Replaced whole on update. */
  knowledgeBaseIds?: string[];
  /** HTTPS endpoint for call.started/ended/analyzed events; '' = off. See webhook.service.ts. */
  webhookUrl?: string;
  webhookSecret?: string;
  /** Explicit allowlist — empty means no tools */
  enabledTools: string[];
  toolConfigs: Record<string, Record<string, unknown>>;
}
