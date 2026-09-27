import { verifyProviderKey } from './key-verifier';
import { PROVIDER_NAMES } from './account.service';
import { KEY_PROVIDERS } from '../tts/voice-catalog';

const reply = (status: number, body = '') =>
  jest.fn().mockResolvedValue(new Response(body, { status })) as unknown as typeof fetch;

describe('verifyProviderKey', () => {
  it('maps provider responses to valid / invalid / unverified', async () => {
    expect(await verifyProviderKey('openai', 'k', reply(200))).toBe('valid');
    expect(await verifyProviderKey('openai', 'k', reply(401))).toBe('invalid');
    expect(await verifyProviderKey('openai', 'k', reply(429))).toBe('unverified');
    expect(await verifyProviderKey('openai', 'k', reply(503))).toBe('unverified');
    const down = jest.fn().mockRejectedValue(new Error('ECONNRESET')) as unknown as typeof fetch;
    expect(await verifyProviderKey('openai', 'k', down)).toBe('unverified');
  });

  it('never probes providers without a known endpoint', async () => {
    const f = reply(200);
    expect(await verifyProviderKey('rumik', 'k', f)).toBe('unverified');
    expect(f).not.toHaveBeenCalled();
  });

  it('treats an ElevenLabs scope error as unverified, not a bad key', async () => {
    const scope = reply(401, '{"detail":{"status":"missing_permissions"}}');
    expect(await verifyProviderKey('elevenlabs', 'k', scope)).toBe('unverified');
    const bad = reply(401, '{"detail":{"status":"invalid_api_key"}}');
    expect(await verifyProviderKey('elevenlabs', 'k', bad)).toBe('invalid');
  });
});

describe('KEY_PROVIDERS', () => {
  it('has exactly one row per storable account key', () => {
    expect(KEY_PROVIDERS.map((p) => p.id).sort()).toEqual([...PROVIDER_NAMES].sort());
  });

  it('derives stages from the stage registries', () => {
    const stages = (id: string) => KEY_PROVIDERS.find((p) => p.id === id)?.stages;
    expect(stages('openai')).toEqual(['LLM', 'TTS']);
    expect(stages('pyai')).toEqual(['STT', 'TTS']);
    expect(stages('deepgram')).toEqual(['STT']);
  });
});
