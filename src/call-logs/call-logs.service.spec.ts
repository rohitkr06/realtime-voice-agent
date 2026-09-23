import { CallLogsService } from './call-logs.service';
import { InMemoryCallLogsRepository } from './repositories/in-memory-call-logs.repository';

describe('CallLogsService.appendLog', () => {
  it('does not reload the call record for a call this process started', async () => {
    const repo = new InMemoryCallLogsRepository();
    const service = new CallLogsService(repo);
    await service.initCall('c1', 'room-1', 'owner-1');
    const findSpy = jest.spyOn(repo, 'findByCallId');

    await service.appendLog('c1', 'stt_event', { data: { x: 1 } });

    expect(findSpy).not.toHaveBeenCalled();
    const record = await repo.findByCallId('c1');
    expect(record?.logs).toHaveLength(1);
    expect(record?.logs[0].roomName).toBe('room-1');
  });

  it('keeps call order for fire-and-forget appends', async () => {
    const repo = new InMemoryCallLogsRepository();
    const service = new CallLogsService(repo);
    await service.initCall('c1', 'room-1', 'owner-1');

    void service.appendLog('c1', 'user_turn_end');
    void service.appendLog('c1', 'orchestration_start');
    await service.appendLog('c1', 'prompt_built');

    const steps = (await repo.findByCallId('c1'))!.logs.map((l) => l.step);
    expect(steps).toEqual([
      'user_turn_end',
      'orchestration_start',
      'prompt_built',
    ]);
  });

  it('never rejects, even when the store fails', async () => {
    const repo = new InMemoryCallLogsRepository();
    const service = new CallLogsService(repo);
    await service.initCall('c1', 'room-1', 'owner-1');
    jest
      .spyOn(repo, 'appendLogEntry')
      .mockRejectedValue(new Error('mongo down'));

    await expect(service.appendLog('c1', 'stt_event')).resolves.toBeUndefined();
    await expect(
      service.appendLog('unknown-call', 'stt_event'),
    ).resolves.toBeUndefined();
  });

  it('falls back to the repository for a call that already finalized', async () => {
    const repo = new InMemoryCallLogsRepository();
    const service = new CallLogsService(repo);
    await service.initCall('c1', 'room-1', 'owner-1');
    await service.finalizeCall('c1', 'participant', false);

    await service.appendLog('c1', 'webhook', {
      data: { eventType: 'room_finished' },
    });

    const logs = (await repo.findByCallId('c1'))!.logs;
    expect(logs[logs.length - 1].step).toBe('webhook');
  });
});
