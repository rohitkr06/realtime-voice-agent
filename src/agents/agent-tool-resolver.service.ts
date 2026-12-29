import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AgentConfig } from '../common/types/voice-agent.types';
import { AgentsService } from './agents.service';
import { ResolvedAgentSessionConfig } from './interfaces/agent.types';

/**
 * Merges Mongo agent definition + enabled tool assignments into a session AgentConfig.
 * Request overrides may further restrict tools, never expand beyond assigned+enabled.
 */
@Injectable()
export class AgentToolResolverService {
  constructor(
    private readonly agentsService: AgentsService,
    private readonly configService: ConfigService,
  ) {}

  async resolve(
    partial: AgentConfig | undefined,
    ownerId: string,
  ): Promise<AgentConfig & { toolConfigs?: Record<string, Record<string, unknown>> }> {
    if (!partial?.agentId) {
      // Legacy / ad-hoc sessions without an agent profile:
      // - explicit enabledTools (including []) are honored
      // - omitted enabledTools keeps undefined (registry may list all for POC)
      // ownerId is unused on this path — no agent lookup happens.
      // Mature mode needs an owner-configured agent; it is never ad-hoc.
      return { ...partial, matureContent: false };
    }

    const resolved: ResolvedAgentSessionConfig =
      await this.agentsService.resolveForSession(partial.agentId, ownerId);

    let enabledTools = [...resolved.enabledTools];
    if (partial.enabledTools !== undefined) {
      const requested = new Set(partial.enabledTools);
      enabledTools = enabledTools.filter((name) => requested.has(name));
    }

    const toolConfigs: Record<string, Record<string, unknown>> = {};
    for (const name of enabledTools) {
      toolConfigs[name] = resolved.toolConfigs[name] ?? {};
    }

    return {
      ...partial,
      agentId: resolved.agentId,
      agentName: resolved.name,
      systemPrompt: partial.systemPrompt ?? resolved.systemPrompt,
      greeting: partial.greeting ?? resolved.greeting,
      sttProvider: partial.sttProvider ?? resolved.sttProvider,
      llmProvider: partial.llmProvider ?? resolved.llmProvider,
      // Replaced whole, never merged field-by-field: a caller-supplied voice
      // object is self-consistent, and mixing half of it with half of the
      // agent's would recreate the provider/voice mismatch this type prevents.
      voice: partial.voice ?? resolved.voice,
      language: partial.language ?? resolved.language,
      disallowedTopics: partial.disallowedTopics ?? resolved.disallowedTopics,
      // Server-side only: never taken from the request, whose per-call values
      // travel in `dynamicVariables` and win over these at session start.
      variableDefaults: resolved.variableDefaults,
      interruptionSensitivity:
        partial.interruptionSensitivity ?? resolved.interruptionSensitivity,
      // Owner's setting only: a per-call override must never switch it on.
      // The server-wide switch wins over it: callers' ages aren't verified
      // (KNOWN_ISSUES X7), so a public deployment leaves it off.
      matureContent:
        this.configService.get<boolean>('safety.matureContentEnabled') ===
          true && resolved.matureContent === true,
      // Server-side only, like matureContent: never taken from the request.
      llmTemperature: resolved.llmTemperature,
      sttKeywords: resolved.sttKeywords,
      sttModel: resolved.sttModel,
      // Owner settings, like llmTemperature: never taken from the request (a
      // per-call model or call length would sidestep cost and free-call caps).
      llmModel: resolved.llmModel,
      replyLength: resolved.replyLength,
      maxCallMinutes: resolved.maxCallMinutes ?? undefined,
      // Silence handling: an idle call bills whoever's keys it runs on.
      idleReminderSeconds: resolved.idleReminderSeconds ?? undefined,
      idleHangupSeconds: resolved.idleHangupSeconds ?? undefined,
      idleReminderText: resolved.idleReminderText,
      idleHangupText: resolved.idleHangupText,
      analysisFields: resolved.analysisFields,
      responsiveness: resolved.responsiveness,
      // Owner's privacy setting: a per-call request can't turn recording back on.
      recordingEnabled: resolved.recordingEnabled,
      // What the agent may read from is the owner's choice too.
      knowledgeBaseIds: resolved.knowledgeBaseIds,
      // Where call data goes is the owner's choice, never a per-call override.
      webhookUrl: resolved.webhookUrl,
      webhookSecret: resolved.webhookSecret,
      enabledTools,
      toolConfigs,
    };
  }
}
