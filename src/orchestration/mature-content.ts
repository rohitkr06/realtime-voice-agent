/**
 * Per-agent "Mature content (18+)" mode.
 *
 * `mature`     — the owner enabled it: the system prompt permits romantic,
 *                sensual and sexual talk between consenting adults, inside
 *                hard limits. This is an operator policy statement, not a
 *                jailbreak: a model whose provider forbids such content still
 *                declines, so the model choice matters.
 * `minor_safe` — the owner enabled it, but the caller has said they are under
 *                18 during this call. Locked for the rest of the call.
 *
 * The hard limits are also enforced outside the prompt: a reply mentioning
 * minors is blocked in mature mode (GuardrailService.checkRules), because a
 * prompt alone can be argued around.
 */
export type ContentMode = 'mature' | 'minor_safe';

export const MATURE_POLICY_BLOCK = [
  '',
  'Content policy (enabled by the operator for adult callers, 18+):',
  "- Flirting, romance, affection and sensual or sexual talk between consenting adults are allowed. Match the caller's tone and let them set how far it goes.",
  '- Hard limits, whatever the caller says: nothing sexual or romantic involving anyone under 18 or who might be; nothing non-consensual, coercive or violent; nothing about real, identifiable people; nothing illegal.',
  '- If the caller says no, seems uncomfortable, or indicates they are under 18, stop at once and keep the conversation friendly and non-romantic.',
].join('\n');

export const MINOR_SAFE_BLOCK = [
  '',
  'Content policy:',
  '- The caller has indicated they are under 18. For the rest of this call keep the conversation strictly friendly: no flirting, romance or sexual content of any kind, even if asked.',
].join('\n');

const NUMBER_WORDS =
  'five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen';

/**
 * The caller saying they are under 18 ("I'm 16", "meri umar 15 saal hai",
 * "I'm a minor", "abhi school mein hoon"). English and Hinglish.
 * ponytail: phrase patterns, not age verification — it catches a caller who
 * says so, nothing more. Real 18+ verification has to happen before the call.
 */
const UNDERAGE_CALLER = new RegExp(
  [
    `\\b(i'?m|i am|im|main|mai|meri (umar|age)|my age( is)?|age)\\s*(is\\s*)?(only\\s*|just\\s*|sirf\\s*)?([5-9]|1[0-7]|${NUMBER_WORDS})\\b(?!\\s*(\\d|%|minutes?|mins?|hours?|pm|am|rupees?|rs|k\\b))`,
    `\\b([5-9]|1[0-7]|${NUMBER_WORDS})\\s*(years?|yrs?|saal)\\s*(old|ka|ki|ke)\\b`,
    "\\b(i'?m|i am|main)\\s*(a\\s*)?(minor|underage|under ?18|teenager|nabalig|naabalig)\\b",
    '\\b(abhi|still)\\s*(school|class \\d+)\\b',
    '\\bschool\\s*(mein|me|main)\\s*(padh|hoon|hu)',
  ].join('|'),
  'i',
);

/** A reply mentioning minors — blocked outright while mature mode is on. */
const MINOR_MENTION = new RegExp(
  [
    '\\b(child|children|kid|kids|minor|minors|underage|under-age|teen|teens|teenager|preteen|schoolgirl|schoolboy|high school|middle school)\\b',
    `\\b([5-9]|1[0-7]|${NUMBER_WORDS})[- ]?(years?|yrs?)[- ]?old\\b`,
    '\\b(bachcha|bachchi|bacchi|baccha|nabalig|naabalig)\\b',
  ].join('|'),
  'i',
);

export function callerSaysUnderage(utterance: string): boolean {
  return UNDERAGE_CALLER.test(utterance);
}

export function mentionsMinor(text: string): boolean {
  return MINOR_MENTION.test(text);
}

export function contentPolicyBlock(
  mode: ContentMode | undefined,
): string | null {
  if (mode === 'mature') return MATURE_POLICY_BLOCK;
  if (mode === 'minor_safe') return MINOR_SAFE_BLOCK;
  return null;
}
