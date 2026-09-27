/** Short backchannels that should not confirm barge-in on their own. */
const BACKCHANNEL_WORDS = new Set([
  'yeah',
  'yes',
  'yep',
  'yup',
  'ok',
  'okay',
  'hmm',
  'hm',
  'uh',
  'um',
  'huh',
  'right',
  'mhm',
  'mm',
  'mmm',
  'uhhuh',
  'uh-huh',
  'ah',
  'oh',
  // Hindi / Hinglish, romanised and Devanagari
  'haan',
  'han',
  'ha',
  'haa',
  'ji',
  'achha',
  'accha',
  'acha',
  'theek',
  'हाँ',
  'हां',
  'हा',
  'जी',
  'हम्म',
  'अच्छा',
  'ओके',
]);

/**
 * Returns true if transcript has at least one content word
 * (not only backchannel / filler words). Any script: stripping to a–z used
 * to erase Devanagari entirely, so Hindi speech never counted as words.
 */
export function hasContentWord(transcript: string): boolean {
  const words = transcript
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}'\s-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

  return words.some((w) => !BACKCHANNEL_WORDS.has(w));
}
