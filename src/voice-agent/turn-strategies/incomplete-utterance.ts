/**
 * Words a sentence does not end on. A transcript whose last word is one of
 * these was cut by a pause, not finished: "I was thinking that…", "main soch
 * raha tha ki…", "मुझे चाहिए कि…". English, romanised Hindi and Devanagari.
 */
const HANGING_WORDS = new Set([
  // English conjunctions, relatives, articles, prepositions, auxiliaries
  'and', 'or', 'but', 'so', 'because', 'cause', 'cuz', 'if', 'then', 'that',
  'which', 'who', 'whose', 'where', 'when', 'while', 'although', 'though',
  'unless', 'until', 'than', 'the', 'a', 'an', 'my', 'your', 'our', 'their',
  'his', 'her', 'its', 'to', 'of', 'for', 'with', 'from', 'about', 'into',
  'at', 'in', 'on', 'by', 'is', 'are', 'was', 'were', 'am', 'be', 'been',
  'have', 'has', 'had', 'do', 'does', 'did', 'can', 'could', 'will', 'would',
  'should', 'might', 'must', 'um', 'uh', 'like', 'also', 'plus', 'just',
  // Romanised Hindi / Hinglish
  'ki', 'ke', 'ka', 'aur', 'lekin', 'par', 'pe', 'magar', 'kyunki', 'kyonki',
  'toh', 'ya', 'jo', 'jab', 'agar', 'matlab', 'mera', 'meri', 'mere', 'se',
  'ko', 'mein', 'jaise', 'ki', 'phir', 'fir', 'balki', 'taki', 'taaki',
  // Devanagari
  'कि', 'के', 'का', 'की', 'और', 'लेकिन', 'पर', 'मगर', 'क्योंकि', 'तो', 'या',
  'जो', 'जब', 'अगर', 'मतलब', 'मेरा', 'मेरी', 'मेरे', 'से', 'को', 'में',
  'जैसे', 'फिर', 'बल्कि', 'ताकि',
]);

/**
 * True when the caller probably paused mid-sentence rather than finished.
 * Provider endpointing is purely acoustic — it hears silence, not grammar —
 * so without this a pause after "because" was answered as a whole turn.
 *
 * ponytail: a word list, not a model. It catches the common hanging-word and
 * trailing-off cases in English and Hindi; a semantic turn detector (Deepgram
 * Flux end-of-turn events, or a small EOU model scoring the transcript) is
 * the upgrade for everything else.
 */
export function looksIncomplete(transcript: string): boolean {
  const text = transcript.trim();
  if (!text) return false;
  // A question is a finished turn, whatever word precedes the mark.
  if (/[?？]$/.test(text)) return false;
  // Trailing off: ellipsis, comma, dash.
  if (/(\.\.\.|…|,|-|–|—)$/.test(text)) return true;

  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}'\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const last = words[words.length - 1];
  return last !== undefined && HANGING_WORDS.has(last);
}
