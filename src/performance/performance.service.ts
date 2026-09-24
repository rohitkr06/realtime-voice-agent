import { Injectable, Logger } from '@nestjs/common';
import {
  LatencyMetrics,
  PerformanceMilestone,
  PerformanceRecord,
} from '../common/types/performance.types';

@Injectable()
export class PerformanceService {
  private readonly logger = new Logger(PerformanceService.name);
  private readonly records = new Map<string, PerformanceRecord>();

  getOrCreate(callId: string): PerformanceRecord {
    let record = this.records.get(callId);
    if (!record) {
      record = {
        callId,
        milestones: {},
        latencyMetrics: {},
        turnLatencies: [],
      };
      this.records.set(callId, record);
    }
    return record;
  }

  /**
   * @param opts.firstWins keep an already-recorded timestamp for this turn
   *   instead of overwriting. Used for `agent_playback_start`, where the
   *   metric of interest is when the user heard the *first* audio — a tool
   *   filler counts, and the final answer must not overwrite it.
   * @param opts.at when the milestone really happened, if earlier than now —
   *   `user_speech_end` passes the provider-derived end of speech, since the
   *   event reporting it arrives only after the endpointing wait.
   */
  recordMilestone(
    callId: string,
    milestone: PerformanceMilestone,
    opts?: { firstWins?: boolean; at?: number },
  ): LatencyMetrics {
    const record = this.getOrCreate(callId);
    if (opts?.firstWins && record.milestones[milestone] !== undefined) {
      return { ...record.latencyMetrics };
    }
    const now = opts?.at ?? Date.now();
    record.milestones[milestone] = now;

    switch (milestone) {
      case 'user_speech_start':
        record.latencyMetrics.userSpeechStart = now;
        // A new user utterance opens a new response turn. Any playback/token
        // timing already recorded belongs to the greeting or the previous
        // turn, and keeping it would make this turn's derived latencies
        // negative or stale.
        delete record.milestones.agent_playback_start;
        delete record.milestones.llm_first_token;
        delete record.milestones.tts_first_chunk;
        record.latencyMetrics.agentPlaybackStart = undefined;
        record.latencyMetrics.llmFirstToken = undefined;
        record.latencyMetrics.ttsFirstChunk = undefined;
        break;
      case 'user_speech_end':
        record.latencyMetrics.userSpeechEnd = now;
        break;
      case 'stt_final_transcript':
        record.latencyMetrics.sttFinalTranscript = now;
        break;
      case 'llm_start':
        record.latencyMetrics.llmStart = now;
        break;
      case 'llm_end':
        record.latencyMetrics.llmEnd = now;
        break;
      case 'llm_first_token':
        record.latencyMetrics.llmFirstToken = now;
        break;
      case 'tts_start':
        record.latencyMetrics.ttsStart = now;
        break;
      case 'tts_end':
        record.latencyMetrics.ttsEnd = now;
        break;
      case 'tts_first_chunk':
        record.latencyMetrics.ttsFirstChunk = now;
        break;
      case 'agent_playback_start':
        record.latencyMetrics.agentPlaybackStart = now;
        break;
    }

    record.latencyMetrics = this.calculateLatency(record);
    this.logger.debug(
      `Milestone [${callId}] ${milestone} @ ${now} — total latency: ${record.latencyMetrics.totalResponseLatencyMs ?? 'n/a'}ms`,
    );
    return { ...record.latencyMetrics };
  }

  /**
   * Called after each agent response turn ends, completed or interrupted.
   * A completed turn's totalResponseLatencyMs feeds p50/p95 at call end; an
   * interrupted turn's is tracked separately (interruptedTurnLatencies) so
   * it never silently blends into that pool — a truncated turn isn't the
   * same measurement as a full response. Returns the per-turn latency data
   * for emitting as a latency_snapshot event either way.
   */
  commitTurnLatency(
    callId: string,
    interrupted = false,
  ): {
    sttLatencyMs?: number;
    llmLatencyMs?: number;
    llmTimeToFirstTokenMs?: number;
    ttsLatencyMs?: number;
    ttsTimeToFirstChunkMs?: number;
    totalResponseLatencyMs?: number;
  } {
    const record = this.records.get(callId);
    if (!record) return {};

    const metrics = this.calculateLatency(record);
    if (metrics.totalResponseLatencyMs !== undefined) {
      if (interrupted) {
        record.interruptedTurnLatencies = record.interruptedTurnLatencies ?? [];
        record.interruptedTurnLatencies.push(metrics.totalResponseLatencyMs);
      } else {
        record.turnLatencies = record.turnLatencies ?? [];
        record.turnLatencies.push(metrics.totalResponseLatencyMs);
      }
    }

    // Reset per-turn milestones so next turn starts clean.
    record.milestones = {};
    record.latencyMetrics = {
      // Preserve accumulated p50/p95/interrupted-count fields across turns.
      p50ResponseLatencyMs: record.latencyMetrics.p50ResponseLatencyMs,
      p95ResponseLatencyMs: record.latencyMetrics.p95ResponseLatencyMs,
      turnsWithLatency: record.latencyMetrics.turnsWithLatency,
      interruptedTurns: record.interruptedTurnLatencies?.length,
    };

    return {
      sttLatencyMs: metrics.sttLatencyMs,
      llmLatencyMs: metrics.llmLatencyMs,
      llmTimeToFirstTokenMs: metrics.llmTimeToFirstTokenMs,
      ttsLatencyMs: metrics.ttsLatencyMs,
      ttsTimeToFirstChunkMs: metrics.ttsTimeToFirstChunkMs,
      totalResponseLatencyMs: metrics.totalResponseLatencyMs,
    };
  }

  /**
   * Computes p50/p95 from all committed turn latencies.
   * Returns the full LatencyMetrics including aggregates, ready to persist on the call.
   */
  getFinalMetrics(callId: string): LatencyMetrics {
    const record = this.records.get(callId);
    if (!record) return {};

    const current = this.calculateLatency(record);
    const turns = record.turnLatencies ?? [];
    const interruptedTurns = record.interruptedTurnLatencies?.length;

    if (turns.length === 0) {
      return interruptedTurns ? { ...current, interruptedTurns } : current;
    }

    const sorted = [...turns].sort((a, b) => a - b);
    const p50 = percentile(sorted, 50);
    const p95 = percentile(sorted, 95);

    return {
      ...current,
      p50ResponseLatencyMs: p50,
      p95ResponseLatencyMs: p95,
      turnsWithLatency: turns.length,
      interruptedTurns,
    };
  }

  calculateLatency(record: PerformanceRecord): LatencyMetrics {
    const m = record.milestones;
    const metrics: LatencyMetrics = { ...record.latencyMetrics };

    if (m.user_speech_end && m.stt_final_transcript) {
      // user_speech_end is when the caller actually stopped talking (derived
      // from the provider's word timestamps, see DeepgramSttProvider), and
      // stt_final_transcript is when the final transcript reached us — so
      // this is the real endpointing + recognition delay. A provider without
      // word timings reports both from the same message, which measures
      // nothing and floors at 0.
      metrics.sttLatencyMs = Math.max(0, m.stt_final_transcript - m.user_speech_end);
    }

    if (m.llm_start && m.llm_end) {
      metrics.llmLatencyMs = m.llm_end - m.llm_start;
    }

    if (m.llm_start && m.llm_first_token) {
      metrics.llmTimeToFirstTokenMs = m.llm_first_token - m.llm_start;
    }

    if (m.tts_start && m.tts_end) {
      metrics.ttsLatencyMs = m.tts_end - m.tts_start;
    }

    if (m.tts_start && m.tts_first_chunk) {
      metrics.ttsTimeToFirstChunkMs = m.tts_first_chunk - m.tts_start;
    }

    // Playback recorded before the user finished speaking cannot be a response
    // to it, so fall back to synthesis completion rather than emit a negative.
    if (
      m.user_speech_end &&
      m.agent_playback_start !== undefined &&
      m.agent_playback_start >= m.user_speech_end
    ) {
      metrics.totalResponseLatencyMs =
        m.agent_playback_start - m.user_speech_end;
    } else if (m.user_speech_end && m.tts_end) {
      metrics.totalResponseLatencyMs = m.tts_end - m.user_speech_end;
    }

    return metrics;
  }

  getMetrics(callId: string): LatencyMetrics | null {
    const record = this.records.get(callId);
    if (!record) return null;
    return { ...record.latencyMetrics };
  }

  getRecord(callId: string): PerformanceRecord | null {
    const record = this.records.get(callId);
    return record ? { ...record, milestones: { ...record.milestones } } : null;
  }

  getSegmentLatency(
    callId: string,
    start: PerformanceMilestone,
    end: PerformanceMilestone,
  ): number | null {
    const record = this.records.get(callId);
    if (!record) return null;
    const startTime = record.milestones[start];
    const endTime = record.milestones[end];
    if (startTime === undefined || endTime === undefined) return null;
    return endTime - startTime;
  }

  clearRecord(callId: string): void {
    this.records.delete(callId);
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 1) return sorted[0];
  const index = (p / 100) * (sorted.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return sorted[lower];
  const weight = index - lower;
  return Math.round(sorted[lower] * (1 - weight) + sorted[upper] * weight);
}
