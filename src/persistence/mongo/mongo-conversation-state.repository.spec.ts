import { Model } from 'mongoose';
import { ConversationStateCreateParams } from '../../orchestration/interfaces/conversation-state-repository.interface';
import { ConversationState } from '../../orchestration/interfaces/orchestration.types';
import { MongoConversationStateRepository } from './mongo-conversation-state.repository';
import { ConversationDocument } from './schemas/conversation.schema';

const SECRET = 'Bearer sk-super-secret';
const toolConfigs = { crm: { headers: { Authorization: SECRET } } };

function setup(existing: Record<string, unknown> | null = null) {
  const model = {
    findOne: jest.fn(() => ({
      lean: () => ({ exec: () => Promise.resolve(existing) }),
    })),
    updateOne: jest.fn(() => ({ exec: () => Promise.resolve({}) })),
    create: jest.fn(() => Promise.resolve({})),
  };
  const repo = new MongoConversationStateRepository(
    model as unknown as Model<ConversationDocument>,
  );
  return { repo, model };
}

const params: ConversationStateCreateParams = {
  callId: 'c1',
  roomName: 'r',
  toolConfigs,
};

describe('MongoConversationStateRepository secrets', () => {
  it('does not persist toolConfigs on create, but returns them on the state', async () => {
    const { repo, model } = setup();
    const state = await repo.getOrCreate(params);

    const doc = (model.create.mock.calls as unknown[][])[0][0];
    expect(doc).not.toHaveProperty('toolConfigs');
    expect(JSON.stringify(doc)).not.toContain(SECRET);
    expect(state.toolConfigs).toEqual(toolConfigs);
  });

  it('does not persist toolConfigs when merging params into an existing doc', async () => {
    const { repo, model } = setup({
      callId: 'c1',
      roomName: 'r',
      currentStep: 'listening',
      retryCount: 0,
      startedAt: 1,
      updatedAt: 1,
    });
    const state = await repo.getOrCreate(params);

    expect(JSON.stringify(model.updateOne.mock.calls)).not.toContain(SECRET);
    expect(state.toolConfigs).toEqual(toolConfigs);
  });

  it('does not persist toolConfigs on save', async () => {
    const { repo, model } = setup();
    const state = {
      callId: 'c1',
      roomName: 'r',
      dynamicVariables: {},
      transcriptHistory: [],
      llmMessages: [],
      toolCallHistory: [],
      currentStep: 'listening',
      retryCount: 0,
      toolConfigs,
      startedAt: 1,
      updatedAt: 1,
    } as ConversationState;
    await repo.save(state);

    expect(JSON.stringify(model.updateOne.mock.calls)).not.toContain(SECRET);
  });

  it('ignores a legacy toolConfigs left on a stored doc', async () => {
    const { repo } = setup({
      callId: 'c1',
      roomName: 'r',
      currentStep: 'ended',
      retryCount: 0,
      startedAt: 1,
      updatedAt: 1,
      toolConfigs,
    });
    const state = await repo.findByCallId('c1');
    expect(state?.toolConfigs).toBeUndefined();
  });
});
