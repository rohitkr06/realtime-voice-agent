export type LlmRole = 'system' | 'user' | 'assistant' | 'tool';

export interface LlmMessage {
  role: LlmRole;
  content: string;
  /** Present on assistant messages that requested tools */
  toolCalls?: LlmToolCall[];
  /** Present on tool-result messages */
  toolCallId?: string;
  name?: string;
}

export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LlmToolCall {
  id?: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface LlmRequest {
  conversationHistory: LlmMessage[];
  userUtterance: string;
  systemPrompt?: string;
  /** Optional pre-built messages (when PromptBuilder owns assembly) */
  messages?: LlmMessage[];
  tools?: LlmToolDefinition[];
  /** 0–1. Unset = the provider integration's own default. */
  temperature?: number;
  /** A model of the requested provider (voice catalog). Unset = the integration's default. */
  model?: string;
}

export interface LlmResponse {
  text: string;
  toolCalls?: LlmToolCall[];
  finishReason?: 'stop' | 'tool_calls';
  model?: string;
  usage?: {
    promptTokens: number;
    completionTokens: number;
  };
}
