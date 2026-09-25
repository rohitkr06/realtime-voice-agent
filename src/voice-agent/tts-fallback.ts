/**
 * TTS provider fallback. The retry runner itself is shared with the LLM and
 * lives in common/utils/provider-fallback.ts.
 */
export {
  runWithFallback,
  type FallbackHooks,
  type ProviderAttemptContext as TtsAttemptContext,
} from '../common/utils/provider-fallback';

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
