/**
 * Ordered provider fallback shared by TTS (VoiceAgentService) and the LLM
 * (LlmService). It is a policy, not orchestration — and the two guards below
 * are the difference between "a vendor blip is invisible" and "the caller
 * hears the agent talk over itself", which is worth testing directly.
 */

export interface ProviderAttemptContext {
  /** Provider being tried, in chain order. */
  provider: string;
  /** 0 for the primary, ≥1 for a fallback. */
  attempt: number;
  /**
   * Call this the moment the provider emits its first output (audio chunk,
   * text token). Once called, this attempt can no longer be abandoned.
   */
  markStreamed: () => void;
}

export interface FallbackHooks<T> {
  attempt: (ctx: ProviderAttemptContext) => Promise<T>;
  /** Told about each failure that will be retried, for logging / UI notices. */
  onFallback?: (
    failedProvider: string,
    nextProvider: string,
    error: Error,
  ) => void;
  /** True when the turn has been cancelled (barge-in, superseded turn). */
  isAborted?: () => boolean;
}

/**
 * Try each provider in order until one succeeds.
 *
 * Stops early — and rethrows — in two cases:
 *
 *  1. **Abort.** Barge-in and superseded turns cancel via AbortSignal.
 *     Retrying there would produce speech the caller just interrupted.
 *  2. **Output already emitted.** The caller has heard (or buffered) the
 *     start of it; a second attempt would splice two takes together, so a
 *     truncated one beats a corrupted one.
 *
 * In practice most provider failures (connection refused, 401, 429, model
 * error) happen before the first byte, which is exactly when falling back is
 * both safe and useful.
 */
export async function runWithFallback<T>(
  chain: string[],
  hooks: FallbackHooks<T>,
): Promise<T> {
  if (chain.length === 0) {
    throw new Error('Request failed: no provider available');
  }

  let lastError: Error | undefined;

  for (let index = 0; index < chain.length; index += 1) {
    const provider = chain[index]!;
    let streamed = false;

    try {
      return await hooks.attempt({
        provider,
        attempt: index,
        markStreamed: () => {
          streamed = true;
        },
      });
    } catch (err) {
      const error = err as Error;

      if (error.name === 'AbortError' || hooks.isAborted?.()) throw error;
      if (streamed) throw error;

      lastError = error;
      const next = chain[index + 1];
      if (next === undefined) break;
      hooks.onFallback?.(provider, next, error);
    }
  }

  throw lastError ?? new Error('Request failed: no provider available');
}
