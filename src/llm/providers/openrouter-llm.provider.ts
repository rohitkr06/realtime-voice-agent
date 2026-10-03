import { Injectable, Logger } from '@nestjs/common';
import { OpenAiLlmProvider } from './openai-llm.provider';
import type { LlmRequest, LlmResponse } from '../../common/types/llm.types';

export const OPENROUTER_DEFAULT_MODEL =
  'nvidia/nemotron-3-ultra-550b-a55b:free';

/** Models that rejected `reasoning: none` in this process (see generateResponse). */
const mandatoryReasoningModels = new Set<string>();

/**
 * OpenRouter — one key, hundreds of models, including free (`:free`) ones.
 * The API is OpenAI Chat Completions, so this only swaps endpoint, key and
 * model; streaming, tool calling and cancellation are inherited.
 * https://openrouter.ai/docs/quickstart
 *
 * Things specific to OpenRouter that the base class already handles:
 * - `: OPENROUTER PROCESSING` keep-alive comment lines (skipped: not `data:`)
 * - mid-stream errors delivered in-stream with HTTP 200 (thrown)
 * - aborting the connection stops generation and billing on most providers
 *
 * Free models are capped at 20 requests/min and 50/day per account (1000/day
 * once $10 of credits were ever bought) and fail with 429 beyond that. Every
 * voice turn is at least one request, so a free model needs a paid fallback —
 * see LlmService.generateWithFallback.
 */
@Injectable()
export class OpenRouterLlmProvider extends OpenAiLlmProvider {
  override readonly name = 'openrouter';
  protected override readonly label = 'OpenRouter';
  protected override readonly url =
    'https://openrouter.ai/api/v1/chat/completions';
  protected override readonly apiKeyConfigPath = 'openrouter.apiKey';
  protected override readonly logger = new Logger(OpenRouterLlmProvider.name);

  protected override model(): string {
    return (
      this.configService.get<string>('openrouter.model') ||
      OPENROUTER_DEFAULT_MODEL
    );
  }

  protected override extraBody(model: string): Record<string, unknown> {
    // Reasoning models (Nemotron 3 Ultra among them) think before the first
    // spoken token by default — seconds of dead air on a call. 'none' turns it
    // off where the model allows ('default' sends nothing). A model that
    // refused 'none' gets the least thinking it accepts, kept out of the reply.
    const effort =
      this.configService.get<string>('openrouter.reasoningEffort') || 'none';
    // Usage needs nothing extra: every OpenRouter stream ends with a usage chunk.
    if (effort === 'default') return {};
    if (effort === 'none' && mandatoryReasoningModels.has(model)) {
      return { reasoning: { effort: 'low', exclude: true } };
    }
    return { reasoning: { effort } };
  }

  /**
   * Any free model can be picked now, and some can't turn reasoning off: they
   * answer 'none' with a 400 before generating anything. Retry once with
   * minimal reasoning and remember the model, so only its first turn pays the
   * extra round-trip. Nothing was streamed yet, so the retry is safe.
   */
  override async generateResponse(
    request: LlmRequest,
    apiKey?: string,
    signal?: AbortSignal,
    onToken?: (delta: string) => void,
  ): Promise<LlmResponse> {
    try {
      return await super.generateResponse(request, apiKey, signal, onToken);
    } catch (err) {
      const model = request.model ?? this.model();
      if (
        !/reasoning is mandatory/i.test((err as Error).message) ||
        mandatoryReasoningModels.has(model)
      ) {
        throw err;
      }
      mandatoryReasoningModels.add(model);
      this.logger.log(`${model} requires reasoning; retrying with effort "low"`);
      return super.generateResponse(request, apiKey, signal, onToken);
    }
  }

  /**
   * The requested id, not the server's echo: cost tracking keys on it, and a
   * `:free` call must never be priced as the paid variant if the response
   * names the base model or a provider-specific id instead. The agent's
   * chosen model when it has one, not the env default.
   */
  protected override reportedModel(_serverModel: string | undefined, requested: string): string {
    return requested;
  }
}
