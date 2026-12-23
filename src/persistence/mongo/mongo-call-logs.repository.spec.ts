import { MongoCallLogsRepository } from './mongo-call-logs.repository';

type UpdateManyArgs = [
  Record<string, unknown>,
  Array<{ $set: Record<string, unknown> }>,
  { updatePipeline?: boolean },
];

describe('MongoCallLogsRepository.finalizeStaleInProgress', () => {
  function build(result: { modifiedCount?: number } = { modifiedCount: 2 }) {
    const updateMany = jest.fn().mockReturnValue({
      exec: () => Promise.resolve(result),
    });
    const repo = new MongoCallLogsRepository(
      { updateMany } as never,
      {} as never,
    );
    const args = (): UpdateManyArgs => {
      const call = updateMany.mock.calls[0] as UpdateManyArgs;
      return call;
    };
    return { repo, updateMany, args };
  }

  it('filters on in_progress + age, excludes live calls, and sets error fields', async () => {
    const { repo, args } = build();

    const n = await repo.finalizeStaleInProgress({
      createdBefore: 1000,
      excludeCallIds: ['live1'],
      reason: 'crashed',
    });

    expect(n).toBe(2);
    const [filter, pipeline] = args();
    expect(filter).toEqual({
      status: 'in_progress',
      createdAt: { $lt: 1000 },
      callId: { $nin: ['live1'] },
    });
    const set = pipeline[0].$set;
    expect(set.status).toBe('error');
    expect(set.endedBy).toBe('error');
    expect(JSON.stringify(set.callErrors)).toContain('crashed');
  });

  it('omits the $nin clause when nothing is excluded', async () => {
    const { repo, args } = build({ modifiedCount: 0 });
    await repo.finalizeStaleInProgress({
      createdBefore: 1,
      excludeCallIds: [],
      reason: 'r',
    });
    expect(args()[0]).not.toHaveProperty('callId');
  });

  it('uses a strict $lt so a call exactly at the cutoff is kept', async () => {
    const { repo, args } = build();
    await repo.finalizeStaleInProgress({
      createdBefore: 500,
      excludeCallIds: [],
      reason: 'r',
    });
    expect(args()[0].createdAt).toEqual({ $lt: 500 });
  });

  it('derives endedAt/durationMs from updatedAt, clamped at 0, and appends to existing errors', async () => {
    const { repo, args } = build();
    await repo.finalizeStaleInProgress({
      createdBefore: 1,
      excludeCallIds: [],
      reason: 'r',
    });
    const set = args()[1][0].$set;
    expect(set.endedAt).toBe('$updatedAt');
    expect(set.durationMs).toEqual({
      $max: [0, { $subtract: ['$updatedAt', '$createdAt'] }],
    });
    expect(set.callErrors).toEqual({
      $concatArrays: [{ $ifNull: ['$callErrors', []] }, ['r']],
    });
  });

  it('returns 0 when the driver reports no modifiedCount', async () => {
    const { repo } = build({});
    await expect(
      repo.finalizeStaleInProgress({
        createdBefore: 1,
        excludeCallIds: [],
        reason: 'r',
      }),
    ).resolves.toBe(0);
  });

  it('propagates driver errors (the service is what swallows them)', async () => {
    const updateMany = jest.fn().mockReturnValue({
      exec: () => Promise.reject(new Error('mongo down')),
    });
    const repo = new MongoCallLogsRepository(
      { updateMany } as never,
      {} as never,
    );
    await expect(
      repo.finalizeStaleInProgress({
        createdBefore: 1,
        excludeCallIds: [],
        reason: 'r',
      }),
    ).rejects.toThrow('mongo down');
  });

  it('passes updatePipeline: true (Mongoose rejects array updates without it)', async () => {
    const { repo, args } = build();
    await repo.finalizeStaleInProgress({
      createdBefore: 1000,
      excludeCallIds: [],
      reason: 'crashed',
    });
    expect(args()[2]).toEqual({ updatePipeline: true });
  });
});
