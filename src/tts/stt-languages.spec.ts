import {
  deepgramModelFor,
  HINGLISH,
  LANGUAGES,
  reconcileVoiceConfig,
  replyLanguageInstruction,
  STT_PROVIDERS,
  sttLanguageFor,
  voiceLanguage,
} from './voice-catalog';
import { resolveSttRate } from '../cost/cost-rates';
import { deepgramListenParams } from '../stt/providers/deepgram-stt.provider';

describe('Deepgram model per language', () => {
  it('keeps the cheaper nova-2 where it transcribes the language', () => {
    expect(deepgramModelFor(undefined, 'en')).toBe('nova-2');
    expect(deepgramModelFor(undefined, 'hi')).toBe('nova-2');
  });

  it('runs nova-3 for Indian languages and Hinglish, even if nova-2 was saved', () => {
    for (const lang of [
      'ta',
      'te',
      'bn',
      'mr',
      'gu',
      'kn',
      'pa',
      'ur',
      HINGLISH,
    ]) {
      expect(deepgramModelFor(undefined, lang)).toBe('nova-3');
      expect(deepgramModelFor('nova-2', lang)).toBe('nova-3');
    }
  });

  it('honours an explicit nova-3 choice for a language both models have', () => {
    expect(deepgramModelFor('nova-3', 'en')).toBe('nova-3');
  });

  it('every selectable language is transcribable by some STT model', () => {
    const deepgram = STT_PROVIDERS.find((p) => p.id === 'deepgram')!;
    const heard = new Set(deepgram.models.flatMap((m) => m.languages ?? []));
    for (const { id } of LANGUAGES) expect(heard).toContain(id);
  });
});

describe('Hinglish fan-out', () => {
  it('is code-switching on Deepgram and Hindi elsewhere', () => {
    expect(sttLanguageFor('deepgram', HINGLISH)).toBe('multi');
    expect(sttLanguageFor('pyai', HINGLISH)).toBe('hi');
    expect(sttLanguageFor('deepgram', 'ta')).toBe('ta');
  });

  it('is spoken with Hindi voices', () => {
    expect(voiceLanguage(HINGLISH)).toBe('hi');
    // Rumik Mulberry 1.5 speaks en + hi only — still valid for a Hinglish agent.
    const { voice } = reconcileVoiceConfig(
      { provider: 'rumik', model: 'mulberry' },
      HINGLISH,
    );
    expect(voice.model).toBe('mulberry');
  });

  it('asks the LLM for a natural Hindi-English mix', () => {
    expect(replyLanguageInstruction(HINGLISH)).toMatch(/Hinglish/);
    expect(replyLanguageInstruction('ta')).toBe(
      'Always reply in Tamil, whatever language the caller uses.',
    );
  });
});

describe('deepgramListenParams', () => {
  const base = { callId: 'c', roomName: 'r', participantId: 'p' };

  it('boosts with keyterm on nova-3 and keywords on nova-2', () => {
    const nova3 = deepgramListenParams({
      ...base,
      model: 'nova-3',
      keywords: ['Aria', 'Kotak'],
    });
    expect(nova3.getAll('keyterm')).toEqual(['Aria', 'Kotak']);
    expect(nova3.has('keywords')).toBe(false);

    const nova2 = deepgramListenParams({ ...base, keywords: ['Aria'] });
    expect(nova2.get('model')).toBe('nova-2');
    expect(nova2.getAll('keywords')).toEqual(['Aria']);
  });

  it('uses the 100 ms endpointing Deepgram recommends for code-switching', () => {
    expect(
      deepgramListenParams({ ...base, model: 'nova-3', language: 'multi' }).get(
        'endpointing',
      ),
    ).toBe('100');
    expect(
      deepgramListenParams({ ...base, model: 'nova-3', language: 'ta' }).get(
        'endpointing',
      ),
    ).toBe('200');
  });
});

describe('STT pricing by model', () => {
  it('prices the most specific key available', () => {
    expect(resolveSttRate('deepgram').rate).toBe(0.0043);
    expect(resolveSttRate('deepgram:nova-2').rate).toBe(0.0043);
    expect(resolveSttRate('deepgram:nova-3').rate).toBe(0.0077);
    expect(resolveSttRate('deepgram:nova-3:multi').rate).toBe(0.0092);
    expect(resolveSttRate('mystery').matched).toBe(false);
  });
});
