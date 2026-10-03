import { SttEvent } from '../../common/types/stt.types';
import type { TurnTiming } from '../responsiveness';

/**
 * Lets a turn-stop strategy request or cancel when a call's turn should be
 * considered complete. Only one schedule is ever active per call — a
 * strategy that calls `schedule` replaces whatever's currently pending
 * (from this strategy or another), exactly like the single fallback timer
 * this replaced.
 */
export interface TurnStopScheduler {
  schedule(ms: number): void;
  cancel(): void;
  isPending(): boolean;
}

export interface TurnStopContext {
  /** The configured fallback silence window for this call. */
  silenceMs: number;
  /** The agent's responsiveness waits (responsiveness.ts). */
  timing: TurnTiming;
  /** What the caller has said in this turn so far (committed + in-flight). */
  pendingTranscript(): string;
  scheduler: TurnStopScheduler;
  /**
   * Called by a strategy the moment it has high enough confidence the turn
   * is ending to justify starting LLM work speculatively — before the
   * confirm buffer it just scheduled actually elapses. Distinct from
   * `scheduler.schedule` completing: this fires once per turn, immediately,
   * as a "start work now" signal rather than a "the turn is over" one.
   */
  triggerInference(): void;
}

/** Decides *when* a user's turn should be considered complete, given STT events. */
export interface TurnStopStrategy {
  onEvent(event: SttEvent, ctx: TurnStopContext): void;
}
