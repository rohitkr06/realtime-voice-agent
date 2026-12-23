import { MongoCallLogsRepository } from './mongo-call-logs.repository';

describe('MongoCallLogsRepository.finalizeStaleInProgress', () => {
  function build(modified = 2) {
    const updateMany = jest.fn().mockReturnValue({
      exec: () => Promise.resolve({ modifiedCount: modified }),
    });
    const repo = new MongoCallLogsRepository({ updateMany } as never, {} as never);
    return { repo, updateMany };
  }

  it('filters on in_progress + age, excludes live calls, and sets error fields', async () => {
    const { repo, updateMany } = build();

    const n = await repo.finalizeStaleInProgress({
      createdBefore: 1000,
      excludeCallIds: ['live1'],
      reason: 'crashed',
    });

    expect(n).toBe(2);
    const [filter, pipeline] = updateMany.mock.calls[0];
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
    const { repo, updateMany } = build(0);
    await repo.finalizeStaleInProgress({ createdBefore: 1, excludeCallIds: [], reason: 'r' });
    expect(updateMany.mock.calls[0][0]).not.toHaveProperty('callId');
  });
});
