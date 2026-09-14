import { Injectable } from '@nestjs/common';
import {
  AgentRecord,
  AgentToolAssignment,
  CreateAgentInput,
  UpdateAgentInput,
  UpsertAgentToolInput,
} from '../../agents/interfaces/agent.types';
import { AgentRepository } from '../../agents/interfaces/agent-repository.interface';

@Injectable()
export class InMemoryAgentRepository implements AgentRepository {
  private readonly agents = new Map<string, AgentRecord>();
  private readonly tools = new Map<string, AgentToolAssignment>();

  private toolKey(agentId: string, toolName: string): string {
    return `${agentId}::${toolName}`;
  }

  async create(input: CreateAgentInput & { agentId: string }): Promise<AgentRecord> {
    const now = Date.now();
    const record: AgentRecord = {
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
    };
    this.agents.set(input.agentId, record);
    return { ...record };
  }

  async findByAgentId(
    agentId: string,
    ownerId: string,
  ): Promise<AgentRecord | null> {
    const record = this.agents.get(agentId);
    return record && record.ownerId === ownerId ? { ...record } : null;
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
    patch: UpdateAgentInput,
  ): Promise<AgentRecord | null> {
    const existing = this.agents.get(agentId);
    if (!existing || existing.ownerId !== ownerId) return null;
    // null phoneNumber means "clear" — store as undefined so AgentRecord stays consistent
    const safePatch: Partial<AgentRecord> = {
      ...patch,
      phoneNumber: patch.phoneNumber === null ? undefined : patch.phoneNumber,
    };
    const updated: AgentRecord = {
      ...existing,
      ...safePatch,
      agentId: existing.agentId,
      createdAt: existing.createdAt,
      updatedAt: Date.now(),
    };
    this.agents.set(agentId, updated);
    return { ...updated };
  }

  async delete(agentId: string, ownerId: string): Promise<boolean> {
    const existing = this.agents.get(agentId);
    if (!existing || existing.ownerId !== ownerId) return false;
    const existed = this.agents.delete(agentId);
    for (const key of Array.from(this.tools.keys())) {
      if (key.startsWith(`${agentId}::`)) {
        this.tools.delete(key);
      }
    }
    return existed;
  }

  // ownerId accepted for interface parity but not filtered here — the caller
  // (AgentsService) has already verified agent ownership via findByAgentId.
  async listTools(
    agentId: string,
    _ownerId: string,
  ): Promise<AgentToolAssignment[]> {
    return Array.from(this.tools.values())
      .filter((t) => t.agentId === agentId)
      .map((t) => ({ ...t, config: { ...t.config } }))
      .sort((a, b) => a.toolName.localeCompare(b.toolName));
  }

  async upsertTools(
    agentId: string,
    _ownerId: string,
    tools: UpsertAgentToolInput[],
  ): Promise<AgentToolAssignment[]> {
    const now = Date.now();
    for (const tool of tools) {
      const key = this.toolKey(agentId, tool.toolName);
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
    return this.listTools(agentId, _ownerId);
  }

  async findEnabledTools(
    agentId: string,
    _ownerId: string,
  ): Promise<AgentToolAssignment[]> {
    return (await this.listTools(agentId, _ownerId)).filter((t) => t.enabled);
  }

  async deleteTool(
    agentId: string,
    _ownerId: string,
    toolName: string,
  ): Promise<boolean> {
    return this.tools.delete(this.toolKey(agentId, toolName));
  }
}
