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

  it('a turn with no totalResponseLatencyMs available commits nothing (no-op, not a crash)', () => {
    const service = new PerformanceService();
    const callId = 'call-1';

    // No milestones recorded at all — nothing to compute a duration from.
    const result = service.commitTurnLatency(callId, true);

    expect(result.totalResponseLatencyMs).toBeUndefined();
    expect(service.getFinalMetrics(callId).interruptedTurns).toBeUndefined();
  });
});
