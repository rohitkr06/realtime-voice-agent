import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  LlmMessage,
  LlmRequest,
  LlmResponse,
  LlmToolCall,
} from '../../common/types/llm.types';
import { LlmProvider } from '../interfaces/llm-provider.interface';
import { fetchWithRetry } from '../../common/utils/fetch-with-retry';
import { readSseLines } from '../../common/utils/read-sse-lines';

/** Also read by the voice catalog, so the Voice tab shows the model actually used. */
export const OPENAI_LLM_MODEL = 'gpt-4.1-nano';

interface OpenAiStreamChunk {
  model?: string;
  /** OpenRouter: an error after the response started arrives in-stream, with HTTP 200. */
  error?: { code?: number | string; message?: string };
  choices?: Array<{
    delta?: {
      content?: string | null;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens: number; completion_tokens: number };
  /** Groq: streamed usage can arrive here instead of `usage`. */
  x_groq?: { usage?: { prompt_tokens: number; completion_tokens: number } };
}

interface OpenAiChatMessage {
  role: string;
  content: string | null;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
  name?: string;
}

/**
 * OpenAI Chat Completions — and, through the protected hooks below, any
 * endpoint that speaks the same protocol (see OpenRouterLlmProvider).
 */
@Injectable()
export class OpenAiLlmProvider implements LlmProvider {
  readonly name: string = 'openai';
  protected readonly label: string = 'OpenAI';
  protected readonly url: string = 'https://api.openai.com/v1/chat/completions';
  protected readonly apiKeyConfigPath: string = 'openai.apiKey';
  protected readonly logger = new Logger(OpenAiLlmProvider.name);
  /** Whether tool-result messages carry `name` (Groq rejects the field). */
  protected readonly sendsMessageNames: boolean = true;

  constructor(protected readonly configService: ConfigService) {}

  protected model(): string {
    return OPENAI_LLM_MODEL;
  }

  /** Endpoint-specific request fields for a request to `_model`. */
  protected extraBody(_model: string): Record<string, unknown> {
    return { service_tier: 'fast' };
  }

  /** The model id to report for usage/cost — the server's echo by default. */
  protected reportedModel(serverModel: string | undefined, _requested: string): string {
    return serverModel ?? this.model();
  }

  async generateResponse(
    request: LlmRequest,
    apiKey?: string,
    signal?: AbortSignal,
    onToken?: (delta: string) => void,
  ): Promise<LlmResponse> {
    const key = apiKey ?? this.configService.get<string>(this.apiKeyConfigPath);
    if (!key) {
      this.logger.warn(
        `${this.label} API key not set — returning simulated LLM response`,
      );
      return {
        text: `I understand you said: "${request.userUtterance}". How can I help?`,
        model: this.model(),
        finishReason: 'stop',
      };
    }

    const messages = this.buildOpenAiMessages(request);
    const requestedModel = request.model ?? this.model();

    const body: Record<string, unknown> = {
      // The agent's catalog model when it picked one (see llmModelFor).
      model: requestedModel,
      messages,
      max_tokens: 400,
      temperature: request.temperature ?? 0.7,
      ...this.extraBody(requestedModel),
    };

    if (request.tools && request.tools.length > 0) {
      body.tools = request.tools.map((tool) => ({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        },
      }));
      body.tool_choice = 'auto';
    }

    if (onToken) {
      body.stream = true;
      body.stream_options = { include_usage: true };
    }

    const response = await fetchWithRetry(
      this.url,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      },
      { signal },
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`${this.label} API error (${response.status}): ${errorText}`);
    }

    if (onToken && response.body) {
      return this.consumeStream(response.body, onToken, requestedModel);
    }

    const data = (await response.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{
            id: string;
            type: string;
            function: { name: string; arguments: string };
          }>;
        };
        finish_reason?: string;
      }>;
      usage?: { prompt_tokens: number; completion_tokens: number };
      model?: string;
    };

    const choice = data.choices?.[0];
    const message = choice?.message;
    const toolCalls = this.parseToolCalls(message?.tool_calls);
    const text = message?.content?.trim() ?? '';
    const finishReason: LlmResponse['finishReason'] =
      toolCalls.length > 0 || choice?.finish_reason === 'tool_calls'
        ? 'tool_calls'
        : 'stop';
    if (!text && toolCalls.length === 0) {
      throw new Error(`${this.label} returned an empty response`);
    }

    return {
      text,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      finishReason,
      model: this.reportedModel(data.model, requestedModel),
      usage: data.usage
        ? {
            promptTokens: data.usage.prompt_tokens,
            completionTokens: data.usage.completion_tokens,
          }
        : undefined,
    };
  }

  /**
   * Consumes an OpenAI chat-completion SSE stream. Plain-text deltas are
   * forwarded via `onToken` as they arrive; a detected tool call switches
   * this response to buffer-only for the remainder (tool-call JSON streams
   * incrementally too, but parsing partial fragments correctly isn't worth
   * the complexity here — the full call is available in the final result
   * either way, same as the non-streaming path).
   */
  private async consumeStream(
    body: ReadableStream<Uint8Array>,
    onToken: (delta: string) => void,
    requestedModel: string,
  ): Promise<LlmResponse> {
    let text = '';
    let model: string | undefined;
    let finishReason: LlmResponse['finishReason'] = 'stop';
    let usage: LlmResponse['usage'];
    let toolCallDetected = false;
    const toolCallsByIndex = new Map<
      number,
      { id?: string; name?: string; args: string }
    >();

    for await (const line of readSseLines(body)) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') break;

      let chunk: OpenAiStreamChunk;
      try {
        chunk = JSON.parse(payload) as OpenAiStreamChunk;
      } catch {
        continue;
      }

      if (chunk.error) {
        throw new Error(
          `${this.label} stream error (${chunk.error.code ?? 'unknown'}): ${chunk.error.message ?? 'no message'}`,
        );
      }
      if (chunk.model) model = chunk.model;
      const chunkUsage = chunk.usage ?? chunk.x_groq?.usage;
      if (chunkUsage) {
        usage = {
          promptTokens: chunkUsage.prompt_tokens,
          completionTokens: chunkUsage.completion_tokens,
        };
      }

      const choice = chunk.choices?.[0];
      if (!choice) continue;
      const delta = choice.delta ?? {};

      if (delta.tool_calls?.length) {
        toolCallDetected = true;
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0;
          const existing = toolCallsByIndex.get(idx) ?? { args: '' };
          if (tc.id) existing.id = tc.id;
          if (tc.function?.name) existing.name = tc.function.name;
          if (tc.function?.arguments) existing.args += tc.function.arguments;
          toolCallsByIndex.set(idx, existing);
        }
      } else if (delta.content && !toolCallDetected) {
        text += delta.content;
        onToken(delta.content);
      }

      if (choice.finish_reason === 'tool_calls') finishReason = 'tool_calls';
    }

    const toolCalls = this.finalizeStreamedToolCalls(toolCallsByIndex);
    if (toolCalls.length > 0) finishReason = 'tool_calls';
    // Nothing was spoken, so this is still safe to fail over (LlmService) —
    // a canned "sorry" reply here used to mask a broken provider.
    if (!text.trim() && toolCalls.length === 0) {
      throw new Error(`${this.label} returned an empty response`);
    }

    return {
      text: text.trim(),
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      finishReason,
      model: this.reportedModel(model, requestedModel),
      usage,
    };
  }

  private finalizeStreamedToolCalls(
    byIndex: Map<number, { id?: string; name?: string; args: string }>,
  ): LlmToolCall[] {
    const calls: LlmToolCall[] = [];
    for (const tc of byIndex.values()) {
      if (!tc.name) continue;
      let args: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(tc.args || '{}') as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          args = parsed as Record<string, unknown>;
        }
      } catch {
        this.logger.warn(`Failed to parse streamed tool arguments for ${tc.name}`);
      }
      calls.push({ id: tc.id, name: tc.name, arguments: args });
    }
    return calls;
  }

  private buildOpenAiMessages(request: LlmRequest): OpenAiChatMessage[] {
    if (request.messages && request.messages.length > 0) {
      return request.messages.map((msg) => this.toOpenAiMessage(msg));
    }

    const messages: OpenAiChatMessage[] = [];

    if (request.systemPrompt) {
      messages.push({ role: 'system', content: request.systemPrompt });
    }

    for (const msg of request.conversationHistory) {
      if (msg.role === 'system' && request.systemPrompt) continue;
      messages.push(this.toOpenAiMessage(msg));
    }

    if (
      !messages.some(
        (m) => m.role === 'user' && m.content === request.userUtterance,
      )
    ) {
      messages.push({ role: 'user', content: request.userUtterance });
    }

    return messages;
  }

  private toOpenAiMessage(msg: LlmMessage): OpenAiChatMessage {
    if (msg.role === 'tool') {
      return {
        role: 'tool',
        content: msg.content,
        tool_call_id: msg.toolCallId ?? 'unknown',
        ...(this.sendsMessageNames ? { name: msg.name } : {}),
      };
    }

    if (msg.role === 'assistant' && msg.toolCalls?.length) {
      return {
        role: 'assistant',
        content: msg.content || null,
        tool_calls: msg.toolCalls.map((tc, index) => ({
          id: tc.id ?? `call_${index}`,
          type: 'function' as const,
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments ?? {}),
          },
        })),
      };
    }

    return {
      role: msg.role,
      content: msg.content,
    };
  }

  private parseToolCalls(
    raw?: Array<{
      id: string;
      type: string;
      function: { name: string; arguments: string };
    }>,
  ): LlmToolCall[] {
    if (!raw?.length) return [];

    return raw.map((tc) => {
      let args: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(tc.function.arguments || '{}') as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          args = parsed as Record<string, unknown>;
        }
      } catch {
        this.logger.warn(
          `Failed to parse tool arguments for ${tc.function.name}`,
        );
      }

      return {
        id: tc.id,
        name: tc.function.name,
        arguments: args,
      };
    });
  }
}
