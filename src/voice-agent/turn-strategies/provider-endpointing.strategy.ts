import { SttEvent } from '../../common/types/stt.types';
import { TurnStopContext, TurnStopStrategy } from './types';
import { looksIncomplete } from './incomplete-utterance';

/**
 * Once the STT provider's own endpointing (Deepgram: `speech_final`)
 * confirms the utterance ended, collapse whatever fallback wait is pending
 * down to a short confirm buffer (`timing.confirmMs`, 250 ms by default)
 * instead of waiting out the rest of it — the provider already did the hard
 * work of deciding "done." This is also the earliest point with enough
 * confidence to start LLM work speculatively (see `triggerInference`), unless
 * the agent is set to wait (responsiveness.ts).
 *
 * When the transcript ends mid-sentence ("…and", "…soch raha tha ki"), keep
 * listening for `timing.incompleteHoldMs` instead: provider endpointing is
 * acoustic — it heard a pause, not an ending.
 */
export class ProviderEndpointingStrategy implements TurnStopStrategy {
  onEvent(event: SttEvent, ctx: TurnStopContext): void {
    if (event.type !== 'speech_end' || !ctx.scheduler.isPending()) return;

    if (looksIncomplete(ctx.pendingTranscript())) {
      // Don't collapse the wait, and don't start the LLM on half a sentence.
      ctx.scheduler.schedule(Math.max(ctx.silenceMs, ctx.timing.incompleteHoldMs));
      return;
    }
    ctx.scheduler.schedule(ctx.timing.confirmMs);
    if (ctx.timing.speculative) ctx.triggerInference();
  }
}
