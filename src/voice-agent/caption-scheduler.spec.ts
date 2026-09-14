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

    expect(() => detachedOnAudioStart(Date.now())).not.toThrow();
    expect(() => detachedOnWordTimestamps([{ word: 'Hi', startMs: 0, endMs: 100 }])).not.toThrow();
    jest.advanceTimersByTime(0);
    expect(revealed).toEqual(['Hi']);
    expect(() => detachedOnSentenceSettled()).not.toThrow();
  });

  it('reveals each word at its own due time relative to audio start', () => {
    const { scheduler, revealed } = setup();
    scheduler.onAudioStart(Date.now());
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

    scheduler.onAudioStart(Date.now());
    jest.advanceTimersByTime(199);
    expect(revealed).toEqual([]);
    jest.advanceTimersByTime(1);
    expect(revealed).toEqual(['Hi']);
  });

  it('falls back to revealing the whole sentence at the anchor time when no words were ever scheduled', () => {
    const { scheduler, revealed } = setup('the whole sentence');
    const anchor = Date.now() + 2000;
    scheduler.onAudioStart(anchor);
    scheduler.onSentenceSettled();
    expect(revealed).toEqual([]); // scheduled for the future anchor, not immediate
    jest.advanceTimersByTime(1999);
    expect(revealed).toEqual([]);
    jest.advanceTimersByTime(1);
    expect(revealed).toEqual(['the whole sentence']);
  });

  it('does not fall back if audio never started (turn superseded before playback)', () => {
    const { scheduler, revealed } = setup('never spoken');
    scheduler.onSentenceSettled();
    expect(revealed).toEqual([]);
  });

  it('does not fall back once real words were scheduled, even before they fire', () => {
    const { scheduler, revealed } = setup('fallback text');
    scheduler.onAudioStart(Date.now());
    scheduler.onWordTimestamps([{ word: 'Real', startMs: 5000, endMs: 5400 }]);
    scheduler.onSentenceSettled();
    expect(revealed).toEqual([]); // 'Real' hasn't fired yet, but fallback must not fire either
    jest.advanceTimersByTime(5000);
    expect(revealed).toEqual(['Real']);
  });

  it('a word whose timer is cancelled externally (barge-in) never reveals', () => {
    const { scheduler, revealed, timers } = setup();
    scheduler.onAudioStart(Date.now());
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
    scheduler.onAudioStart(Date.now());
    scheduler.onWordTimestamps([{ word: 'A', startMs: 0, endMs: 100 }]);
    scheduler.onWordTimestamps([{ word: 'B', startMs: 0, endMs: 100 }]);
    jest.advanceTimersByTime(0);
    expect(revealed).toEqual(['A', 'B']);
  });

  it('a second sentence anchored to a future virtual clock time does not interleave with the first', () => {
    // Regression for production: sentence 2's publish call resolves almost
    // instantly (the room's playback queue buffers far ahead of real audio
    // duration), so if sentence 2 were anchored to "now" instead of the
    // virtual clock (first sentence's real start + its own duration), its
    // words would fire while sentence 1's were still mid-flight.
    const { scheduler: s1, revealed } = setup();
    const s2 = new SentenceCaptionScheduler(
      'fallback',
      (word) => revealed.push(word),
      () => {},
    );

    const t0 = Date.now();
    s1.onAudioStart(t0);
    s1.onWordTimestamps([
      { word: 'Sentence1-A', startMs: 0, endMs: 1000 },
      { word: 'Sentence1-B', startMs: 3000, endMs: 4000 }, // sentence 1 is 4s long
    ]);

    // Sentence 2's publish call resolves almost immediately in real time —
    // but it's anchored to the virtual clock (t0 + 4000), not Date.now().
    const sentence1DurationMs = 4000;
    s2.onAudioStart(t0 + sentence1DurationMs);
    s2.onWordTimestamps([{ word: 'Sentence2-A', startMs: 0, endMs: 500 }]);

    jest.advanceTimersByTime(0);
    expect(revealed).toEqual(['Sentence1-A']);
    jest.advanceTimersByTime(2999);
    expect(revealed).toEqual(['Sentence1-A']); // sentence 2 must not have fired yet
    jest.advanceTimersByTime(1);
    expect(revealed).toEqual(['Sentence1-A', 'Sentence1-B']);
    jest.advanceTimersByTime(1000);
    expect(revealed).toEqual(['Sentence1-A', 'Sentence1-B', 'Sentence2-A']);
  });
});
