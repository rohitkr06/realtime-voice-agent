/**
 * OpenRouter's free models, listed live: the set changes weekly (new
 * `:free` variants, stealth previews, retirements), so a hard-coded list goes
 * stale. https://openrouter.ai/docs/api/api-reference/models/get-models
 */

const MODELS_URL = 'https://openrouter.ai/api/v1/models?sort=most-popular';
const CACHE_TTL_MS = 10 * 60_000;
const MAX_FREE_MODELS = 20;

/** An OpenRouter model id: `author/slug`, optionally with a `:variant`. */
const MODEL_ID = /^[\w.-]+\/[\w.:-]+$/;

export interface OpenRouterModelOption {
  id: string;
  label: string;
  contextLength?: number;
}

interface RawModel {
  id: string;
  name?: string;
  context_length?: number;
  pricing?: { prompt?: string; completion?: string };
  architecture?: { output_modalities?: string[] };
  supported_parameters?: string[];
}

export function isOpenRouterModelId(id: string | undefined): id is string {
  return Boolean(id && id.length <= 80 && MODEL_ID.test(id));
}

/**
 * Free (both prices "0" — not every free model has a `:free` suffix), text
 * output, and tool calling: every call sends tools (end_call at least), and
 * OpenRouter rejects a tool request to a model without them. Keeps the API's
 * most-popular order.
 */
export function pickFreeModels(models: RawModel[]): OpenRouterModelOption[] {
  return models
    .filter(
      (m) =>
        isOpenRouterModelId(m.id) &&
        m.pricing?.prompt === '0' &&
        m.pricing?.completion === '0' &&
        (m.architecture?.output_modalities ?? ['text']).includes('text') &&
        (m.supported_parameters ?? []).includes('tools'),
    )
    .slice(0, MAX_FREE_MODELS)
    .map((m) => ({
      id: m.id,
      label: m.name ?? m.id,
      ...(m.context_length ? { contextLength: m.context_length } : {}),
    }));
}

let cache: { models: OpenRouterModelOption[]; at: number } | null = null;

/**
 * The free list, cached for every account alike (the endpoint is public and
 * the same for everyone). A failed refresh serves the last good list; with
 * none, it throws.
 */
export async function listFreeOpenRouterModels(): Promise<OpenRouterModelOption[]> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.models;
  try {
    const res = await fetch(MODELS_URL, { signal: AbortSignal.timeout(8_000) });
    if (!res.ok) throw new Error(`OpenRouter models API returned ${res.status}`);
    const body = (await res.json()) as { data?: RawModel[] };
    cache = { models: pickFreeModels(body.data ?? []), at: Date.now() };
    return cache.models;
  } catch (err) {
    if (cache) return cache.models;
    throw err;
  }
}

/** Whether `id` costs nothing to run on the operator's OpenRouter key. */
export async function isFreeOpenRouterModel(id: string): Promise<boolean> {
  if (id.endsWith(':free')) return true;
  const free = await listFreeOpenRouterModels().catch((): OpenRouterModelOption[] => []);
  return free.some((m) => m.id === id);
}
