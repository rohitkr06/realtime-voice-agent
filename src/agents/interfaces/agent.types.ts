export interface AgentDefaultProviders {
  stt?: string;
  llm?: string;
  tts?: string;
}

export interface AgentRecord {
  agentId: string;
  ownerId: string;
  name: string;
  systemPrompt?: string;
  greeting?: string;
  defaultProviders?: AgentDefaultProviders;
  voiceId?: string;
  /** Playback speed multiplier (1.0 = normal). Provider-dependent range; see speed.util.ts. */
  voiceSpeed?: number;
  language?: string;
  /** Topics this agent must never discuss — enforced by GuardrailService and named in its system prompt. */
  disallowedTopics?: string[];
  /** 0-1, higher = interrupts the agent faster/more readily. Unset = global default. */
  interruptionSensitivity?: number;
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
  voiceId?: string;
  voiceSpeed?: number;
  language?: string;
  disallowedTopics?: string[];
  interruptionSensitivity?: number;
  phoneNumber?: string;
}

export interface UpdateAgentInput {
  name?: string;
  systemPrompt?: string;
  greeting?: string;
  defaultProviders?: AgentDefaultProviders;
  voiceId?: string;
  voiceSpeed?: number;
  language?: string;
  disallowedTopics?: string[];
  interruptionSensitivity?: number;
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
  ttsProvider?: string;
  voiceId?: string;
  voiceSpeed?: number;
  language?: string;
  disallowedTopics?: string[];
  interruptionSensitivity?: number;
  /** Explicit allowlist — empty means no tools */
  enabledTools: string[];
  toolConfigs: Record<string, Record<string, unknown>>;
}
