export interface LatencyMetrics {
  userSpeechStart?: number;
  userSpeechEnd?: number;
  sttFinalTranscript?: number;
  llmStart?: number;
  llmEnd?: number;
  llmFirstToken?: number;
  ttsStart?: number;
  ttsEnd?: number;
  ttsFirstChunk?: number;
  agentPlaybackStart?: number;
  totalResponseLatencyMs?: number;
  /** stt_final_transcript - user_speech_end (ms) */
  sttLatencyMs?: number;
  /** llm_end - llm_start (ms) */
  llmLatencyMs?: number;
  /** llm_first_token - llm_start (ms) — how long until the model started
   *  streaming text, vs. llmLatencyMs which is time to the full completion. */
  llmTimeToFirstTokenMs?: number;
  /** tts_end - tts_start (ms) */
  ttsLatencyMs?: number;
  /** tts_first_chunk - tts_start (ms) — how long until the first audio byte
   *  arrived, vs. ttsLatencyMs which is time to the full synthesized buffer. */
  ttsTimeToFirstChunkMs?: number;
  /** p50 totalResponseLatencyMs across all completed turns in the call */
  p50ResponseLatencyMs?: number;
  /** p95 totalResponseLatencyMs across all completed turns in the call */
  p95ResponseLatencyMs?: number;
  /** Number of turns that contributed to p50/p95 */
  turnsWithLatency?: number;
  /** Number of turns interrupted before/during playback (excluded from p50/p95 above). */
  interruptedTurns?: number;
}

export type PerformanceMilestone =
  | 'user_speech_start'
  | 'user_speech_end'
  | 'stt_final_transcript'
  | 'llm_start'
  | 'llm_end'
  | 'llm_first_token'
  | 'tts_start'
  | 'tts_end'
  | 'tts_first_chunk'
  | 'agent_playback_start'
  /** Phase 4: a TurnStopStrategy started the LLM turn speculatively, before
   *  the confirm buffer it scheduled actually elapsed. */
  | 'turn_inference_triggered';

export interface PerformanceRecord {
  callId: string;
  milestones: Partial<Record<PerformanceMilestone, number>>;
  latencyMetrics: LatencyMetrics;
  /** totalResponseLatencyMs committed after each completed (non-interrupted) turn. */
  turnLatencies?: number[];
  /**
   * totalResponseLatencyMs committed after each turn interrupted before or
   * during playback. Tracked separately from turnLatencies so interrupted
   * (necessarily truncated) turns never silently blend into the completed-
   * turn p50/p95 — they're a different population.
   */
  interruptedTurnLatencies?: number[];
}
