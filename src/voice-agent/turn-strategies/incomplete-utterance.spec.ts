import { looksIncomplete } from './incomplete-utterance';

describe('looksIncomplete', () => {
  it.each([
    'main soch raha tha ki',
    'मैं तो सोच रहा था कि',
    'I was thinking that',
    'I want to book a table because',
    'my number is',
    'and then',
    'I need the one with the,',
    'so I was wondering...',
    'mujhe chahiye aur',
    'मुझे लगता है लेकिन',
  ])('holds the turn open for "%s"', (text) => {
    expect(looksIncomplete(text)).toBe(true);
  });

  it.each([
    'What time do you open?',
    'Who is it for?', // a question ends the turn even on a hanging word
    'I want to book a table for two.',
    'saath mein soenge',
    'मुझे कल की टिकट चाहिए।',
    'Thanks, that is all',
    '',
  ])('treats "%s" as finished', (text) => {
    expect(looksIncomplete(text)).toBe(false);
  });
});
