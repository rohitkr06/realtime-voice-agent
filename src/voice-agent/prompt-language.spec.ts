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
});
