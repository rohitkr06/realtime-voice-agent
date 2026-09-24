import { PerformanceService } from './performance.service';

describe('PerformanceService — streaming milestones and interrupted-turn tracking', () => {
  it('derives llmTimeToFirstTokenMs and ttsTimeToFirstChunkMs from the new milestones', () => {
    const service = new PerformanceService();
    const callId = 'call-1';

    service.recordMilestone(callId, 'llm_start');
    const afterFirstToken = service.recordMilestone(callId, 'llm_first_token');
    service.recordMilestone(callId, 'llm_end');

    service.recordMilestone(callId, 'tts_start');
    const afterFirstChunk = service.recordMilestone(callId, 'tts_first_chunk');
    service.recordMilestone(callId, 'tts_end');

    expect(afterFirstToken.llmTimeToFirstTokenMs).toBeGreaterThanOrEqual(0);
    expect(afterFirstChunk.ttsTimeToFirstChunkMs).toBeGreaterThanOrEqual(0);
  });

  it('clears first-token/first-chunk milestones on a new user_speech_start (no stale carryover)', () => {
    const service = new PerformanceService();
    const callId = 'call-1';

    service.recordMilestone(callId, 'llm_first_token');
    service.recordMilestone(callId, 'tts_first_chunk');
    const reset = service.recordMilestone(callId, 'user_speech_start');

    expect(reset.llmFirstToken).toBeUndefined();
    expect(reset.ttsFirstChunk).toBeUndefined();
  });

  it('keeps interrupted-turn latencies out of the completed-turn p50/p95 pool', () => {
    const service = new PerformanceService();
    const callId = 'call-1';

    // Two completed turns.
    for (let i = 0; i < 2; i++) {
      service.recordMilestone(callId, 'user_speech_end');
      service.recordMilestone(callId, 'agent_playback_start');
      service.commitTurnLatency(callId, false);
    }

    // One interrupted turn.
    service.recordMilestone(callId, 'user_speech_end');
    service.recordMilestone(callId, 'agent_playback_start');
    service.commitTurnLatency(callId, true);

    const final = service.getFinalMetrics(callId);

    expect(final.turnsWithLatency).toBe(2);
    expect(final.interruptedTurns).toBe(1);
  });

  it('floors sttLatencyMs at 0 when stt_final_transcript is recorded before user_speech_end', () => {
    // Deepgram bundles the final transcript and the speech_final decision into
    // the same message; our own event order always records the transcript
    // milestone a hair before the speech-end milestone (see
    // deepgram-stt.provider.ts) — this must never surface as a negative ms.
    const service = new PerformanceService();
    const callId = 'call-1';

    service.recordMilestone(callId, 'stt_final_transcript');
    const result = service.recordMilestone(callId, 'user_speech_end');

    expect(result.sttLatencyMs).toBe(0);
  });

  it('measures STT and end-to-end latency from the real end of speech', () => {
    const service = new PerformanceService();
    const callId = 'call-1';
    const spokeUntil = Date.now() - 450; // provider-derived, 450 ms ago

    service.recordMilestone(callId, 'stt_final_transcript');
    service.recordMilestone(callId, 'user_speech_end', { at: spokeUntil });
    const result = service.recordMilestone(callId, 'agent_playback_start');

    expect(result.sttLatencyMs).toBeGreaterThanOrEqual(450);
    expect(result.sttLatencyMs).toBeLessThan(600);
    // End to end now includes the endpointing wait the caller actually sat through.
    expect(result.totalResponseLatencyMs).toBeGreaterThanOrEqual(450);
  });

  it('a turn with no totalResponseLatencyMs available commits nothing (no-op, not a crash)', () => {
    const service = new PerformanceService();
    const callId = 'call-1';

    // No milestones recorded at all — nothing to compute a duration from.
    const result = service.commitTurnLatency(callId, true);

    expect(result.totalResponseLatencyMs).toBeUndefined();
    expect(service.getFinalMetrics(callId).interruptedTurns).toBeUndefined();
  });
});
