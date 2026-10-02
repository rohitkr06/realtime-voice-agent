import { resolveLlmRate, resolveSttRate, resolveTtsRate } from './cost-rates';

/**
 * Per-minute prices for the Voice tab's cost estimate, derived from the list
 * prices in cost-rates.ts. Only STT is really billed per minute; TTS (per
 * character) and the LLM (per token) need a model of a typical call, and
 * every assumption that model makes is a constant here, so the estimate and
 * its caveats stay in one place. Actual per-call cost is still measured
 * exactly by CostService; this is only the before-you-save number.
 */

/** Spoken English runs ~150 words (~900 characters) a minute. */
const SPOKEN_CHARS_PER_MINUTE = 900;
/** The agent talks for about half of the call; the caller the rest. */
const AGENT_TALK_SHARE = 0.5;
/** Agent characters synthesized per call minute. */
export const TTS_CHARS_PER_MINUTE = SPOKEN_CHARS_PER_MINUTE * AGENT_TALK_SHARE;

/** A reply every ~15 s; each one resends the prompt and the history. */
const LLM_TURNS_PER_MINUTE = 4;
const CHARS_PER_TOKEN = 4;
/**
 * History grows through the call, so the per-minute LLM cost depends on call
 * length. The estimate is the average over a call of this length.
 */
export const REFERENCE_CALL_MINUTES = 3;
const HISTORY_TOKENS_PER_MINUTE = SPOKEN_CHARS_PER_MINUTE / CHARS_PER_TOKEN;
const AVG_HISTORY_TOKENS =
  (HISTORY_TOKENS_PER_MINUTE * REFERENCE_CALL_MINUTES) / 2;
const OUTPUT_TOKENS_PER_MINUTE = TTS_CHARS_PER_MINUTE / CHARS_PER_TOKEN;

const round = (usd: number, places: number) =>
  Math.round(usd * 10 ** places) / 10 ** places;

/** Per-minute TTS price; null when the provider publishes no per-character rate. */
export function ttsPricePerMin(provider: string): number | null {
  const { rate, matched } = resolveTtsRate(provider);
  return matched ? round((rate * TTS_CHARS_PER_MINUTE) / 1_000_000, 4) : null;
}

/** `key` is `provider`, `provider:model` or `provider:model:multi` (see resolveSttRate). */
export function sttPricePerMin(key: string): number | null {
  const { rate, matched } = resolveSttRate(key);
  return matched ? rate : null;
}

export interface LlmPricing {
  /** Cost per minute with an empty system prompt: history plus the reply. */
  pricePerMin: number;
  /** Added per minute for every 1,000 tokens of system prompt. */
  promptPricePerMinPer1kTokens: number;
}

/**
 * The system prompt is resent on every turn, so it usually dominates; the
 * editor knows its length and adds that part itself. Null for a model with
 * no known rate (an arbitrary OpenRouter id) rather than a guessed price.
 */
export function llmPricing(model: string): LlmPricing | null {
  const { rate, matched } = resolveLlmRate(model);
  if (!matched) return null;
  const input = rate.inputPerMillion / 1_000_000;
  const output = rate.outputPerMillion / 1_000_000;
  return {
    pricePerMin: round(
      LLM_TURNS_PER_MINUTE * AVG_HISTORY_TOKENS * input +
        OUTPUT_TOKENS_PER_MINUTE * output,
      6,
    ),
    promptPricePerMinPer1kTokens: round(LLM_TURNS_PER_MINUTE * 1000 * input, 6),
  };
}
