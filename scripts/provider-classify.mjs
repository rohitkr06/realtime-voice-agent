// Pure classifier for the daily provider smoke check (B17). No I/O, no keys: it only sees
// the HTTP status and body text of a provider response, so it is safe to unit test with
// canned responses and can never echo a credential.

/** Body fragments that mean "the account has no money/quota left" across providers. */
const OUT_OF_CREDIT_PATTERNS = [
  /insufficient_quota/i, // OpenAI 429
  /exceeded your current quota/i, // OpenAI
  /credit balance is too low/i, // Anthropic 400
  /quota_exceeded/i, // ElevenLabs
  /insufficient[_ ](credits?|funds|balance)/i, // Deepgram INSUFFICIENT_CREDITS, OpenRouter
  /out of credits?/i,
  /payment required/i,
  /billing/i, // "billing hard limit", "check your plan and billing details"
];

/**
 * @param {{ status?: number, body?: string, hasKey?: boolean }} r
 * @returns {'ok' | 'no-key' | 'out-of-credit' | 'error'}
 */
export function classifyProviderResponse({
  status,
  body = '',
  hasKey = true,
} = {}) {
  if (!hasKey) return 'no-key';
  if (typeof status !== 'number') return 'error'; // network failure, timeout
  if (status >= 200 && status < 300) return 'ok';
  if (status === 402) return 'out-of-credit';
  // Only 4xx carry quota signals; a 5xx page that happens to mention billing is an outage.
  if (
    status >= 400 &&
    status < 500 &&
    OUT_OF_CREDIT_PATTERNS.some((p) => p.test(body))
  ) {
    return 'out-of-credit';
  }
  return 'error';
}
