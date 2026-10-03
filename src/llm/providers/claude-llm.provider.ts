import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  LlmMessage,
  LlmRequest,
  LlmResponse,
  LlmToolCall,
  LlmToolDefinition,
} from '../../common/types/llm.types';
import { LlmProvider } from '../interfaces/llm-provider.interface';
import { fetchWithRetry } from '../../common/utils/fetch-with-retry';
import { readSseLines } from '../../common/utils/read-sse-lines';

interface AnthropicStreamEvent {
  type: string;
  index?: number;
  message?: { model?: string; usage?: { input_tokens: number } };
  content_block?: { type: string; id?: string; name?: string };
  delta?: {
    type?: string;
    text?: string;
    partial_json?: string;
    stop_reason?: string;
  };
  usage?: { output_tokens: number };
}

const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_API_VERSION = '2023-06-01';
/** Also read by the voice catalog, so the Voice tab shows the model actually used. */
export const DEFAULT_MODEL = 'claude-haiku-4-5-20251001';
const MAX_TOKENS = 512;

interface AnthropicMessage {
  role: 'user' | 'assistant';
  content:
    | string
    | Array<
        | { type: 'text'; text: string }
        | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
        | { type: 'tool_result'; tool_use_id: string; content: string }
      >;
}

interface AnthropicTool {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

interface AnthropicResponse {
  id: string;
  type: string;
  role: string;
  content: Array<
    | { type: 'text'; text: string }
    | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  >;
  model: string;
  stop_reason: 'end_turn' | 'tool_use' | 'max_tokens' | string;
  usage: { input_tokens: number; output_tokens: number };
}

@Injectable()
export class ClaudeLlmProvider implements LlmProvider {
  readonly name = 'claude';
  private readonly logger = new Logger(ClaudeLlmProvider.name);

  constructor(private readonly configService: ConfigService) {}

  async generateResponse(
    request: LlmRequest,
    apiKey?: string,
    signal?: AbortSignal,
    onToken?: (delta: string) => void,
  ): Promise<LlmResponse> {
    const key = apiKey ?? this.configService.get<string>('anthropic.apiKey');
    if (!key) {
      this.logger.warn('ANTHROPIC_API_KEY not set — returning fallback');
      return {
        text: `I understand you said: "${request.userUtterance}". How can I help?`,
        model: DEFAULT_MODEL,
        finishReason: 'stop',
      };
    }

    const { systemPrompt, messages } = this.buildMessages(request);

    const body: Record<string, unknown> = {
      // The agent's catalog model when it picked one (see llmModelFor).
      model: request.model ?? DEFAULT_MODEL,
      max_tokens: MAX_TOKENS,
      system: systemPrompt,
      messages,
      // Unset keeps Anthropic's own default, which is what agents always got.
      ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
    };

    if (request.tools?.length) {
      body.tools = request.tools.map((t) => this.toAnthropicTool(t));
    }

    if (onToken) {
      body.stream = true;
    }

    const response = await fetchWithRetry(
      ANTHROPIC_API_URL,
      {
        method: 'POST',
        headers: {
          'x-api-key': key,
          'anthropic-version': ANTHROPIC_API_VERSION,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      },
      { signal },
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Anthropic API error (${response.status}): ${errorText}`);
    }

    if (onToken && response.body) {
      return this.consumeStream(response.body, onToken);
    }

    const data = (await response.json()) as AnthropicResponse;

    const textBlocks = data.content.filter((b) => b.type === 'text') as Array<{ type: 'text'; text: string }>;
    const toolBlocks = data.content.filter((b) => b.type === 'tool_use') as Array<{
      type: 'tool_use';
      id: string;
      name: string;
      input: Record<string, unknown>;
    }>;

    const text = textBlocks.map((b) => b.text).join('').trim();
    const toolCalls: LlmToolCall[] = toolBlocks.map((b) => ({
      id: b.id,
      name: b.name,
      arguments: b.input,
    }));

    const finishReason: LlmResponse['finishReason'] =
      data.stop_reason === 'tool_use' ? 'tool_calls' : 'stop';

    if (!text && toolCalls.length === 0) {
      throw new Error('Claude returned an empty response');
    }
    return {
      text,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      finishReason,
      model: data.model,
      usage: {
        promptTokens: data.usage.input_tokens,
        completionTokens: data.usage.output_tokens,
      },
    };
  }

  /**
   * Consumes an Anthropic messages SSE stream. Each `data:` payload carries
   * its own `type` field, so events don't need to be paired with a preceding
   * `event:` line. Plain text_delta content is forwarded via `onToken`; a
   * tool_use content block switches this response to buffer-only for the
   * remainder, same rationale as the OpenAI provider.
   */
  private async consumeStream(
    body: ReadableStream<Uint8Array>,
    onToken: (delta: string) => void,
  ): Promise<LlmResponse> {
    let text = '';
    let model: string | undefined;
    let finishReason: LlmResponse['finishReason'] = 'stop';
    let promptTokens = 0;
    let usage: LlmResponse['usage'];
    let toolCallDetected = false;
    const toolBlocks = new Map<
      number,
      { id?: string; name?: string; inputJson: string }
    >();

    for await (const line of readSseLines(body)) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();

      let event: AnthropicStreamEvent;
      try {
        event = JSON.parse(payload) as AnthropicStreamEvent;
      } catch {
        continue;
      }

      switch (event.type) {
        case 'message_start':
          model = event.message?.model;
          promptTokens = event.message?.usage?.input_tokens ?? 0;
          break;
        case 'content_block_start':
          if (event.content_block?.type === 'tool_use' && event.index !== undefined) {
            toolCallDetected = true;
            toolBlocks.set(event.index, {
              id: event.content_block.id,
              name: event.content_block.name,
              inputJson: '',
            });
          }
          break;
        case 'content_block_delta':
          if (event.delta?.type === 'text_delta' && event.delta.text && !toolCallDetected) {
            text += event.delta.text;
            onToken(event.delta.text);
          } else if (event.delta?.type === 'input_json_delta' && event.index !== undefined) {
            const block = toolBlocks.get(event.index);
            if (block) block.inputJson += event.delta.partial_json ?? '';
          }
          break;
        case 'message_delta':
          if (event.delta?.stop_reason === 'tool_use') finishReason = 'tool_calls';
          if (event.usage?.output_tokens !== undefined) {
            usage = { promptTokens, completionTokens: event.usage.output_tokens };
          }
          break;
        default:
          break;
      }
    }

    const toolCalls = this.finalizeStreamedToolCalls(toolBlocks);
    if (toolCalls.length > 0) finishReason = 'tool_calls';
    // Nothing was spoken, so the turn can still fail over (LlmService).
    if (!text.trim() && toolCalls.length === 0) {
      throw new Error('Claude returned an empty response');
    }

    return {
      text: text.trim(),
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      finishReason,
      model: model ?? DEFAULT_MODEL,
      usage,
    };
  }

  private finalizeStreamedToolCalls(
    byIndex: Map<number, { id?: string; name?: string; inputJson: string }>,
  ): LlmToolCall[] {
    const calls: LlmToolCall[] = [];
    for (const block of byIndex.values()) {
      if (!block.name) continue;
      let args: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(block.inputJson || '{}') as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          args = parsed as Record<string, unknown>;
        }
      } catch {
        this.logger.warn(`Failed to parse streamed tool arguments for ${block.name}`);
      }
      calls.push({ id: block.id, name: block.name, arguments: args });
    }
    return calls;
  }

  private buildMessages(request: LlmRequest): {
    systemPrompt: string;
    messages: AnthropicMessage[];
  } {
    let systemPrompt = '';
    const messages: AnthropicMessage[] = [];

    const source = request.messages?.length ? request.messages : request.conversationHistory;

    for (const msg of source) {
      if (msg.role === 'system') {
        systemPrompt += (systemPrompt ? '\n' : '') + msg.content;
        continue;
      }

      if (msg.role === 'tool') {
        // Anthropic expects tool results as user messages with tool_result content.
        const last = messages[messages.length - 1];
        const toolResult = {
          type: 'tool_result' as const,
          tool_use_id: msg.toolCallId ?? 'unknown',
          content: msg.content,
        };
        if (last?.role === 'user' && Array.isArray(last.content)) {
          (last.content as unknown[]).push(toolResult);
        } else {
          messages.push({ role: 'user', content: [toolResult] });
        }
        continue;
      }

      if (msg.role === 'assistant' && msg.toolCalls?.length) {
        const contentBlocks: AnthropicMessage['content'] = [];
        if (msg.content) contentBlocks.push({ type: 'text', text: msg.content });
        for (const tc of msg.toolCalls) {
          contentBlocks.push({
            type: 'tool_use',
            id: tc.id ?? `tool_${Date.now()}`,
            name: tc.name,
            input: tc.arguments ?? {},
          });
        }
        messages.push({ role: 'assistant', content: contentBlocks });
        continue;
      }

      // A reply followed by a line spoken outside a turn (a silence reminder)
      // is two assistant messages in a row; keep the turns alternating.
      const last = messages[messages.length - 1];
      if (msg.role === 'assistant' && last?.role === 'assistant' && typeof last.content === 'string') {
        last.content = `${last.content}\n${msg.content}`;
        continue;
      }

      messages.push({
        role: msg.role as 'user' | 'assistant',
        content: msg.content,
      });
    }

    // The history can open on the agent's greeting (spoken before the caller
    // said anything); Anthropic expects the conversation to start with a user
    // turn, so anchor it with a neutral one rather than drop the greeting.
    if (messages[0]?.role === 'assistant') {
      messages.unshift({ role: 'user', content: '[The call connected.]' });
    }

    // Ensure last message is from user
    if (!messages.length || messages[messages.length - 1].role !== 'user') {
      messages.push({ role: 'user', content: request.userUtterance });
    }

    if (!systemPrompt && request.systemPrompt) {
      systemPrompt = request.systemPrompt;
    }

    return { systemPrompt, messages };
  }

  private toAnthropicTool(tool: LlmToolDefinition): AnthropicTool {
    return {
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters,
    };
  }
}
