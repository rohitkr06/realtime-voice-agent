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

describe('CallLogsService.sweepStaleCalls (R4)', () => {
  const HOUR = 3_600_000;
  const NOW = 10 * HOUR;
  const config = (ms: number) =>
    ({ get: (k: string) => (k === 'call.maxDurationMs' ? ms : undefined) }) as never;

  async function seed(repo: InMemoryCallLogsRepository, id: string, createdAt: number, status?: 'completed' | 'error') {
    const service = new CallLogsService(repo);
    await service.initCall(id, `room-${id}`, 'owner-1');
    const rec = (await repo.findByCallId(id))!;
    // Rewrite age directly: initCall stamps Date.now().
    const stored = (repo as unknown as { byCallId: Map<string, typeof rec> }).byCallId.get(id)!;
    stored.createdAt = createdAt;
    stored.updatedAt = createdAt + 1000;
    if (status) stored.status = status;
  }

  it('closes an old in_progress call as error with a reason', async () => {
    const repo = new InMemoryCallLogsRepository();
    await seed(repo, 'old', NOW - 3 * HOUR);
    const service = new CallLogsService(repo, config(HOUR));

    expect(await service.sweepStaleCalls(NOW)).toBe(1);

    const rec = (await repo.findByCallId('old'))!;
    expect(rec.status).toBe('error');
    expect(rec.endedBy).toBe('error');
    expect(rec.endedAt).toBe(NOW - 3 * HOUR + 1000);
    expect(rec.durationMs).toBe(1000);
    expect(rec.errors[0]).toMatch(/boot-time sweep/);
  });

  it('keeps recent in_progress calls (inside cap + margin)', async () => {
    const repo = new InMemoryCallLogsRepository();
    await seed(repo, 'recent', NOW - HOUR - 60_000); // past the cap, inside the margin
    const service = new CallLogsService(repo, config(HOUR));

    expect(await service.sweepStaleCalls(NOW)).toBe(0);
    expect((await repo.findByCallId('recent'))!.status).toBe('in_progress');
  });

  it('leaves completed and error calls alone', async () => {
    const repo = new InMemoryCallLogsRepository();
    await seed(repo, 'done', NOW - 3 * HOUR, 'completed');
    await seed(repo, 'failed', NOW - 3 * HOUR, 'error');
    const service = new CallLogsService(repo, config(HOUR));

    expect(await service.sweepStaleCalls(NOW)).toBe(0);
    const done = (await repo.findByCallId('done'))!;
    expect(done.status).toBe('completed');
    expect(done.errors).toEqual([]);
    expect((await repo.findByCallId('failed'))!.errors).toEqual([]);
  });

  it('never touches a call this process is running, however old', async () => {
    const repo = new InMemoryCallLogsRepository();
    const service = new CallLogsService(repo, config(HOUR));
    await service.initCall('live', 'room-live', 'owner-1');
    (repo as unknown as { byCallId: Map<string, { createdAt: number }> }).byCallId.get('live')!.createdAt = NOW - 3 * HOUR;

    expect(await service.sweepStaleCalls(NOW)).toBe(0);
    expect((await repo.findByCallId('live'))!.status).toBe('in_progress');
  });

  it('does nothing when the duration cap is disabled', async () => {
    const repo = new InMemoryCallLogsRepository();
    await seed(repo, 'old', NOW - 30 * HOUR);
    const service = new CallLogsService(repo, config(0));

    expect(await service.sweepStaleCalls(NOW)).toBe(0);
    expect((await repo.findByCallId('old'))!.status).toBe('in_progress');
  });

  it('swallows repository errors instead of rejecting', async () => {
    const repo = new InMemoryCallLogsRepository();
    jest.spyOn(repo, 'finalizeStaleInProgress').mockRejectedValue(new Error('mongo down'));
    const service = new CallLogsService(repo, config(HOUR));

    await expect(service.sweepStaleCalls(NOW)).resolves.toBe(0);
    expect(() => service.onApplicationBootstrap()).not.toThrow();
  });
});

describe('InMemoryCallLogsRepository.finalizeStaleInProgress', () => {
  it('honours createdBefore and excludeCallIds', async () => {
    const repo = new InMemoryCallLogsRepository();
    const mk = (callId: string, createdAt: number) =>
      repo.create({
        callId, ownerId: 'o', roomName: `r-${callId}`, status: 'in_progress',
        createdAt, updatedAt: createdAt, latencyMetrics: {}, errors: [], logs: [],
      } as never);
    await mk('a', 100);
    await mk('b', 100);
    await mk('c', 900);

    const n = await repo.finalizeStaleInProgress({ createdBefore: 500, excludeCallIds: ['b'], reason: 'why' });

    expect(n).toBe(1);
    expect((await repo.findByCallId('a'))!.status).toBe('error');
    expect((await repo.findByCallId('b'))!.status).toBe('in_progress');
    expect((await repo.findByCallId('c'))!.status).toBe('in_progress');
  });
});
