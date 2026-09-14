import { Injectable } from '@nestjs/common';

/**
 * Adaptive RMS noise gate applied to inbound PCM16 before it reaches STT.
 *
 * Not a spectral ML suppressor (RNNoise) — that needs 48kHz/480-sample
 * float32 framing, which would mean resampling every chunk twice (16k<->48k)
 * for a call flow that's currently 16kHz end to end. An amplitude gate with
 * an adaptive noise floor and open/close hysteresis is the standard cheaper
 * alternative and directly targets the reported symptom (STT transcribing
 * quiet background noise as words): audio quieter than the recent ambient
 * floor gets zeroed before it ever reaches the STT provider's own VAD.
 *
 * ponytail: linear-RMS energy gate, not a trained model — upgrade to
 * RNNoise/Silero if the gate's false-negative rate (real speech gated out)
 * proves too high in practice.
 */

interface GateState {
  /** Exponentially-tracked ambient noise RMS, updated only while gated closed. */
  noiseFloor: number;
  open: boolean;
  /** Timestamp until which the gate stays open despite low energy (hangover). */
  openUntilMs: number;
}

const FLOOR_EMA_ALPHA = 0.05;
const OPEN_RATIO = 3.0;
const CLOSE_RATIO = 1.8;
const HANGOVER_MS = 200;
const MIN_FLOOR = 8; // int16 RMS floor so silence doesn't drive the threshold to ~0

@Injectable()
export class AudioGateService {
  private readonly states = new Map<string, GateState>();

  process(callId: string, pcm: Buffer, nowMs = Date.now()): Buffer {
    const state =
      this.states.get(callId) ?? this.states.set(callId, this.freshState()).get(callId)!;

    const rms = this.computeRms(pcm);
    const openThreshold = Math.max(state.noiseFloor * OPEN_RATIO, MIN_FLOOR * OPEN_RATIO);
    const closeThreshold = Math.max(state.noiseFloor * CLOSE_RATIO, MIN_FLOOR * CLOSE_RATIO);

    if (rms >= openThreshold) {
      state.open = true;
      state.openUntilMs = nowMs + HANGOVER_MS;
    } else if (rms < closeThreshold && nowMs >= state.openUntilMs) {
      state.open = false;
    }
    // between close/open thresholds with hangover still active: stay open.

    if (!state.open) {
      // Only let closed (noise) frames drag the floor — speech must never
      // teach the gate that loud is normal.
      state.noiseFloor = state.noiseFloor + FLOOR_EMA_ALPHA * (rms - state.noiseFloor);
      return Buffer.alloc(pcm.length);
    }

    return pcm;
  }

  clearCall(callId: string): void {
    this.states.delete(callId);
  }

  private freshState(): GateState {
    return { noiseFloor: MIN_FLOOR, open: false, openUntilMs: 0 };
  }

  private computeRms(pcm: Buffer): number {
    const samples = pcm.length / 2;
    if (samples === 0) return 0;
    let sumSquares = 0;
    for (let i = 0; i < samples; i++) {
      const sample = pcm.readInt16LE(i * 2);
      sumSquares += sample * sample;
    }
    return Math.sqrt(sumSquares / samples);
  }
}
