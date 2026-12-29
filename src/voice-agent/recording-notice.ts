/**
 * Said before the greeting on recorded phone calls. A phone caller sees no
 * screen, so this is the only way they learn about the recording, and many
 * places require telling them. Turning off "Record calls" removes it.
 *
 * English unless the agent speaks Hindi, like the default silence lines.
 */
const NOTICES: Record<string, string> = {
  en: 'This call is recorded.',
  hi: 'यह कॉल रिकॉर्ड की जा रही है।',
};
NOTICES.hinglish = NOTICES.hi;

export function recordingNotice(language: string | undefined): string {
  return NOTICES[language ?? 'en'] ?? NOTICES.en;
}
