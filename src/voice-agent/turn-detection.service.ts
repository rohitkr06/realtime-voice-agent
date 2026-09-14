import { Injectable, Logger } from '@nestjs/common';
import { TurnDecision } from '../common/types/turn.types';
import { SttEvent } from '../common/types/stt.types';

/**
 * Once the STT provider's own endpointing (Deepgram: `speech_final` /
 * `endpointing: 200ms`) has already confirmed the utterance ended, waiting
 * out the *full* fallback silence window on top of that is exactly the
 * stacked-timer delay that made turns feel slow — the provider already did
 * the hard work of deciding "done," we just need a short buffer for a
 * trailing word or an immediate continuation, not another full wait.
 */
const FAST_CONFIRM_MS = 250;

/**
 * Turn detector based on STT speech_start/speech_end/final events. A
 * provider's own low-latency endpointing signal (`speech_end`, fired from
 * Deepgram's `speech_final`) is the primary trigger — it collapses an
 * already-scheduled wait down to FAST_CONFIRM_MS. The flat `silenceMs`
 * timer is the fallback for turns where the provider never confirms
 * endpointing (background noise, uncertain audio), so behavior there is
 * unchanged.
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

  detectFromSttEvent(
    callId: string,
    event: SttEvent,
    silenceMs: number,
    onTurnComplete: (decision: TurnDecision) => void,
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
        this.scheduleTurnComplete(callId, silenceMs, onTurnComplete);
        return {
          type: 'user_speech_end',
          timestamp: event.timestamp,
          transcript: event.transcript,
          reason: 'stt_final',
          confidence: event.confidence,
        };

      case 'speech_end':
        // The provider just confirmed endpointing on its own — if we're
        // already sitting out the fallback timer for this call's final
        // transcript, collapse it to a short confirm buffer instead of
        // waiting out the rest of `silenceMs`.
        if (this.silenceTimers.has(callId)) {
          this.scheduleTurnComplete(callId, FAST_CONFIRM_MS, onTurnComplete);
        }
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
