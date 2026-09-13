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
});
