import {
  AgentRecord,
  AgentToolAssignment,
  CreateAgentInput,
  UpdateAgentInput,
  UpsertAgentToolInput,
} from './agent.types';
import { VoiceConfig } from '../../common/types/voice-config.types';

export const AGENT_REPOSITORY = Symbol('AGENT_REPOSITORY');

/**
 * AgentsService reconciles `voice` against the voice catalog before it reaches
 * a repository, so persistence always sees a complete config — never the
 * partial one the API accepts.
 */
type ReconciledVoice = { voice?: VoiceConfig };

export interface AgentRepository {
  /** `agentId` is always resolved by the time the service calls this — either
   *  passed explicitly or generated from the name — so this narrows the
   *  service-facing `CreateAgentInput.agentId?` back to required. */
  create(
    input: CreateAgentInput & { agentId: string } & ReconciledVoice,
  ): Promise<AgentRecord>;
  findByAgentId(agentId: string, ownerId: string): Promise<AgentRecord | null>;
  findByPhoneNumber(phoneNumber: string): Promise<AgentRecord | null>;
  list(ownerId: string): Promise<AgentRecord[]>;
  update(
    agentId: string,
    ownerId: string,
    patch: UpdateAgentInput & ReconciledVoice,
  ): Promise<AgentRecord | null>;
  delete(agentId: string, ownerId: string): Promise<boolean>;

  listTools(agentId: string, ownerId: string): Promise<AgentToolAssignment[]>;
  upsertTools(
    agentId: string,
    ownerId: string,
    tools: UpsertAgentToolInput[],
  ): Promise<AgentToolAssignment[]>;
  findEnabledTools(
    agentId: string,
    ownerId: string,
  ): Promise<AgentToolAssignment[]>;
  /** Remove a single tool assignment. Returns true if one was deleted. */
  deleteTool(agentId: string, ownerId: string, toolName: string): Promise<boolean>;
}
