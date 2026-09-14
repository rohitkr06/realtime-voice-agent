import { TurnDetectionService } from './turn-detection.service';
import { SttEvent } from '../common/types/stt.types';

describe('TurnDetectionService', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const finalEvent = (transcript: string): SttEvent => ({
    type: 'final',
    transcript,
    timestamp: Date.now(),
    isFinal: true,
  });

  const speechEndEvent: SttEvent = {
    type: 'speech_end',
    timestamp: Date.now(),
    isFinal: false,
  };

  it('waits out the full fallback silence window when the provider never confirms endpointing', () => {
    const service = new TurnDetectionService();
    const onTurnComplete = jest.fn();

    service.detectFromSttEvent('call-1', finalEvent('hello there'), 1200, onTurnComplete);

    jest.advanceTimersByTime(1199);
    expect(onTurnComplete).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(onTurnComplete).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'user_turn_complete', transcript: 'hello there' }),
    );
  });

  it('collapses the pending wait to the short confirm buffer once the provider confirms speech_end', () => {
    const service = new TurnDetectionService();
    const onTurnComplete = jest.fn();

    service.detectFromSttEvent('call-2', finalEvent('what is the weather'), 1200, onTurnComplete);
    service.detectFromSttEvent('call-2', speechEndEvent, 1200, onTurnComplete);

    // Well short of the 1200ms fallback, but past the 250ms confirm buffer.
    jest.advanceTimersByTime(260);
    expect(onTurnComplete).toHaveBeenCalledTimes(1);
    expect(onTurnComplete).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'user_turn_complete', transcript: 'what is the weather' }),
    );
  });

  it('ignores a speech_end with no pending transcript instead of firing an empty turn', () => {
    const service = new TurnDetectionService();
    const onTurnComplete = jest.fn();

    service.detectFromSttEvent('call-3', speechEndEvent, 1200, onTurnComplete);
    jest.advanceTimersByTime(5000);

    expect(onTurnComplete).not.toHaveBeenCalled();
  });

  it('appends a second final within the same turn instead of discarding the first', () => {
    // Regression for a real transcript: "Can you tell me more about this
    // company?" followed, before the turn actually committed, by a
    // noise-triggered "Okay." final from a chattier STT provider. The old
    // implementation replaced the pending transcript on every 'final',
    // silently dropping the real question and sending only "Okay." to the
    // LLM — which is exactly why the agent answered a question that was
    // never actually asked that turn.
    const service = new TurnDetectionService();
    const onTurnComplete = jest.fn();

    service.detectFromSttEvent(
      'call-4',
      finalEvent('Can you tell me more about this company?'),
      1200,
      onTurnComplete,
    );
    // A second final lands before the first one's timer fires.
    jest.advanceTimersByTime(500);
    service.detectFromSttEvent('call-4', finalEvent('Okay.'), 1200, onTurnComplete);

    jest.advanceTimersByTime(1200);
    expect(onTurnComplete).toHaveBeenCalledTimes(1);
    expect(onTurnComplete).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'user_turn_complete',
        transcript: 'Can you tell me more about this company? Okay.',
      }),
    );
  });

  it('fires onInferenceTriggered when speech_end collapses a pending fallback timer', () => {
    const service = new TurnDetectionService();
    const onTurnComplete = jest.fn();
    const onInferenceTriggered = jest.fn();

    service.detectFromSttEvent(
      'call-6',
      finalEvent('book a table for two'),
      1200,
      onTurnComplete,
      onInferenceTriggered,
    );
    expect(onInferenceTriggered).not.toHaveBeenCalled();

    service.detectFromSttEvent('call-6', speechEndEvent, 1200, onTurnComplete, onInferenceTriggered);
    expect(onInferenceTriggered).toHaveBeenCalledWith('call-6');
    expect(onInferenceTriggered).toHaveBeenCalledTimes(1);
  });

  it('does not fire onInferenceTriggered for a speech_end with nothing pending', () => {
    const service = new TurnDetectionService();
    const onTurnComplete = jest.fn();
    const onInferenceTriggered = jest.fn();

    service.detectFromSttEvent('call-7', speechEndEvent, 1200, onTurnComplete, onInferenceTriggered);
    expect(onInferenceTriggered).not.toHaveBeenCalled();
  });

  it('does not let a stale interim hypothesis overwrite an already-committed final', () => {
    const service = new TurnDetectionService();
    const onTurnComplete = jest.fn();

    service.detectFromSttEvent('call-5', finalEvent('first segment'), 1200, onTurnComplete);
    service.detectFromSttEvent(
      'call-5',
      { type: 'interim', transcript: 'still talking', timestamp: Date.now(), isFinal: false },
      1200,
      onTurnComplete,
    );

    jest.advanceTimersByTime(1200);
    // The interim never finalized, so it's provisional and shouldn't be
    // spoken to the LLM as something the caller actually said — but it
    // must not have clobbered the already-committed segment either.
    expect(onTurnComplete).toHaveBeenCalledWith(
      expect.objectContaining({ transcript: 'first segment' }),
    );
  });
});
