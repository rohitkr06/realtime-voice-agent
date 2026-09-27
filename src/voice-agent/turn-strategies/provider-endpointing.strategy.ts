import { SttEvent } from '../../common/types/stt.types';
import { TurnStopContext, TurnStopStrategy } from './types';
import { looksIncomplete } from './incomplete-utterance';

/**
 * Once the STT provider's own endpointing (Deepgram: `speech_final` /
 * `endpointing: 200ms`) confirms the utterance ended, collapse whatever
 * fallback wait is pending down to a short confirm buffer instead of
 * waiting out the rest of it — the provider already did the hard work of
 * deciding "done." This is also the earliest point with enough confidence
 * to justify starting LLM work speculatively (see `triggerInference`).
 */
const FAST_CONFIRM_MS = 250;

/**
 * How long to keep listening when the transcript ends mid-sentence ("…and",
 * "…soch raha tha ki"). Provider endpointing is acoustic: it heard a pause,
 * not an ending. Long enough to span a thinking pause, short enough that a
 * caller who really did stop on "so" isn't left waiting.
 */
const INCOMPLETE_HOLD_MS = 1500;

export class ProviderEndpointingStrategy implements TurnStopStrategy {
  onEvent(event: SttEvent, ctx: TurnStopContext): void {
    if (event.type !== 'speech_end' || !ctx.scheduler.isPending()) return;

    if (looksIncomplete(ctx.pendingTranscript())) {
      // Don't collapse the wait, and don't start the LLM on half a sentence.
      ctx.scheduler.schedule(Math.max(ctx.silenceMs, INCOMPLETE_HOLD_MS));
      return;
    }
    ctx.scheduler.schedule(FAST_CONFIRM_MS);
    ctx.triggerInference();
  }
}
