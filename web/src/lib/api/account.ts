import { z } from 'zod';

// Which providers take a key, their names and stages come from the server's
// provider registry (voice catalog `keyProviders`), not from a list here.

const keyStatusSchema = z.object({
  configured: z.boolean(),
  last4: z.string().optional(),
});

const keysResponseSchema = z.record(z.string(), keyStatusSchema);

export type KeysResponse = z.infer<typeof keysResponseSchema>;

async function errorMessage(res: Response, fallback: string): Promise<string> {
  const err = (await res.json().catch(() => null)) as { message?: string | string[] } | null;
  return Array.isArray(err?.message) ? err.message.join(', ') : err?.message ?? fallback;
}

export async function fetchKeys(): Promise<KeysResponse> {
  const res = await fetch('/api/account/keys');
  if (!res.ok) throw new Error('Failed to load API keys');
  return keysResponseSchema.parse(await res.json());
}

export async function updateKeys(
  patch: Record<string, string | null>,
): Promise<KeysResponse> {
  const res = await fetch('/api/account/keys', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error('Failed to update API keys');
  return keysResponseSchema.parse(await res.json());
}

/**
 * Verify with the provider, then store. Throws with the provider's rejection
 * message; `verified` is false when the provider couldn't be asked.
 */
export async function saveKey(
  provider: string,
  key: string,
): Promise<{ keys: KeysResponse; verified: boolean }> {
  const res = await fetch(`/api/account/keys/${encodeURIComponent(provider)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key }),
  });
  if (!res.ok) throw new Error(await errorMessage(res, 'Failed to save key'));
  const data = z.object({ keys: keysResponseSchema, verified: z.boolean() }).parse(await res.json());
  return data;
}

const freeMinutesSchema = z.object({
  limitMinutes: z.number(),
  usedMs: z.number(),
  remainingMs: z.number(),
  resetsAt: z.number(),
  maxCallMinutes: z.number(),
  maxConcurrentCalls: z.number(),
  byokOnlyProviders: z.array(z.string()),
});

export type FreeMinutes = z.infer<typeof freeMinutesSchema>;

/** This month's free minutes on the platform's keys (calls without your own keys). */
export async function fetchFreeMinutes(): Promise<FreeMinutes> {
  const res = await fetch('/api/account/usage');
  if (!res.ok) throw new Error('Failed to load usage');
  return z.object({ freeMinutes: freeMinutesSchema }).parse(await res.json()).freeMinutes;
}

export type KeyCheck = 'valid' | 'invalid' | 'unverified';

export async function testKey(provider: string): Promise<KeyCheck> {
  const res = await fetch(`/api/account/keys/${encodeURIComponent(provider)}/test`, { method: 'POST' });
  if (!res.ok) throw new Error(await errorMessage(res, 'Failed to test key'));
  return z.object({ status: z.enum(['valid', 'invalid', 'unverified']) }).parse(await res.json()).status;
}
