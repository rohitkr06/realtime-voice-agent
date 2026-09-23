/**
 * Retry policy for TTS provider fallback.
 *
 * Kept separate from VoiceAgentService because it is a policy, not session
 * orchestration — and because the two guards below are the difference between
 * "a vendor blip is invisible" and "the caller hears the agent talk over
 * itself", which is worth testing directly rather than through a service with
 * sixteen collaborators.
 */

export interface TtsAttemptContext {
  /** Provider being tried, in chain order. */
  provider: string;
  /** 0 for the primary, ≥1 for a fallback. */
  attempt: number;
  /**
   * Call this the moment the provider emits its first audio chunk. Once
   * called, this attempt can no longer be abandoned — see `runWithFallback`.
   */
  markStreamed: () => void;
}

export interface FallbackHooks<T> {
  attempt: (ctx: TtsAttemptContext) => Promise<T>;
  /** Told about each failure that will be retried, for logging / UI notices. */
  onFallback?: (failedProvider: string, nextProvider: string, error: Error) => void;
  /** True when the turn has been cancelled (barge-in, superseded turn). */
  isAborted?: () => boolean;
}

/**
 * Try each provider in order until one succeeds.
 *
 * Stops early — and rethrows — in two cases:
 *
 *  1. **Abort.** Barge-in and superseded turns cancel via AbortSignal.
 *     Retrying there would synthesize speech the caller just interrupted.
 *  2. **Audio already emitted.** On the live path the listener has heard the
 *     opening chunks; on the prefetch path the caller is accumulating chunks
 *     in its own buffer. Either way a second attempt splices two takes
 *     together, so a truncated take beats a corrupted one.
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
    throw new Error('TTS failed: no provider available');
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

  throw lastError ?? new Error('TTS failed: no provider available');
}

/**
 * Primary provider first, then the platform default, then anything else
 * registered. Deduped and capped so one bad turn cannot stall the call while
 * every vendor in the list times out in sequence.
 */
export function buildFallbackChain(
  primary: string | undefined,
  platformDefault: string,
  available: string[],
  maxAttempts = 3,
): string[] {
  const candidates = [primary ?? platformDefault, platformDefault, ...available];
  return [...new Set(candidates.filter(Boolean))].slice(0, maxAttempts) as string[];
}
