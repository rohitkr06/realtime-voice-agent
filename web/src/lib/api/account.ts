import { z } from 'zod';

export const PROVIDER_NAMES = [
  'openai',
  'claude',
  'elevenlabs',
  'cartesia',
  'deepgram',
  'pyai',
  'rumik',
  'openrouter',
] as const;
export type ProviderName = (typeof PROVIDER_NAMES)[number];

export const PROVIDER_LABELS: Record<ProviderName, string> = {
  openai: 'OpenAI',
  claude: 'Anthropic',
  elevenlabs: 'ElevenLabs',
  cartesia: 'Cartesia',
  deepgram: 'Deepgram',
  pyai: 'PyAI',
  rumik: 'Rumik',
  openrouter: 'OpenRouter',
};

export const PROVIDER_ROLES: Record<ProviderName, string> = {
  openai: 'LLM · TTS',
  claude: 'LLM',
  elevenlabs: 'TTS',
  cartesia: 'TTS',
  deepgram: 'STT',
  pyai: 'STT · TTS',
  rumik: 'TTS',
  openrouter: 'LLM',
};

const keyStatusSchema = z.object({
  configured: z.boolean(),
  last4: z.string().optional(),
});

const keysResponseSchema = z.record(z.string(), keyStatusSchema);

export type KeysResponse = z.infer<typeof keysResponseSchema>;

export async function fetchKeys(): Promise<KeysResponse> {
  const res = await fetch('/api/account/keys');
  if (!res.ok) throw new Error('Failed to load API keys');
  return keysResponseSchema.parse(await res.json());
}

export async function updateKeys(
  patch: Partial<Record<ProviderName, string | null>>,
): Promise<KeysResponse> {
  const res = await fetch('/api/account/keys', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error('Failed to update API keys');
  return keysResponseSchema.parse(await res.json());
}
