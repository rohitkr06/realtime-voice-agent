export interface AgentDefaultProviders {
  stt?: string;
  llm?: string;
  tts?: string;
}

export interface AgentRecord {
  agentId: string;
  name: string;
  systemPrompt?: string;
  greeting?: string;
  defaultProviders?: AgentDefaultProviders;
  voiceId?: string;
  language?: string;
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
  agentId: string;
  name: string;
  systemPrompt?: string;
  greeting?: string;
  defaultProviders?: AgentDefaultProviders;
  voiceId?: string;
  language?: string;
}

export interface UpdateAgentInput {
  name?: string;
  systemPrompt?: string;
  greeting?: string;
  defaultProviders?: AgentDefaultProviders;
  voiceId?: string;
  language?: string;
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
  language?: string;
  /** Explicit allowlist — empty means no tools */
  enabledTools: string[];
  toolConfigs: Record<string, Record<string, unknown>>;
}
