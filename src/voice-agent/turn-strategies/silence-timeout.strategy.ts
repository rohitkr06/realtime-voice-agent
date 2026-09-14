import { SttEvent } from '../../common/types/stt.types';
import { TurnStopContext, TurnStopStrategy } from './types';

/** Default fallback: wait out the full configured silence window after a final transcript. */
export class SilenceTimeoutStrategy implements TurnStopStrategy {
  onEvent(event: SttEvent, ctx: TurnStopContext): void {
    if (event.type === 'final') {
      ctx.scheduler.schedule(ctx.silenceMs);
    }
  }
}
