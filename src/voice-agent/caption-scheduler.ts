import { TtsWordTimestamp } from '../common/types/tts.types';

/**
 * Schedules one sentence's caption words to reveal at the exact moment
 * each word's audio is actually due to play, per real per-word offsets
 * from the TTS provider (Cartesia's `add_timestamps`) — not a fixed-cadence
 * animation, and not the whole sentence at once. Word offsets are relative
 * to THIS sentence's own audio start, so each sentence needs its own
 * instance, anchored via `onAudioStart()`.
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

  /** Call once this sentence's audio actually starts publishing. */
  onAudioStart = (): void => {
    if (this.audioStartedAt !== null) return;
    this.audioStartedAt = this.now();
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
   * never reported any word timing for it at all, reveal the whole
   * sentence rather than silently showing nothing.
   */
  onSentenceSettled = (): void => {
    if (!this.anyWordScheduled && this.audioStartedAt !== null) {
      this.revealWord(this.fallbackText);
    }
  };

  private scheduleWord(word: TtsWordTimestamp): void {
    this.anyWordScheduled = true;
    const dueAt = (this.audioStartedAt as number) + word.startMs;
    const timer = setTimeout(() => this.revealWord(word.word), Math.max(0, dueAt - this.now()));
    this.registerTimer(timer);
  }
}
