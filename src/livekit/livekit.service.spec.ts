// uuid v14 is ESM-only and unit jest doesn't transpile it; the webhook path never needs a real id.
jest.mock('uuid', () => ({ v4: () => 'test-uuid' }));

import { LivekitService } from './livekit.service';
import { CallLogsService } from '../call-logs/call-logs.service';
import { InMemoryCallLogsRepository } from '../call-logs/repositories/in-memory-call-logs.repository';

function build() {
  const repo = new InMemoryCallLogsRepository();
  const callLogs = new CallLogsService(repo);
  const voiceAgent = {
    onParticipantJoined: jest.fn(),
    onParticipantLeft: jest.fn(),
    stopSession: jest.fn(),
    startSession: jest.fn(),
  };
  const service = new LivekitService(
    { get: jest.fn() } as never,
    callLogs,
    voiceAgent as never,
    {} as never,
  );
  const deliver = (event: Record<string, unknown>) => {
    (service as unknown as { webhookReceiver: unknown }).webhookReceiver = {
      receive: jest.fn().mockResolvedValue(event),
    };
    return service.handleWebhook('{}', 'auth');
  };
  return { repo, callLogs, voiceAgent, deliver };
}

describe('LivekitService webhook routing', () => {
  it('looks the call up header-only (no event rows) and still logs the webhook', async () => {
    const { repo, callLogs, deliver } = build();
    await callLogs.initCall('c1', 'room-1', 'owner-1');
    const header = jest.spyOn(repo, 'findHeaderByRoomName');
    const full = jest.spyOn(repo, 'findByRoomName');
    const fullById = jest.spyOn(repo, 'findByCallId');

    await deliver({
      event: 'participant_joined',
      room: { name: 'room-1' },
      participant: { identity: 'agent-x' },
    });

    expect(header).toHaveBeenCalledWith('room-1');
    expect(full).not.toHaveBeenCalled();
    expect(fullById).not.toHaveBeenCalled();
    const logs = (await repo.findByCallId('c1'))!.logs;
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      step: 'webhook',
      callId: 'c1',
      roomName: 'room-1',
      participantId: 'agent-x',
      data: { eventType: 'participant_joined' },
    });
  });

  it('skips logging for an unknown room but still routes the event', async () => {
    const { repo, voiceAgent, deliver } = build();
    const append = jest.spyOn(repo, 'appendLogEntry');

    await deliver({ event: 'room_finished', room: { name: 'nope' } });

    expect(append).not.toHaveBeenCalled();
    expect(voiceAgent.stopSession).toHaveBeenCalledWith('nope', 'timeout');
  });

  it('treats a missing room name as "unknown" and logs nothing', async () => {
    const { repo, voiceAgent, deliver } = build();
    const append = jest.spyOn(repo, 'appendLogEntry');

    await deliver({ event: 'room_finished' });

    expect(append).not.toHaveBeenCalled();
    expect(voiceAgent.stopSession).toHaveBeenCalledWith('unknown', 'timeout');
  });

  it('routes a browser participant_left to the voice agent', async () => {
    const { callLogs, voiceAgent, deliver } = build();
    await callLogs.initCall('c1', 'room-1', 'owner-1');

    await deliver({
      event: 'participant_left',
      room: { name: 'room-1' },
      participant: { identity: 'user-1' },
    });

    expect(voiceAgent.onParticipantLeft).toHaveBeenCalledWith(
      'room-1',
      'user-1',
    );
    expect(voiceAgent.stopSession).toHaveBeenCalledWith(
      'room-1',
      'participant',
    );
  });
});

describe('InMemoryCallLogsRepository.findHeaderByRoomName', () => {
  it('returns the header without logs, or null when unknown', async () => {
    const repo = new InMemoryCallLogsRepository();
    const callLogs = new CallLogsService(repo);
    await callLogs.initCall('c1', 'room-1', 'owner-1');
    await callLogs.appendLog('c1', 'stt_event');

    const h = await repo.findHeaderByRoomName('room-1');
    expect(h?.callId).toBe('c1');
    expect(h).not.toHaveProperty('logs');
    expect(await repo.findHeaderByRoomName('missing')).toBeNull();
  });

  it('returns the newest call when two calls share a room', async () => {
    const repo = new InMemoryCallLogsRepository();
    const callLogs = new CallLogsService(repo);
    await callLogs.initCall('old', 'room-1', 'owner-1');
    await callLogs.initCall('new', 'room-1', 'owner-1');

    expect((await repo.findHeaderByRoomName('room-1'))?.callId).toBe('new');
    expect((await repo.findByRoomName('room-1'))?.callId).toBe('new');
  });
});
