import { BadRequestException } from '@nestjs/common';
import {
  LLM_PROVIDERS,
  STT_PROVIDERS,
  TTS_CATALOG,
  getProviderEntry,
  normalizeStoredVoice,
  reconcileVoiceConfig,
} from './voice-catalog';

/**
 * reconcileVoiceConfig is the one piece of real branching in the voice config
 * redesign — it decides what survives a provider, model or language change.
 * Everything else is plumbing that the type checker already covers.
 */
describe('reconcileVoiceConfig', () => {
  it('drops a voice that belongs to a different provider', () => {
    const { voice, notes } = reconcileVoiceConfig({
      provider: 'cartesia',
      voiceId: '21m00Tcm4TlvDq8ikWAM', // Rachel — an ElevenLabs voice
    });

    expect(voice.provider).toBe('cartesia');
    expect(voice.voiceId).not.toBe('21m00Tcm4TlvDq8ikWAM');
    expect(voice.voiceId).toBe(getProviderEntry('cartesia')!.models[0].voices[0].id);
    expect(notes.join(' ')).toMatch(/different provider/i);
  });

  it('rejects an unknown voice on a provider with a closed voice list', () => {
    const { voice, notes } = reconcileVoiceConfig({
      provider: 'openai',
      voiceId: 'not-a-real-voice',
    });

    expect(voice.voiceId).toBe('alloy');
    expect(notes.join(' ')).toMatch(/not a OpenAI voice/i);
  });

  it('keeps a custom voice id where the provider allows one', () => {
    const { voice } = reconcileVoiceConfig({
      provider: 'elevenlabs',
      voiceId: 'my-cloned-voice-abc123',
    });

    expect(voice.voiceId).toBe('my-cloned-voice-abc123');
  });

  it('moves off an English-only model when the language is not English', () => {
    const english = reconcileVoiceConfig({ provider: 'elevenlabs' }, 'en');
    expect(english.voice.model).toBe('eleven_turbo_v2');

    const hindi = reconcileVoiceConfig(
      { provider: 'elevenlabs', model: 'eleven_turbo_v2' },
      'hi',
    );
    expect(hindi.voice.model).not.toBe('eleven_turbo_v2');
    expect(
      getProviderEntry('elevenlabs')!.models.find((m) => m.id === hindi.voice.model)!.languages,
    ).toContain('*');
    expect(hindi.notes.join(' ')).toMatch(/does not speak "hi"/i);
  });

  it('re-clamps speed into the new provider range', () => {
    // 1.4x is legal on Cartesia (0.6–1.5) but not on ElevenLabs (0.7–1.2).
    expect(reconcileVoiceConfig({ provider: 'cartesia', speed: 1.4 }).voice.speed).toBe(1.4);

    const { voice, notes } = reconcileVoiceConfig({ provider: 'elevenlabs', speed: 1.4 });
    expect(voice.speed).toBe(1.2);
    expect(notes.join(' ')).toMatch(/clamped/i);
  });

  it('drops speed entirely for a provider that has no speed control', () => {
    const { voice, notes } = reconcileVoiceConfig({ provider: 'pyai', speed: 1.3 });

    expect(voice.speed).toBeUndefined();
    expect(notes.join(' ')).toMatch(/no speed control/i);
  });

  it('keeps only options the selected provider declares, clamped to range', () => {
    const { voice, notes } = reconcileVoiceConfig({
      provider: 'elevenlabs',
      options: { stability: 5, volume: 2 },
    });

    expect(voice.options).toEqual({ stability: 1 });
    expect(notes.join(' ')).toMatch(/not a ElevenLabs option/i);
  });

  it('rejects an unknown provider rather than silently defaulting', () => {
    expect(() => reconcileVoiceConfig({ provider: 'nope' })).toThrow(BadRequestException);
  });

  it('is idempotent — reconciling its own output changes nothing', () => {
    const first = reconcileVoiceConfig({ provider: 'elevenlabs', speed: 1.4 }, 'hi').voice;
    const second = reconcileVoiceConfig(first, 'hi');

    expect(second.voice).toEqual(first);
    expect(second.notes).toEqual([]);
  });
});

describe('normalizeStoredVoice', () => {
  it('folds a pre-catalog agent document into a valid voice config', () => {
    const legacy = {
      defaultProviders: { tts: 'elevenlabs' },
      voiceId: 'pNInz6obpgDQGcFmaJgB', // Adam
      voiceSpeed: 1.1,
    };

    expect(normalizeStoredVoice(legacy, 'en')).toEqual({
      provider: 'elevenlabs',
      voiceId: 'pNInz6obpgDQGcFmaJgB',
      model: 'eleven_turbo_v2',
      speed: 1.1,
    });
  });

  it('falls back to the platform default rather than failing to load', () => {
    const broken = { defaultProviders: { tts: 'a-provider-we-removed' } };

    expect(normalizeStoredVoice(broken).provider).toBe('openai');
  });

  it('prefers an already-migrated voice over the legacy fields', () => {
    const migrated = {
      voice: { provider: 'cartesia', voiceId: 'a0e99841-438c-4a64-b679-ae501e7d6091' },
      defaultProviders: { tts: 'openai' },
      voiceId: 'nova',
    };

    expect(normalizeStoredVoice(migrated).provider).toBe('cartesia');
  });
});

describe('catalog integrity', () => {
  it.each(TTS_CATALOG)('$id declares a default model that exists', (provider) => {
    expect(provider.models.map((m) => m.id)).toContain(provider.defaultModel);
  });

  it.each(TTS_CATALOG)('$id lists at least one voice per model', (provider) => {
    for (const model of provider.models) {
      expect(model.voices.length).toBeGreaterThan(0);
    }
  });
});

describe('provider registry metadata', () => {
  it('gives every provider the fields the Voice tab compares on', () => {
    for (const p of [...STT_PROVIDERS, ...LLM_PROVIDERS, ...TTS_CATALOG]) {
      expect(p.latencyMs).toBeGreaterThan(0);
      expect(typeof p.streaming).toBe('boolean');
      expect(p.keyProvider).toBeTruthy();
    }
    for (const p of [...STT_PROVIDERS, ...LLM_PROVIDERS]) expect(p.models.length).toBeGreaterThan(0);
  });

  it('derives prices from the cost table, null where no rate is published', () => {
    // $15 / 1M chars × 450 agent chars/min
    expect(getProviderEntry('openai')?.pricePerMin).toBeCloseTo(0.0068, 4);
    expect(getProviderEntry('rumik')?.pricePerMin).toBeNull();
    const deepgram = STT_PROVIDERS.find((p) => p.id === 'deepgram')!;
    expect(deepgram.pricePerMin).toBe(0.0043);
    expect(deepgram.models.find((m) => m.id === 'nova-3')).toMatchObject({
      pricePerMin: 0.0077,
      pricePerMinByLanguage: { hinglish: 0.0092 },
    });
    for (const p of LLM_PROVIDERS) {
      expect(p.pricePerMin).not.toBeNull();
      expect(p.promptPricePerMinPer1kTokens).not.toBeNull();
    }
  });
});