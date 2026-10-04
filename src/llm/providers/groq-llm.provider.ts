import { Injectable, Logger } from '@nestjs/common';
import { OpenAiLlmProvider } from './openai-llm.provider';

/**
 * GPT-OSS 20B: publicly priced, so open to every Groq account. Llama 3.x is
 * "contact sales" now and returns model_not_found for ordinary keys.
 */
export const GROQ_DEFAULT_MODEL = 'openai/gpt-oss-20b';

/**
 * Groq: OpenAI Chat Completions on LPU hardware, hundreds of tokens/s, which
 * makes it one of the fastest first-token LLMs for voice. Every Groq model
 * supports tool calling. https://console.groq.com/docs/openai
 *
 * Differences from OpenAI that matter here:
 * - `messages[].name` is rejected with a 400, so tool results go without it.
 * - `service_tier: 'fast'` is OpenAI's value; Groq's tiers differ, so none is sent.
 * - GPT-OSS models can't turn reasoning off: effort 'low' and the reasoning
 *   text excluded. Qwen 3.x takes 'none'. Either way it's dead air on a call.
 * - Streamed usage may arrive as `x_groq.usage` (read by the base class).
 */
@Injectable()
export class GroqLlmProvider extends OpenAiLlmProvider {
  override readonly name = 'groq';
  protected override readonly label = 'Groq';
  protected override readonly url = 'https://api.groq.com/openai/v1/chat/completions';
  protected override readonly apiKeyConfigPath = 'groq.apiKey';
  protected override readonly logger = new Logger(GroqLlmProvider.name);
  protected override readonly sendsMessageNames = false;

  protected override model(): string {
    return GROQ_DEFAULT_MODEL;
  }

  protected override extraBody(model: string): Record<string, unknown> {
    if (model.startsWith('openai/gpt-oss')) {
      return { reasoning_effort: 'low', include_reasoning: false };
    }
    if (model.startsWith('qwen/')) return { reasoning_effort: 'none' };
    return {};
  }

  /** The requested id, so cost and the call record name the agent's model. */
  protected override reportedModel(_serverModel: string | undefined, requested: string): string {
    return requested;
  }
}
