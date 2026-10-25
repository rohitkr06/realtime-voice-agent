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
import { VoiceConfig } from '../../common/types/voice-config.types';
import {
  REPLY_LENGTHS,
  RESPONSIVENESS_LEVELS,
  type ReplyLength,
  type Responsiveness,
} from '../../common/types/voice-agent.types';
import type { AnalysisField } from '../../common/types/call-log.types';

/** Stored as a plain string; anything unexpected reads as unset (medium). */
function asReplyLength(value: string | undefined): ReplyLength | undefined {
  return (REPLY_LENGTHS as readonly string[]).includes(value ?? '')
    ? (value as ReplyLength)
    : undefined;
}

/** Same for responsiveness: unexpected reads as unset (normal). */
function asResponsiveness(value: string | undefined): Responsiveness | undefined {
  return (RESPONSIVENESS_LEVELS as readonly string[]).includes(value ?? '')
    ? (value as Responsiveness)
    : undefined;
}
import { normalizeStoredVoice } from '../../tts/voice-catalog';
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

  async create(
    input: CreateAgentInput & { agentId: string; voice?: VoiceConfig },
  ): Promise<AgentRecord> {
    const now = Date.now();
    const doc = await this.agentModel.create({
      agentId: input.agentId,
      ownerId: input.ownerId,
      name: input.name,
      systemPrompt: input.systemPrompt,
      greeting: input.greeting,
      defaultProviders: input.defaultProviders,
      voice: input.voice,
      language: input.language,
      disallowedTopics: input.disallowedTopics,
      variableDefaults: input.variableDefaults,
      interruptionSensitivity: input.interruptionSensitivity,
      matureContent: input.matureContent,
      llmTemperature: input.llmTemperature,
      sttKeywords: input.sttKeywords,
      sttModel: input.sttModel,
      llmModel: input.llmModel,
      replyLength: input.replyLength,
      maxCallMinutes: input.maxCallMinutes,
      idleReminderSeconds: input.idleReminderSeconds,
      idleHangupSeconds: input.idleHangupSeconds,
      idleReminderText: input.idleReminderText,
      idleHangupText: input.idleHangupText,
      analysisFields: input.analysisFields,
      responsiveness: input.responsiveness,
      recordingEnabled: input.recordingEnabled,
      knowledgeBaseIds: input.knowledgeBaseIds,
      webhookUrl: input.webhookUrl,
      webhookSecret: input.webhookSecret,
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
    patch: UpdateAgentInput & { voice?: VoiceConfig },
  ): Promise<AgentRecord | null> {
    // null phoneNumber means "clear" — use $unset so the sparse unique index is freed.
    // voiceId/voiceSpeed are dropped: AgentsService has already folded them
    // into `voice`, and writing them back would resurrect the legacy shape.
    const { phoneNumber, voiceId: _voiceId, voiceSpeed: _voiceSpeed, ...rest } = patch;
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
    // Owner-scoped: agentId is only unique within an owner now, so an
    // unscoped deleteMany would delete another tenant's tool assignments for
    // an agent that happens to share the slug.
    await this.agentToolModel.deleteMany({ agentId, ownerId }).exec();
    return result.deletedCount > 0;
  }

  // Every tool query below filters on ownerId. It previously did not — safe
  // only while agentId was globally unique, which it no longer is. The
  // service still verifies agent ownership first; this is defence in depth
  // at the layer that actually touches the data.
  async listTools(
    agentId: string,
    ownerId: string,
  ): Promise<AgentToolAssignment[]> {
    const docs = await this.agentToolModel
      .find({ agentId, ownerId })
      .sort({ toolName: 1 })
      .lean()
      .exec();
    return docs.map((d) => this.toTool(d));
  }

  async upsertTools(
    agentId: string,
    ownerId: string,
    tools: UpsertAgentToolInput[],
  ): Promise<AgentToolAssignment[]> {
    const now = Date.now();
    for (const tool of tools) {
      const existing = await this.agentToolModel
        .findOne({ agentId, ownerId, toolName: tool.toolName })
        .lean()
        .exec();

      await this.agentToolModel
        .findOneAndUpdate(
          { agentId, ownerId, toolName: tool.toolName },
          {
            $set: {
              enabled: tool.enabled,
              config: tool.config ?? existing?.config ?? {},
              updatedAt: now,
            },
            $setOnInsert: {
              agentId,
              ownerId,
              toolName: tool.toolName,
              createdAt: now,
            },
          },
          { upsert: true },
        )
        .exec();
    }
    return this.listTools(agentId, ownerId);
  }

  async findEnabledTools(
    agentId: string,
    ownerId: string,
  ): Promise<AgentToolAssignment[]> {
    const docs = await this.agentToolModel
      .find({ agentId, ownerId, enabled: true })
      .sort({ toolName: 1 })
      .lean()
      .exec();
    return docs.map((d) => this.toTool(d));
  }

  async deleteTool(
    agentId: string,
    ownerId: string,
    toolName: string,
  ): Promise<boolean> {
    const res = await this.agentToolModel
      .deleteOne({ agentId, ownerId, toolName })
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
    voice?: VoiceConfig;
    voiceId?: string;
    voiceSpeed?: number;
    language?: string;
    disallowedTopics?: string[];
    variableDefaults?: Record<string, string>;
    interruptionSensitivity?: number;
    matureContent?: boolean;
    llmTemperature?: number | null;
    sttKeywords?: string[];
    sttModel?: string;
    llmModel?: string;
    replyLength?: string;
    maxCallMinutes?: number | null;
    idleReminderSeconds?: number | null;
    idleHangupSeconds?: number | null;
    idleReminderText?: string;
    idleHangupText?: string;
    analysisFields?: AnalysisField[];
    responsiveness?: string;
    recordingEnabled?: boolean;
    knowledgeBaseIds?: string[];
    webhookUrl?: string;
    webhookSecret?: string;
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
      voice: normalizeStoredVoice(doc, doc.language),
      language: doc.language,
      disallowedTopics: doc.disallowedTopics,
      variableDefaults: doc.variableDefaults,
      interruptionSensitivity: doc.interruptionSensitivity,
      matureContent: doc.matureContent,
      llmTemperature: doc.llmTemperature,
      sttKeywords: doc.sttKeywords,
      sttModel: doc.sttModel,
      llmModel: doc.llmModel,
      replyLength: asReplyLength(doc.replyLength),
      maxCallMinutes: doc.maxCallMinutes,
      idleReminderSeconds: doc.idleReminderSeconds,
      idleHangupSeconds: doc.idleHangupSeconds,
      idleReminderText: doc.idleReminderText,
      idleHangupText: doc.idleHangupText,
      analysisFields: doc.analysisFields,
      responsiveness: asResponsiveness(doc.responsiveness),
      recordingEnabled: doc.recordingEnabled,
      knowledgeBaseIds: doc.knowledgeBaseIds,
      webhookUrl: doc.webhookUrl,
      webhookSecret: doc.webhookSecret,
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
