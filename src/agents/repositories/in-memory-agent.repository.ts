import { Injectable } from '@nestjs/common';
import {
  AgentRecord,
  AgentToolAssignment,
  CreateAgentInput,
  UpdateAgentInput,
  UpsertAgentToolInput,
} from '../../agents/interfaces/agent.types';
import { AgentRepository } from '../../agents/interfaces/agent-repository.interface';
import { normalizeStoredVoice } from '../../tts/voice-catalog';
import { VoiceConfig } from '../../common/types/voice-config.types';

@Injectable()
export class InMemoryAgentRepository implements AgentRepository {
  private readonly agents = new Map<string, AgentRecord>();
  private readonly tools = new Map<string, AgentToolAssignment>();

  // Both maps are keyed by owner first: agentId is unique per owner, not
  // globally, so keying on agentId alone let one owner's create overwrite
  // another's agent (and their tool assignments) outright.
  private agentKey(agentId: string, ownerId: string): string {
    return `${ownerId}::${agentId}`;
  }

  private toolKey(agentId: string, ownerId: string, toolName: string): string {
    return `${ownerId}::${agentId}::${toolName}`;
  }

  async create(
    input: CreateAgentInput & { agentId: string; voice?: VoiceConfig },
  ): Promise<AgentRecord> {
    const now = Date.now();
    const record: AgentRecord = {
      agentId: input.agentId,
      ownerId: input.ownerId,
      name: input.name,
      systemPrompt: input.systemPrompt,
      greeting: input.greeting,
      defaultProviders: input.defaultProviders,
      voice: normalizeStoredVoice(input, input.language),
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
    };
    this.agents.set(this.agentKey(input.agentId, input.ownerId), record);
    return { ...record };
  }

  async findByAgentId(
    agentId: string,
    ownerId: string,
  ): Promise<AgentRecord | null> {
    const record = this.agents.get(this.agentKey(agentId, ownerId));
    return record ? { ...record } : null;
  }

  async findByPhoneNumber(phoneNumber: string): Promise<AgentRecord | null> {
    for (const agent of this.agents.values()) {
      if (agent.phoneNumber === phoneNumber) return { ...agent };
    }
    return null;
  }

  async list(ownerId: string): Promise<AgentRecord[]> {
    return Array.from(this.agents.values())
      .filter((a) => a.ownerId === ownerId)
      .map((a) => ({ ...a }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async update(
    agentId: string,
    ownerId: string,
    patch: UpdateAgentInput & { voice?: VoiceConfig },
  ): Promise<AgentRecord | null> {
    const existing = this.agents.get(this.agentKey(agentId, ownerId));
    if (!existing) return null;
    // null phoneNumber means "clear" — store as undefined so AgentRecord stays consistent.
    // voiceId/voiceSpeed are dropped: AgentsService already folded them into `voice`.
    const { voiceId: _voiceId, voiceSpeed: _voiceSpeed, ...rest } = patch;
    const safePatch: Partial<AgentRecord> = {
      ...rest,
      phoneNumber: patch.phoneNumber === null ? undefined : patch.phoneNumber,
    };
    const updated: AgentRecord = {
      ...existing,
      ...safePatch,
      agentId: existing.agentId,
      createdAt: existing.createdAt,
      updatedAt: Date.now(),
    };
    this.agents.set(this.agentKey(agentId, ownerId), updated);
    return { ...updated };
  }

  async delete(agentId: string, ownerId: string): Promise<boolean> {
    const existing = this.agents.get(this.agentKey(agentId, ownerId));
    if (!existing) return false;
    const existed = this.agents.delete(this.agentKey(agentId, ownerId));
    const prefix = `${ownerId}::${agentId}::`;
    for (const key of Array.from(this.tools.keys())) {
      if (key.startsWith(prefix)) {
        this.tools.delete(key);
      }
    }
    return existed;
  }

  // Owner-scoped, matching the Mongo repository. Keys include ownerId because
  // agentId is only unique within an owner now.
  async listTools(
    agentId: string,
    ownerId: string,
  ): Promise<AgentToolAssignment[]> {
    const prefix = `${ownerId}::${agentId}::`;
    return Array.from(this.tools.entries())
      .filter(([key]) => key.startsWith(prefix))
      .map(([, t]) => ({ ...t, config: { ...t.config } }))
      .sort((a, b) => a.toolName.localeCompare(b.toolName));
  }

  async upsertTools(
    agentId: string,
    ownerId: string,
    tools: UpsertAgentToolInput[],
  ): Promise<AgentToolAssignment[]> {
    const now = Date.now();
    for (const tool of tools) {
      const key = this.toolKey(agentId, ownerId, tool.toolName);
      const existing = this.tools.get(key);
      const assignment: AgentToolAssignment = {
        agentId,
        toolName: tool.toolName,
        enabled: tool.enabled,
        config: { ...(tool.config ?? existing?.config ?? {}) },
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      this.tools.set(key, assignment);
    }
    return this.listTools(agentId, ownerId);
  }

  async findEnabledTools(
    agentId: string,
    ownerId: string,
  ): Promise<AgentToolAssignment[]> {
    return (await this.listTools(agentId, ownerId)).filter((t) => t.enabled);
  }

  async deleteTool(
    agentId: string,
    ownerId: string,
    toolName: string,
  ): Promise<boolean> {
    return this.tools.delete(this.toolKey(agentId, ownerId, toolName));
  }
}
