import { fetchWithRetry } from '../common/utils/fetch-with-retry';
import { CARTESIA_API_VERSION } from './providers/cartesia-tts.provider';
import type { VoiceCatalogEntry } from './voice-catalog';

/**
 * Cartesia's voice library, listed live with the caller's own key — the
 * static catalog carries one stock voice, but an account can use hundreds
 * plus its own clones. Only the picker reads this; synthesis still validates
 * through the catalog, where Cartesia allows any voice id.
 * API: https://docs.cartesia.ai/api-reference/voices/list
 */

interface CartesiaVoice {
  id: string;
  name: string;
  gender?: string | null;
  is_owner?: boolean;
}

const GENDER: Record<string, VoiceCatalogEntry['gender']> = {
  masculine: 'male',
  feminine: 'female',
  gender_neutral: 'neutral',
};

export function toCatalogEntry(v: CartesiaVoice): VoiceCatalogEntry {
  return {
    id: v.id,
    label: v.is_owner ? `${v.name} (your voice)` : v.name,
    gender: v.gender ? GENDER[v.gender] : undefined,
  };
}

/** Own voices first, then the library; each list sorted by name, no duplicates. */
export function mergeVoices(owned: CartesiaVoice[], library: CartesiaVoice[]): VoiceCatalogEntry[] {
  const byName = (a: CartesiaVoice, b: CartesiaVoice) => a.name.localeCompare(b.name);
  const seen = new Set<string>();
  const out: VoiceCatalogEntry[] = [];
  for (const v of [...[...owned].sort(byName), ...[...library].sort(byName)]) {
    if (!v?.id || !v.name || seen.has(v.id)) continue;
    seen.add(v.id);
    out.push(toCatalogEntry(v));
  }
  return out;
}

async function page(apiKey: string, params: Record<string, string>): Promise<CartesiaVoice[]> {
  const url = new URL('https://api.cartesia.ai/voices');
  url.searchParams.set('limit', '100');
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetchWithRetry(
    url,
    { headers: { Authorization: `Bearer ${apiKey}`, 'Cartesia-Version': CARTESIA_API_VERSION } },
    { attemptTimeoutMs: 5000 },
  );
  if (!res.ok) throw new Error(`Cartesia /voices returned HTTP ${res.status}`);
  const body = (await res.json()) as { data?: CartesiaVoice[] };
  return body.data ?? [];
}

// ponytail: first page only (100 own + 100 library) and no cache; the picker
// also accepts a pasted voice id for anything past that. Add pagination or a
// search box, plus a short per-account cache, if accounts outgrow it.
export async function listCartesiaVoices(
  apiKey: string,
  language?: string,
): Promise<VoiceCatalogEntry[]> {
  const [owned, library] = await Promise.all([
    page(apiKey, { is_owner: 'true' }),
    page(apiKey, language ? { language } : {}),
  ]);
  return mergeVoices(owned, library);
}
