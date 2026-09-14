import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  AgentRecord,
  AgentToolAssignment,
  CreateAgentInput,
  UpdateAgentInput,
  UpsertAgentToolInput,
} from '../../agents/interfaces/agent.types';
import { AgentRepository } from '../../agents/interfaces/agent-repository.interface';
import { AgentDocument, AgentEntity } from './schemas/agent.schema';
import {
  AgentToolDocument,
  AgentToolEntity,
} from './schemas/agent-tool.schema';

@Injectable()
export class MongoAgentRepository implements AgentRepository {
  constructor(
    @InjectModel(AgentEntity.name)
    private readonly agentModel: Model<AgentDocument>,
    @InjectModel(AgentToolEntity.name)
    private readonly agentToolModel: Model<AgentToolDocument>,
  ) {}

  async create(input: CreateAgentInput & { agentId: string }): Promise<AgentRecord> {
    const now = Date.now();
    const doc = await this.agentModel.create({
      agentId: input.agentId,
      ownerId: input.ownerId,
      name: input.name,
      systemPrompt: input.systemPrompt,
      greeting: input.greeting,
      defaultProviders: input.defaultProviders,
      voiceId: input.voiceId,
      voiceSpeed: input.voiceSpeed,
      language: input.language,
      disallowedTopics: input.disallowedTopics,
      interruptionSensitivity: input.interruptionSensitivity,
      phoneNumber: input.phoneNumber,
      createdAt: now,
      updatedAt: now,
    });
    return this.toAgent(doc.toObject());
  }

  async findByAgentId(
    agentId: string,
    ownerId: string,
  ): Promise<AgentRecord | null> {
    const doc = await this.agentModel
      .findOne({ agentId, ownerId })
      .lean()
      .exec();
    return doc ? this.toAgent(doc) : null;
  }

  async findByPhoneNumber(phoneNumber: string): Promise<AgentRecord | null> {
    const doc = await this.agentModel.findOne({ phoneNumber }).lean().exec();
    return doc ? this.toAgent(doc) : null;
  }

  async list(ownerId: string): Promise<AgentRecord[]> {
    const docs = await this.agentModel
      .find({ ownerId })
      .sort({ updatedAt: -1 })
      .lean()
      .exec();
    return docs.map((d) => this.toAgent(d));
  }

  async update(
    agentId: string,
    ownerId: string,
    patch: UpdateAgentInput,
  ): Promise<AgentRecord | null> {
    // null phoneNumber means "clear" — use $unset so the sparse unique index is freed.
    const { phoneNumber, ...rest } = patch;
    const updateOp: Record<string, unknown> = {
      $set: { ...rest, updatedAt: Date.now() },
    };
    if (phoneNumber === null) {
      (updateOp as { $unset?: Record<string, 1> }).$unset = { phoneNumber: 1 };
    } else if (phoneNumber !== undefined) {
      (updateOp.$set as Record<string, unknown>).phoneNumber = phoneNumber;
    }
    const updated = await this.agentModel
      .findOneAndUpdate({ agentId, ownerId }, updateOp, { new: true })
      .lean()
      .exec();
    return updated ? this.toAgent(updated) : null;
  }

  async delete(agentId: string, ownerId: string): Promise<boolean> {
    const result = await this.agentModel.deleteOne({ agentId, ownerId }).exec();
    await this.agentToolModel.deleteMany({ agentId }).exec();
    return result.deletedCount > 0;
  }

  // ownerId accepted for interface parity but not filtered here — the caller
  // (AgentsService) has already verified agent ownership via findByAgentId before
  // calling any tool method, and AgentToolEntity docs are only ever looked up by agentId.
  async listTools(
    agentId: string,
    _ownerId: string,
  ): Promise<AgentToolAssignment[]> {
    const docs = await this.agentToolModel
      .find({ agentId })
      .sort({ toolName: 1 })
      .lean()
      .exec();
    return docs.map((d) => this.toTool(d));
  }

  async upsertTools(
    agentId: string,
    _ownerId: string,
    tools: UpsertAgentToolInput[],
  ): Promise<AgentToolAssignment[]> {
    const now = Date.now();
    for (const tool of tools) {
      const existing = await this.agentToolModel
        .findOne({ agentId, toolName: tool.toolName })
        .lean()
        .exec();

      await this.agentToolModel
        .findOneAndUpdate(
          { agentId, toolName: tool.toolName },
          {
            $set: {
              enabled: tool.enabled,
              config: tool.config ?? existing?.config ?? {},
              updatedAt: now,
            },
            $setOnInsert: {
              agentId,
              toolName: tool.toolName,
              createdAt: now,
            },
          },
          { upsert: true },
        )
        .exec();
    }
    return this.listTools(agentId, _ownerId);
  }

  async findEnabledTools(
    agentId: string,
    _ownerId: string,
  ): Promise<AgentToolAssignment[]> {
    const docs = await this.agentToolModel
      .find({ agentId, enabled: true })
      .sort({ toolName: 1 })
      .lean()
      .exec();
    return docs.map((d) => this.toTool(d));
  }

  async deleteTool(
    agentId: string,
    _ownerId: string,
    toolName: string,
  ): Promise<boolean> {
    const res = await this.agentToolModel
      .deleteOne({ agentId, toolName })
      .exec();
    return res.deletedCount > 0;
  }

  private toAgent(doc: {
    agentId: string;
    ownerId: string;
    name: string;
    systemPrompt?: string;
    greeting?: string;
    defaultProviders?: AgentRecord['defaultProviders'];
    voiceId?: string;
    voiceSpeed?: number;
    language?: string;
    disallowedTopics?: string[];
    interruptionSensitivity?: number;
    phoneNumber?: string;
    createdAt: number;
    updatedAt: number;
  }): AgentRecord {
    return {
      agentId: doc.agentId,
      ownerId: doc.ownerId,
      name: doc.name,
      systemPrompt: doc.systemPrompt,
      greeting: doc.greeting,
      defaultProviders: doc.defaultProviders,
      voiceId: doc.voiceId,
      voiceSpeed: doc.voiceSpeed,
      language: doc.language,
      disallowedTopics: doc.disallowedTopics,
      interruptionSensitivity: doc.interruptionSensitivity,
      phoneNumber: doc.phoneNumber,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  private toTool(doc: {
    agentId: string;
    toolName: string;
    enabled: boolean;
    config?: Record<string, unknown>;
    createdAt: number;
    updatedAt: number;
  }): AgentToolAssignment {
    return {
      agentId: doc.agentId,
      toolName: doc.toolName,
      enabled: doc.enabled,
      config: { ...(doc.config ?? {}) },
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }
}
