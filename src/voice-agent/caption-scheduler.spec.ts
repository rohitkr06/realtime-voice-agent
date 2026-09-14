import { SentenceCaptionScheduler } from './caption-scheduler';

describe('SentenceCaptionScheduler', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  function setup(fallbackText = 'fallback') {
    const revealed: string[] = [];
    const timers: ReturnType<typeof setTimeout>[] = [];
    const scheduler = new SentenceCaptionScheduler(
      fallbackText,
      (word) => revealed.push(word),
      (t) => timers.push(t),
    );
    return { scheduler, revealed, timers };
  }

  it('works when its methods are detached from the instance and invoked as bare callbacks', () => {
    // Regression test: production passes `scheduler.onAudioStart` etc. as
    // bare function references (e.g. `speakToRoom`'s onFirstChunk param),
    // invoked later as `onFirstChunk?.()` — a plain call with no receiver.
    // A prototype method loses `this` in that shape; this only passes if
    // the public methods are bound (arrow-function instance properties).
    const { scheduler, revealed } = setup('fallback');
    const detachedOnAudioStart = scheduler.onAudioStart;
    const detachedOnWordTimestamps = scheduler.onWordTimestamps;
    const detachedOnSentenceSettled = scheduler.onSentenceSettled;

    expect(() => detachedOnAudioStart()).not.toThrow();
    expect(() => detachedOnWordTimestamps([{ word: 'Hi', startMs: 0, endMs: 100 }])).not.toThrow();
    jest.advanceTimersByTime(0);
    expect(revealed).toEqual(['Hi']);
    expect(() => detachedOnSentenceSettled()).not.toThrow();
  });

  it('reveals each word at its own due time relative to audio start', () => {
    const { scheduler, revealed } = setup();
    scheduler.onAudioStart();
    scheduler.onWordTimestamps([
      { word: 'Hello', startMs: 0, endMs: 400 },
      { word: 'world', startMs: 500, endMs: 900 },
    ]);

    expect(revealed).toEqual([]);
    jest.advanceTimersByTime(0);
    expect(revealed).toEqual(['Hello']);
    jest.advanceTimersByTime(499);
    expect(revealed).toEqual(['Hello']);
    jest.advanceTimersByTime(1);
    expect(revealed).toEqual(['Hello', 'world']);
  });

  it('buffers words that arrive before audio start and schedules them once it fires', () => {
    const { scheduler, revealed } = setup();
    scheduler.onWordTimestamps([{ word: 'Hi', startMs: 200, endMs: 400 }]);
    jest.advanceTimersByTime(10_000);
    expect(revealed).toEqual([]); // nothing scheduled yet — no anchor

    scheduler.onAudioStart();
    jest.advanceTimersByTime(199);
    expect(revealed).toEqual([]);
    jest.advanceTimersByTime(1);
    expect(revealed).toEqual(['Hi']);
  });

  it('falls back to revealing the whole sentence when no words were ever scheduled', () => {
    const { scheduler, revealed } = setup('the whole sentence');
    scheduler.onAudioStart();
    scheduler.onSentenceSettled();
    expect(revealed).toEqual(['the whole sentence']);
  });

  it('does not fall back if audio never started (turn superseded before playback)', () => {
    const { scheduler, revealed } = setup('never spoken');
    scheduler.onSentenceSettled();
    expect(revealed).toEqual([]);
  });

  it('does not fall back once real words were scheduled, even before they fire', () => {
    const { scheduler, revealed } = setup('fallback text');
    scheduler.onAudioStart();
    scheduler.onWordTimestamps([{ word: 'Real', startMs: 5000, endMs: 5400 }]);
    scheduler.onSentenceSettled();
    expect(revealed).toEqual([]); // 'Real' hasn't fired yet, but fallback must not fire either
    jest.advanceTimersByTime(5000);
    expect(revealed).toEqual(['Real']);
  });

  it('a word whose timer is cancelled externally (barge-in) never reveals', () => {
    const { scheduler, revealed, timers } = setup();
    scheduler.onAudioStart();
    scheduler.onWordTimestamps([
      { word: 'One', startMs: 100, endMs: 200 },
      { word: 'Two', startMs: 5000, endMs: 5200 },
    ]);
    jest.advanceTimersByTime(150);
    expect(revealed).toEqual(['One']);

    // Simulate the turn-level abort handler cancelling everything pending.
    for (const t of timers) clearTimeout(t);
    jest.advanceTimersByTime(10_000);
    expect(revealed).toEqual(['One']); // 'Two' never revealed
  });

  it('only registers each word exactly once even across two onWordTimestamps calls', () => {
    const { scheduler, revealed } = setup();
    scheduler.onAudioStart();
    scheduler.onWordTimestamps([{ word: 'A', startMs: 0, endMs: 100 }]);
    scheduler.onWordTimestamps([{ word: 'B', startMs: 0, endMs: 100 }]);
    jest.advanceTimersByTime(0);
    expect(revealed).toEqual(['A', 'B']);
  });
});
