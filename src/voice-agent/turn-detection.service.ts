import { Injectable, Logger } from '@nestjs/common';
import { TurnDecision } from '../common/types/turn.types';
import { SttEvent } from '../common/types/stt.types';
import { TurnStopScheduler, TurnStopStrategy } from './turn-strategies/types';
import { SilenceTimeoutStrategy } from './turn-strategies/silence-timeout.strategy';
import { ProviderEndpointingStrategy } from './turn-strategies/provider-endpointing.strategy';
import { DEFAULT_TURN_TIMING, type TurnTiming } from './responsiveness';

/**
 * Turn detector based on STT speech_start/speech_end/final events. *When* a
 * turn is considered complete is decided by a pluggable chain of
 * `TurnStopStrategy` objects (default: silence-timeout fallback + the
 * provider-endpointing fast-confirm) — this service owns transcript
 * aggregation and the single per-call completion schedule the strategies
 * share, and dispatches every event to each strategy in turn.
 */
@Injectable()
export class TurnDetectionService {
  private readonly logger = new Logger(TurnDetectionService.name);

  private readonly silenceTimers = new Map<string, NodeJS.Timeout>();
  /** Finalized segments already committed for the turn in progress, joined with spaces. */
  private readonly committedTranscripts = new Map<string, string>();
  /** The provider's current in-flight hypothesis — replaced by each new interim,
   *  cleared (superseded) the moment it's finalized. Kept separate from
   *  `committedTranscripts` so a second `final` within the same turn (a
   *  second finalized segment, or a stray noise-triggered one) appends
   *  instead of silently discarding whatever was already said. */
  private readonly interimTranscripts = new Map<string, string>();

  private readonly stopStrategies: TurnStopStrategy[] = [
    new SilenceTimeoutStrategy(),
    new ProviderEndpointingStrategy(),
  ];

  detectFromSttEvent(
    callId: string,
    event: SttEvent,
    silenceMs: number,
    onTurnComplete: (decision: TurnDecision) => void,
    onInferenceTriggered?: (callId: string) => void,
    /** The agent's responsiveness waits; unset = the default (normal). */
    timing: TurnTiming = DEFAULT_TURN_TIMING,
  ): TurnDecision | null {
    switch (event.type) {
      case 'speech_start':
        this.clearSilenceTimer(callId);
        return {
          type: 'user_speech_start',
          timestamp: event.timestamp,
          reason: 'stt_speech_start',
        };

      case 'interim':
        if (event.transcript) {
          this.interimTranscripts.set(callId, event.transcript);
        }
        return null;

      case 'final':
        if (event.transcript) {
          this.appendCommitted(callId, event.transcript);
        }
        this.dispatchToStrategies(callId, event, silenceMs, timing, onTurnComplete, onInferenceTriggered);
        return {
          type: 'user_speech_end',
          timestamp: event.timestamp,
          transcript: event.transcript,
          reason: 'stt_final',
          confidence: event.confidence,
        };

      case 'speech_end':
        this.dispatchToStrategies(callId, event, silenceMs, timing, onTurnComplete, onInferenceTriggered);
        return {
          type: 'user_speech_end',
          timestamp: event.timestamp,
          reason: 'stt_speech_end',
        };

      default:
        return null;
    }
  }

  getPendingTranscript(callId: string): string {
    return this.pendingText(callId);
  }

  clearCall(callId: string): void {
    this.clearSilenceTimer(callId);
    this.committedTranscripts.delete(callId);
    this.interimTranscripts.delete(callId);
  }

  private dispatchToStrategies(
    callId: string,
    event: SttEvent,
    silenceMs: number,
    timing: TurnTiming,
    onTurnComplete: (decision: TurnDecision) => void,
    onInferenceTriggered?: (callId: string) => void,
  ): void {
    const scheduler: TurnStopScheduler = {
      schedule: (ms) => this.scheduleTurnComplete(callId, ms, onTurnComplete),
      cancel: () => this.clearSilenceTimer(callId),
      isPending: () => this.silenceTimers.has(callId),
    };
    for (const strategy of this.stopStrategies) {
      strategy.onEvent(event, {
        silenceMs,
        timing,
        pendingTranscript: () => this.pendingText(callId),
        scheduler,
        triggerInference: () => onInferenceTriggered?.(callId),
      });
    }
  }

  /** Committed segments so far, plus whatever's still in-flight — this is
   *  what a caller reading "the transcript right now" should see. */
  private pendingText(callId: string): string {
    const committed = this.committedTranscripts.get(callId) ?? '';
    const interim = this.interimTranscripts.get(callId) ?? '';
    if (committed && interim) return `${committed} ${interim}`;
    return committed || interim;
  }

  /** Finalize one segment: append it to what's already committed for this
   *  turn (rather than replacing it) and drop the interim it superseded. */
  private appendCommitted(callId: string, segment: string): void {
    const prev = this.committedTranscripts.get(callId);
    this.committedTranscripts.set(callId, prev ? `${prev} ${segment}` : segment);
    this.interimTranscripts.delete(callId);
  }

  private scheduleTurnComplete(
    callId: string,
    silenceMs: number,
    onTurnComplete: (decision: TurnDecision) => void,
  ): void {
    this.clearSilenceTimer(callId);
    const timer = setTimeout(() => {
      // Only the committed segments count as the turn — a trailing interim
      // that never finalized is provisional by definition and shouldn't be
      // spoken to the LLM as something the caller actually said.
      const transcript = this.committedTranscripts.get(callId) ?? '';
      if (transcript.trim()) {
        const decision: TurnDecision = {
          type: 'user_turn_complete',
          timestamp: Date.now(),
          transcript,
          reason: `silence_${silenceMs}ms`,
        };
        this.logger.debug(`[${callId}] Turn complete: "${transcript}"`);
        onTurnComplete(decision);
        this.committedTranscripts.delete(callId);
        this.interimTranscripts.delete(callId);
      }
    }, silenceMs);
    this.silenceTimers.set(callId, timer);
  }

  private clearSilenceTimer(callId: string): void {
    const timer = this.silenceTimers.get(callId);
    if (timer) {
      clearTimeout(timer);
      this.silenceTimers.delete(callId);
    }
  }
}
