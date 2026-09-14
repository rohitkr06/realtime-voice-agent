import { TtsWordTimestamp } from '../common/types/tts.types';

/**
 * Schedules one sentence's caption words to reveal at the exact moment
 * each word's audio is actually due to play, per real per-word offsets
 * from the TTS provider (Cartesia's `add_timestamps`) — not a fixed-cadence
 * animation, and not the whole sentence at once. Word offsets are relative
 * to THIS sentence's own audio start, so each sentence needs its own
 * instance, anchored via `onAudioStart(anchorMs)`.
 *
 * The anchor is an explicit wall-clock timestamp, not "now" — enqueueing a
 * sentence's audio into the room's playback queue finishes far faster than
 * the audio itself takes to actually play (the queue can buffer many
 * seconds ahead), so for the second and later sentences in a turn, "when
 * this sentence's publish call started" and "when its audio will actually
 * be heard" are very different moments. The caller (VoiceAgentService)
 * tracks a virtual playback clock — the real start time of the turn's
 * first sentence, plus the cumulative audio duration of every sentence
 * already queued — and passes that as the anchor here. Without this, two
 * sentences queued back-to-back reveal (and did, in production) their
 * words interleaved out of order, since sentence 2's words would start
 * firing while sentence 1's were still mid-flight for several more real
 * seconds.
 *
 * Works the same regardless of TTS provider: with real word timestamps
 * (Cartesia today) each word gets its own precise reveal time; without
 * them, `onSentenceSettled` schedules the whole sentence as a single
 * "word" due at the anchor — still correctly paced against the virtual
 * clock, just at coarser granularity. Switching providers narrows
 * precision, never reintroduces the ordering bug.
 *
 * Timers are handed to `registerTimer` rather than tracked internally so
 * the caller can cancel every pending reveal across ALL sentences in a
 * turn at once on barge-in/supersede — a word whose timer never fires is
 * simply never revealed, which is what keeps the transcript from ever
 * showing more than what was actually heard.
 */
export class SentenceCaptionScheduler {
  private audioStartedAt: number | null = null;
  private pendingWords: TtsWordTimestamp[] = [];
  private anyWordScheduled = false;

  constructor(
    private readonly fallbackText: string,
    private readonly revealWord: (word: string) => void,
    private readonly registerTimer: (timer: ReturnType<typeof setTimeout>) => void,
    private readonly now: () => number = Date.now,
  ) {}

  // Arrow-function instance properties, not prototype methods — these are
  // handed out as bare callback references (e.g. `scheduler.onAudioStart`
  // passed straight to speakToRoom as `onFirstChunk`) and invoked later as
  // plain function calls, so `this` must be lexically bound here rather
  // than relying on the caller invoking them as `scheduler.onAudioStart()`.

  /**
   * Call once this sentence's audio actually starts publishing, with the
   * real (first sentence) or virtual (later sentences — see class doc)
   * wall-clock moment its audio truly begins.
   */
  onAudioStart = (anchorMs: number): void => {
    if (this.audioStartedAt !== null) return;
    this.audioStartedAt = anchorMs;
    for (const word of this.pendingWords) this.scheduleWord(word);
    this.pendingWords = [];
  };

  /** Call with newly-reported words, in order — may arrive before or after onAudioStart. */
  onWordTimestamps = (words: TtsWordTimestamp[]): void => {
    if (this.audioStartedAt === null) {
      this.pendingWords.push(...words);
    } else {
      for (const word of words) this.scheduleWord(word);
    }
  };

  /**
   * Call once this sentence's speak/publish call settles. If the provider
   * never reported any word timing for it at all, schedule the whole
   * sentence to reveal at the anchor time — same virtual-clock pacing a
   * real word would get, just one unit instead of many.
   */
  onSentenceSettled = (): void => {
    if (this.anyWordScheduled || this.audioStartedAt === null) return;
    const delay = Math.max(0, this.audioStartedAt - this.now());
    this.registerTimer(setTimeout(() => this.revealWord(this.fallbackText), delay));
  };

  private scheduleWord(word: TtsWordTimestamp): void {
    this.anyWordScheduled = true;
    const dueAt = (this.audioStartedAt as number) + word.startMs;
    const timer = setTimeout(() => this.revealWord(word.word), Math.max(0, dueAt - this.now()));
    this.registerTimer(timer);
  }
}
