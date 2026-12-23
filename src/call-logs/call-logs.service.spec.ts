import { CallLogsService, STALE_CALL_MARGIN_MS } from './call-logs.service';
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
    ({
      get: (k: string) => (k === 'call.maxDurationMs' ? ms : undefined),
    }) as never;

  async function seed(
    repo: InMemoryCallLogsRepository,
    id: string,
    createdAt: number,
    status?: 'completed' | 'error',
  ) {
    const service = new CallLogsService(repo);
    await service.initCall(id, `room-${id}`, 'owner-1');
    // Rewrite age directly: initCall stamps Date.now().
    const stored = (
      repo as unknown as {
        byCallId: Map<
          string,
          { createdAt: number; updatedAt: number; status: string }
        >;
      }
    ).byCallId.get(id)!;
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
    (
      repo as unknown as { byCallId: Map<string, { createdAt: number }> }
    ).byCallId.get('live')!.createdAt = NOW - 3 * HOUR;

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
    jest
      .spyOn(repo, 'finalizeStaleInProgress')
      .mockRejectedValue(new Error('mongo down'));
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
        callId,
        ownerId: 'o',
        roomName: `r-${callId}`,
        status: 'in_progress',
        createdAt,
        updatedAt: createdAt,
        latencyMetrics: {},
        errors: [],
        logs: [],
      } as never);
    await mk('a', 100);
    await mk('b', 100);
    await mk('c', 900);

    const n = await repo.finalizeStaleInProgress({
      createdBefore: 500,
      excludeCallIds: ['b'],
      reason: 'why',
    });

    expect(n).toBe(1);
    expect((await repo.findByCallId('a'))!.status).toBe('error');
    expect((await repo.findByCallId('b'))!.status).toBe('in_progress');
    expect((await repo.findByCallId('c'))!.status).toBe('in_progress');
  });
});

describe('CallLogsService.sweepStaleCalls edge cases (R4)', () => {
  const HOUR = 3_600_000;
  const MARGIN = STALE_CALL_MARGIN_MS;
  const NOW = 10 * HOUR;
  const config = (ms: unknown) =>
    ({
      get: (k: string) => (k === 'call.maxDurationMs' ? ms : undefined),
    }) as never;

  function put(
    repo: InMemoryCallLogsRepository,
    callId: string,
    createdAt: number,
    updatedAt = createdAt,
  ) {
    return repo.create({
      callId,
      ownerId: 'o',
      roomName: `r-${callId}`,
      status: 'in_progress',
      createdAt,
      updatedAt,
      latencyMetrics: {},
      errors: [],
      logs: [],
    } as never);
  }

  it('passes cutoff = now - cap - margin and the active call ids to the repo', async () => {
    const repo = new InMemoryCallLogsRepository();
    const spy = jest.spyOn(repo, 'finalizeStaleInProgress');
    const service = new CallLogsService(repo, config(HOUR));
    await service.initCall('live', 'room-live', 'owner-1');

    await service.sweepStaleCalls(NOW);

    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        createdBefore: NOW - HOUR - MARGIN,
        excludeCallIds: ['live'],
      }),
    );
  });

  it('boundary: a call exactly at the cutoff is kept, one ms older is closed', async () => {
    const repo = new InMemoryCallLogsRepository();
    const cutoff = NOW - HOUR - MARGIN;
    await put(repo, 'at', cutoff);
    await put(repo, 'older', cutoff - 1);
    await put(repo, 'newer', cutoff + 1);
    const service = new CallLogsService(repo, config(HOUR));

    expect(await service.sweepStaleCalls(NOW)).toBe(1);

    expect((await repo.findByCallId('at'))!.status).toBe('in_progress');
    expect((await repo.findByCallId('older'))!.status).toBe('error');
    expect((await repo.findByCallId('newer'))!.status).toBe('in_progress');
  });

  it('closes every stale call, keeps the live and recent ones', async () => {
    const repo = new InMemoryCallLogsRepository();
    await put(repo, 's1', NOW - 5 * HOUR);
    await put(repo, 's2', NOW - 4 * HOUR);
    await put(repo, 's3', NOW - 3 * HOUR);
    await put(repo, 'fresh', NOW - 1000);
    const service = new CallLogsService(repo, config(HOUR));
    await service.initCall('live', 'room-live', 'owner-1');

    expect(await service.sweepStaleCalls(NOW)).toBe(3);

    for (const id of ['s1', 's2', 's3']) {
      const rec = (await repo.findByCallId(id))!;
      expect(rec.status).toBe('error');
      expect(rec.errors).toHaveLength(1);
    }
    expect((await repo.findByCallId('fresh'))!.status).toBe('in_progress');
    expect((await repo.findByCallId('live'))!.status).toBe('in_progress');
  });

  it('is idempotent: a second sweep closes nothing and adds no second reason', async () => {
    const repo = new InMemoryCallLogsRepository();
    await put(repo, 'old', NOW - 3 * HOUR);
    const service = new CallLogsService(repo, config(HOUR));

    expect(await service.sweepStaleCalls(NOW)).toBe(1);
    expect(await service.sweepStaleCalls(NOW)).toBe(0);
    expect((await repo.findByCallId('old'))!.errors).toHaveLength(1);
  });

  it('MAX_CALL_DURATION_MS=0 never reaches the repository', async () => {
    const repo = new InMemoryCallLogsRepository();
    const spy = jest.spyOn(repo, 'finalizeStaleInProgress');
    const service = new CallLogsService(repo, config(0));

    expect(await service.sweepStaleCalls(NOW)).toBe(0);
    expect(spy).not.toHaveBeenCalled();
  });

  it.each([-1, NaN])('treats an invalid cap (%p) as disabled', async (bad) => {
    const repo = new InMemoryCallLogsRepository();
    const spy = jest.spyOn(repo, 'finalizeStaleInProgress');
    const service = new CallLogsService(repo, config(bad));

    expect(await service.sweepStaleCalls(NOW)).toBe(0);
    expect(spy).not.toHaveBeenCalled();
  });

  it('falls back to the 1h default when no config is available', async () => {
    const repo = new InMemoryCallLogsRepository();
    await put(repo, 'old', NOW - 3 * HOUR);
    await put(repo, 'recent', NOW - HOUR);
    const service = new CallLogsService(repo);

    expect(await service.sweepStaleCalls(NOW)).toBe(1);
    expect((await repo.findByCallId('recent'))!.status).toBe('in_progress');
  });

  it('clamps durationMs to 0 when updatedAt precedes createdAt', async () => {
    const repo = new InMemoryCallLogsRepository();
    await put(repo, 'skew', NOW - 3 * HOUR, NOW - 4 * HOUR);
    const service = new CallLogsService(repo, config(HOUR));

    await service.sweepStaleCalls(NOW);

    expect((await repo.findByCallId('skew'))!.durationMs).toBe(0);
  });

  it('onApplicationBootstrap returns synchronously and a failing repo causes no unhandled rejection', async () => {
    const repo = new InMemoryCallLogsRepository();
    const spy = jest
      .spyOn(repo, 'finalizeStaleInProgress')
      .mockRejectedValue(new Error('mongo down'));
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const service = new CallLogsService(repo, config(HOUR));
      expect(service.onApplicationBootstrap()).toBeUndefined();
      await new Promise((r) => setImmediate(r));
      expect(spy).toHaveBeenCalledTimes(1);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('swallows a synchronous throw from the repository', async () => {
    const repo = new InMemoryCallLogsRepository();
    jest.spyOn(repo, 'finalizeStaleInProgress').mockImplementation(() => {
      throw new Error('sync boom');
    });
    const service = new CallLogsService(repo, config(HOUR));

    await expect(service.sweepStaleCalls(NOW)).resolves.toBe(0);
  });
});
