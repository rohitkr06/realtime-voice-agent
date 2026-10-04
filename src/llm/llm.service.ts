import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LlmRequest, LlmResponse } from '../common/types/llm.types';
import { ClaudeLlmProvider } from './providers/claude-llm.provider';
import { OpenAiLlmProvider } from './providers/openai-llm.provider';
import { OpenRouterLlmProvider } from './providers/openrouter-llm.provider';
import { GroqLlmProvider } from './providers/groq-llm.provider';
import { LlmProvider } from './interfaces/llm-provider.interface';
import { runWithFallback } from '../common/utils/provider-fallback';

/** One link in an LLM fallback chain: a provider and the key to call it with. */
export interface LlmRoute {
  provider: string;
  /** BYOK key; undefined = the provider's operator env key. */
  apiKey?: string;
}

@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);
  private readonly providers: Map<string, LlmProvider>;

  constructor(
    private readonly configService: ConfigService,
    private readonly openAiProvider: OpenAiLlmProvider,
    private readonly claudeProvider: ClaudeLlmProvider,
    private readonly openRouterProvider: OpenRouterLlmProvider,
    // Optional so existing positional test constructions keep working.
    @Optional() private readonly groqProvider?: GroqLlmProvider,
  ) {
    this.providers = new Map<string, LlmProvider>([
      [openAiProvider.name, openAiProvider],
      [claudeProvider.name, claudeProvider],
      [openRouterProvider.name, openRouterProvider],
      ...(groqProvider ? [[groqProvider.name, groqProvider] as [string, LlmProvider]] : []),
    ]);
  }

  getAvailableProviders(): string[] {
    return Array.from(this.providers.keys());
  }

  getProvider(name?: string): LlmProvider {
    const providerName =
      name ?? this.configService.get<string>('providers.llm') ?? 'openai';
    const provider = this.providers.get(providerName);
    if (!provider) {
      throw new NotFoundException(`LLM provider "${providerName}" not found`);
    }
    return provider;
  }

  async generateResponse(
    request: LlmRequest,
    providerName?: string,
    apiKey?: string,
    signal?: AbortSignal,
    onToken?: (delta: string) => void,
  ): Promise<LlmResponse> {
    const provider = this.getProvider(providerName);
    this.logger.log(`Generating LLM response with provider: ${provider.name}`);
    return provider.generateResponse(request, apiKey, signal, onToken);
  }

  /**
   * generateResponse across an ordered chain of providers. A failure before
   * the first token (429 from a rate-limited free model, 5xx, stalled stream,
   * empty reply) moves to the next route; a failure after a token was
   * streamed does not — that text may already be spoken, and a second
   * model's answer would be spliced onto it. Aborts are never retried.
   */
  async generateWithFallback(
    request: LlmRequest,
    routes: LlmRoute[],
    signal?: AbortSignal,
    onToken?: (delta: string) => void,
    onFallback?: (failed: string, next: string, error: Error) => void,
  ): Promise<LlmResponse> {
    const keys = new Map(routes.map((r) => [r.provider, r.apiKey]));
    return runWithFallback<LlmResponse>(
      [...new Set(routes.map((r) => r.provider))],
      {
        isAborted: () => Boolean(signal?.aborted),
        onFallback: (failed, next, error) => {
          this.logger.warn(
            `LLM provider "${failed}" failed (${error.message}) — falling back to "${next}"`,
          );
          onFallback?.(failed, next, error);
        },
        attempt: ({ provider, attempt, markStreamed }) =>
          this.generateResponse(
            // The agent's model names a model of its own provider; a fallback
            // provider runs its own default instead.
            attempt === 0 ? request : { ...request, model: undefined },
            provider,
            keys.get(provider),
            signal,
            onToken
              ? (delta) => {
                  markStreamed();
                  onToken(delta);
                }
              : undefined,
          ),
      },
    );
  }
}
