import { LlmRequest, LlmResponse } from '../../common/types/llm.types';

export const LLM_PROVIDER = Symbol('LLM_PROVIDER');

export interface LlmProvider {
  readonly name: string;
  /**
   * `onToken`, when provided, streams plain-text deltas as they arrive
   * (SSE under the hood) — the full `LlmResponse` is still returned at the
   * end either way, so non-streaming callers pass nothing and see no
   * behavior change. When the model instead produces a tool call, the
   * provider stops invoking `onToken` for that response (tool-call JSON is
   * not streamed — the caller only needs the complete structured call) and
   * simply returns it in the final result, same as the non-streaming path.
   */
  generateResponse(
    request: LlmRequest,
    apiKey?: string,
    signal?: AbortSignal,
    onToken?: (delta: string) => void,
  ): Promise<LlmResponse>;
}

export interface LlmProviderFactory {
  getProvider(name: string): LlmProvider;
  getAvailableProviders(): string[];
}
