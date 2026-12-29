import { replyLanguageInstruction } from '../tts/voice-catalog';
import { withReplyLanguage } from './prompt-language';

describe('withReplyLanguage', () => {
  const hi = replyLanguageInstruction('hi');

  it('appends the instruction for a non-default language', () => {
    expect(withReplyLanguage('Be brief.', 'hi')).toContain(hi);
  });

  it('leaves the prompt alone for the default or no language', () => {
    expect(withReplyLanguage('Be brief.', 'en')).toBe('Be brief.');
    expect(withReplyLanguage('Be brief.', undefined)).toBe('Be brief.');
  });

  it('is idempotent', () => {
    const once = withReplyLanguage('Be brief.', 'hi');
    expect(withReplyLanguage(once, 'hi')).toBe(once);
  });

  it('names the language from the catalog for Hindi (Devanagari instruction text survives)', () => {
    const out = withReplyLanguage('Be brief.', 'hi');
    expect(out.startsWith('Be brief.')).toBe(true);
    expect(out.endsWith(hi)).toBe(true);
    const hinglish = replyLanguageInstruction('hinglish');
    expect(withReplyLanguage('x', 'hinglish')).toContain(hinglish);
    expect(
      withReplyLanguage(withReplyLanguage('x', 'hinglish'), 'hinglish').split(
        hinglish,
      ),
    ).toHaveLength(2);
  });

  it('still appends to an empty prompt', () => {
    expect(withReplyLanguage('', 'hi')).toContain(hi);
  });

  it('appends when the prompt only mentions the language in other words', () => {
    const out = withReplyLanguage(
      'Customers often speak Hindi; be polite.',
      'hi',
    );
    expect(out).toContain(hi);
  });

  it('only de-dupes the same language (another language is added, not replaced)', () => {
    const once = withReplyLanguage('Be brief.', 'hi');
    const twice = withReplyLanguage(once, 'es');
    expect(twice).toContain(hi);
    expect(twice).toContain(replyLanguageInstruction('es'));
  });
});
