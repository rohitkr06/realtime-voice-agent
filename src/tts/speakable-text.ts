/**
 * Emoji and pictographs, with the invisible joiners, variation selectors,
 * skin-tone modifiers, keycap marks and flag letters that build compound
 * ones — none of which a TTS engine should see.
 */
const EMOJI =
  /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}‍︎️⃣]/gu;

/**
 * Text as it should be *spoken*. LLMs — chattier and roleplay-tuned ones in
 * particular — emit emoji and markdown that TTS engines read aloud ("kiss
 * mark", "asterisk giggles asterisk") or choke on. Applied at the single point
 * every utterance passes before synthesis, so no provider ever sees them; the
 * on-screen caption keeps the model's original text.
 *
 * Deliberately narrow: `[tone]` tags and `<laugh>`-style events are left for
 * providers that use them (Rumik Muga), and `_` is kept (emails, handles).
 */
export function toSpeakableText(text: string): string {
  return text
    .replace(EMOJI, '')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '') // markdown headings
    .replace(/[*`~]+/g, '') // emphasis, code, strike marks
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?;:।])/g, '$1') // space left where an emoji sat before punctuation
    .trim();
}
