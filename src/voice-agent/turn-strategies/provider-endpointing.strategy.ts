import { SttEvent } from '../../common/types/stt.types';
import { TurnStopContext, TurnStopStrategy } from './types';

/**
 * Once the STT provider's own endpointing (Deepgram: `speech_final` /
 * `endpointing: 200ms`) confirms the utterance ended, collapse whatever
 * fallback wait is pending down to a short confirm buffer instead of
 * waiting out the rest of it — the provider already did the hard work of
 * deciding "done." This is also the earliest point with enough confidence
 * to justify starting LLM work speculatively (see `triggerInference`).
 */
const FAST_CONFIRM_MS = 250;

export class ProviderEndpointingStrategy implements TurnStopStrategy {
  onEvent(event: SttEvent, ctx: TurnStopContext): void {
    if (event.type === 'speech_end' && ctx.scheduler.isPending()) {
      ctx.scheduler.schedule(FAST_CONFIRM_MS);
      ctx.triggerInference();
    }
  }
}
