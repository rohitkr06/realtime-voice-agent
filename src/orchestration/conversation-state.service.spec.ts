import { ConversationStateService } from './conversation-state.service';
import { ConversationState } from './interfaces/orchestration.types';
import { InMemoryConversationStateRepository } from './repositories/in-memory-conversation-state.repository';
import { ConversationStateRepository } from './interfaces/conversation-state-repository.interface';

function setup() {
  const log: string[] = [];
  const pending: (() => void)[] = [];
  const repository = {
    getOrCreate: jest.fn(
      ({ callId }: { callId: string }): Promise<ConversationState> =>
        Promise.resolve({
          callId,
          roomName: 'r',
          dynamicVariables: { a: '1' },
          transcriptHistory: [],
          llmMessages: [],
          toolCallHistory: [],
          currentStep: 'listening',
          retryCount: 0,
          startedAt: 0,
          updatedAt: 0,
        }),
    ),
    // Each write completes only when the test releases it, so ordering shows.
    save: jest.fn(
      (state: ConversationState) =>
        new Promise<void>((resolve) => {
          log.push(`start ${state.currentStep}`);
          pending.push(() => {
            log.push(`end ${state.currentStep}`);
            resolve();
          });
        }),
    ),
    release: jest.fn(() => {
      log.push('release');
      return Promise.resolve();
    }),
  };
  const service = new ConversationStateService(
    repository as unknown as ConversationStateRepository,
  );
  /** Complete the oldest outstanding write and let the queue move on. */
  const finishWrite = async () => {
    pending.shift()?.();
    await new Promise((r) => setImmediate(r));
  };
  return { service, repository, log, finishWrite };
}

describe('ConversationStateService', () => {
  it('reads storage once per call and serves later turns from memory', async () => {
    const { service, repository } = setup();
    const first = await service.getOrCreate({ callId: 'c', roomName: 'r' });
    first.llmMessages.push({ role: 'user', content: 'hi' });

    const second = await service.getOrCreate({
      callId: 'c',
      roomName: 'r',
      dynamicVariables: { b: '2' },
    });

    expect(repository.getOrCreate).toHaveBeenCalledTimes(1);
    expect(second.llmMessages).toEqual([{ role: 'user', content: 'hi' }]);
    expect(second.dynamicVariables).toEqual({ a: '1', b: '2' });
  });

  it('gives a state loaded without toolConfigs the ones from params', async () => {
    // Persistent repositories don't store toolConfigs (secrets).
    const { service } = setup();
    const toolConfigs = { crm: { headers: { Authorization: 'Bearer x' } } };
    const first = await service.getOrCreate({
      callId: 'c',
      roomName: 'r',
      toolConfigs,
    });
    expect(first.toolConfigs).toEqual(toolConfigs);

    const next = { crm: { headers: { Authorization: 'Bearer y' } } };
    const second = await service.getOrCreate({
      callId: 'c',
      roomName: 'r',
      toolConfigs: next,
    });
    expect(second.toolConfigs).toEqual(next);
  });

  it('leaves toolConfigs undefined when the caller passes none', async () => {
    const { service } = setup();
    const first = await service.getOrCreate({ callId: 'c', roomName: 'r' });
    expect(first.toolConfigs).toBeUndefined();

    const toolConfigs = { crm: { headers: { Authorization: 'Bearer x' } } };
    await service.getOrCreate({ callId: 'c', roomName: 'r', toolConfigs });
    // A later turn without toolConfigs must not wipe the live copy.
    const third = await service.getOrCreate({ callId: 'c', roomName: 'r' });
    expect(third.toolConfigs).toEqual(toolConfigs);
  });

  it('keeps toolConfigs on the live state with the in-memory repository', async () => {
    const service = new ConversationStateService(
      new InMemoryConversationStateRepository(),
    );
    const toolConfigs = { crm: { headers: { Authorization: 'Bearer x' } } };
    const first = await service.getOrCreate({
      callId: 'c',
      roomName: 'r',
      toolConfigs,
    });
    expect(first.toolConfigs).toEqual(toolConfigs);
    void service.save(first);
    const again = await service.getOrCreate({
      callId: 'c',
      roomName: 'r',
      toolConfigs,
    });
    expect(again.toolConfigs).toEqual(toolConfigs);
  });

  it('returns from save before the write, and writes in order', async () => {
    const { service, log, finishWrite } = setup();
    const state = await service.getOrCreate({ callId: 'c', roomName: 'r' });

    state.currentStep = 'thinking';
    await service.save(state); // resolves while the write is still open
    expect(log).toEqual(['start thinking']);

    await service.save({ ...state, currentStep: 'speaking' });
    expect(log).toEqual(['start thinking']); // queued behind the first

    await finishWrite();
    expect(log).toEqual(['start thinking', 'end thinking', 'start speaking']);
  });

  it('logs a failed write instead of throwing, and keeps saving', async () => {
    const { service, repository } = setup();
    const state = await service.getOrCreate({ callId: 'c', roomName: 'r' });
    repository.save.mockRejectedValueOnce(new Error('mongo down'));
    repository.save.mockResolvedValueOnce(undefined);

    await expect(service.save(state)).resolves.toBeUndefined();
    await service.save(state);
    await service.release('c');

    expect(repository.save).toHaveBeenCalledTimes(2);
  });

  it('finishes queued writes before releasing the call', async () => {
    const { service, repository, log, finishWrite } = setup();
    const state = await service.getOrCreate({ callId: 'c', roomName: 'r' });
    state.currentStep = 'speaking';
    await service.save(state);

    const released = service.release('c');
    await new Promise((r) => setImmediate(r));
    expect(log).toEqual(['start speaking']); // release is waiting

    await finishWrite();
    await released;
    expect(log).toEqual(['start speaking', 'end speaking', 'release']);

    // A released call is read from storage again.
    await service.getOrCreate({ callId: 'c', roomName: 'r' });
    expect(repository.getOrCreate).toHaveBeenCalledTimes(2);
  });
});
