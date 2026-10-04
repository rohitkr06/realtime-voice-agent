import { CARTESIA_API_VERSION } from '../tts/providers/cartesia-tts.provider';

/**
 * - valid: the provider accepted the key on a free, read-only call.
 * - invalid: the provider said the key itself is bad (401).
 * - unverified: we couldn't tell (no probe for this provider, outage, timeout,
 *   rate limit). The key is saved anyway: blocking a correct key because a
 *   provider hiccuped is worse than storing a wrong one, which the call
 *   pipeline already reports clearly.
 */
export type KeyCheck = 'valid' | 'invalid' | 'unverified';

interface Probe {
  url: string;
  headers: Record<string, string>;
  /** Default: a 401. Override where 401 also means "valid key, missing scope". */
  rejects?: (status: number, body: string) => boolean;
}

/** Cheapest authenticated GET per provider. PyAI, Rumik and Sarvam publish none, so they stay unverified. */
const PROBES: Record<string, (key: string) => Probe> = {
  openai: (key) => ({
    url: 'https://api.openai.com/v1/models',
    headers: { Authorization: `Bearer ${key}` },
  }),
  claude: (key) => ({
    url: 'https://api.anthropic.com/v1/models?limit=1',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
  }),
  openrouter: (key) => ({
    url: 'https://openrouter.ai/api/v1/key',
    headers: { Authorization: `Bearer ${key}` },
  }),
  groq: (key) => ({
    url: 'https://api.groq.com/openai/v1/models',
    headers: { Authorization: `Bearer ${key}` },
  }),
  deepgram: (key) => ({
    url: 'https://api.deepgram.com/v1/projects',
    headers: { Authorization: `Token ${key}` },
  }),
  cartesia: (key) => ({
    url: 'https://api.cartesia.ai/voices?limit=1',
    headers: { Authorization: `Bearer ${key}`, 'Cartesia-Version': CARTESIA_API_VERSION },
  }),
  elevenlabs: (key) => ({
    url: 'https://api.elevenlabs.io/v1/models',
    headers: { 'xi-api-key': key },
    // Scoped ElevenLabs keys get a 401 `missing_permissions` for endpoints
    // outside their scope; only `invalid_api_key` means the key is wrong.
    rejects: (status, body) => status === 401 && body.includes('invalid_api_key'),
  }),
};

export async function verifyProviderKey(
  provider: string,
  key: string,
  fetchImpl: typeof fetch = fetch,
): Promise<KeyCheck> {
  const make = PROBES[provider];
  if (!make) return 'unverified';
  const probe = make(key);
  try {
    const res = await fetchImpl(probe.url, {
      headers: probe.headers,
      signal: AbortSignal.timeout(8000),
    });
    const body = res.ok ? '' : await res.text().catch(() => '');
    const rejects = probe.rejects ?? ((status: number) => status === 401);
    if (rejects(res.status, body)) return 'invalid';
    return res.ok ? 'valid' : 'unverified';
  } catch {
    return 'unverified';
  }
}
