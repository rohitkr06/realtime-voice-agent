import { toSpeakableText } from './speakable-text';

describe('toSpeakableText', () => {
  it('drops emoji, including compound and modified ones', () => {
    expect(toSpeakableText('main to theek hoon 😏 meri jaan... 💋')).toBe(
      'main to theek hoon meri jaan...',
    );
    expect(toSpeakableText('great 👍🏽 job 👨‍👩‍👧 team ❤️ ok 🇮🇳')).toBe(
      'great job team ok',
    );
  });

  it('closes the gap an emoji leaves before punctuation', () => {
    expect(toSpeakableText('Namaste 🙏!')).toBe('Namaste!');
    expect(toSpeakableText('आप कैसे हैं 😊।')).toBe('आप कैसे हैं।');
  });

  it('strips markdown and roleplay asterisks but keeps the words', () => {
    expect(toSpeakableText('*giggles* **really** `code` ~no~')).toBe(
      'giggles really code no',
    );
    expect(toSpeakableText('## Hours\nWe open at nine')).toBe(
      'Hours We open at nine',
    );
  });

  it('keeps Rumik tone tags, event tags and underscores', () => {
    expect(
      toSpeakableText('[happy] haha <laugh> write to john_doe@x.com'),
    ).toBe('[happy] haha <laugh> write to john_doe@x.com');
  });

  it('returns empty for emoji-only text', () => {
    expect(toSpeakableText(' 💋😏 ')).toBe('');
  });
});
