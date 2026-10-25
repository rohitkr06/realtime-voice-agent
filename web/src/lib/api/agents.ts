import { z } from 'zod';

export const catalogueToolSchema = z.object({
  name: z.string(),
  displayName: z.string(),
  description: z.string(),
  category: z.string(),
  configSchema: z.record(z.string(), z.unknown()),
  defaultConfig: z.record(z.string(), z.unknown()),
  requiredEnv: z.array(z.string()),
  assignable: z.boolean(),
});

export const agentEngineSchema = z.enum(['pipeline']);
export type AgentEngine = z.infer<typeof agentEngineSchema>;

/**
 * Provider, voice, model and tuning as one unit. A voice id is only meaningful
 * inside its provider, so the two are never stored or sent apart.
 */
export const voiceConfigSchema = z.object({
  provider: z.string(),
  voiceId: z.string(),
  model: z.string().optional(),
  speed: z.number().optional(),
  options: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])).optional(),
});
export type VoiceConfig = z.infer<typeof voiceConfigSchema>;

/** A custom post-call field the agent extracts from every call. */
export const analysisFieldSchema = z.object({
  name: z.string(),
  description: z.string(),
  type: z.enum(['text', 'boolean', 'number', 'choice']),
  options: z.array(z.string()).optional(),
});
export type AnalysisField = z.infer<typeof analysisFieldSchema>;

export const agentSchema = z.object({
  agentId: z.string(),
  name: z.string(),
  engine: agentEngineSchema.nullish().transform((v) => v ?? 'pipeline'),
  systemPrompt: z.string().optional(),
  greeting: z.string().optional(),
  defaultProviders: z
    .object({
      stt: z.string().nullish().transform((v) => v ?? undefined),
      llm: z.string().nullish().transform((v) => v ?? undefined),
      tts: z.string().nullish().transform((v) => v ?? undefined),
    })
    .optional(),
  voice: voiceConfigSchema.optional(),
  language: z.string().optional(),
  phoneNumber: z.string().optional(),
  disallowedTopics: z.array(z.string()).optional(),
  variableDefaults: z.record(z.string()).optional(),
  interruptionSensitivity: z.number().optional(),
  matureContent: z.boolean().optional(),
  llmTemperature: z.number().nullish(),
  sttKeywords: z.array(z.string()).optional(),
  sttModel: z.string().optional(),
  llmModel: z.string().optional(),
  replyLength: z.enum(['short', 'medium', 'long']).optional(),
  maxCallMinutes: z.number().nullish(),
  idleReminderSeconds: z.number().nullish(),
  idleHangupSeconds: z.number().nullish(),
  idleReminderText: z.string().optional(),
  idleHangupText: z.string().optional(),
  analysisFields: z.array(analysisFieldSchema).optional(),
  responsiveness: z.enum(['patient', 'normal', 'snappy']).optional(),
  recordingEnabled: z.boolean().optional(),
  knowledgeBaseIds: z.array(z.string()).optional(),
  webhookUrl: z.string().optional(),
  /** Signs webhook bodies; issued by the server once a URL is set. */
  webhookSecret: z.string().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

export const agentToolAssignmentSchema = z.object({
  agentId: z.string(),
  toolName: z.string(),
  enabled: z.boolean(),
  config: z.record(z.string(), z.unknown()),
  createdAt: z.number(),
  updatedAt: z.number(),
});

export type CatalogueTool = z.infer<typeof catalogueToolSchema>;
export type Agent = z.infer<typeof agentSchema>;
export type AgentToolAssignment = z.infer<typeof agentToolAssignmentSchema>;

export async function fetchCatalogue(): Promise<CatalogueTool[]> {
  const res = await fetch('/api/tools/catalogue');
  if (!res.ok) throw new Error('Failed to load tool catalogue');
  const data = (await res.json()) as { tools?: unknown };
  return z.array(catalogueToolSchema).parse(data.tools ?? []);
}

/**
 * Provider/voice/language metadata. The server owns this list — the UI used to
 * keep its own copy in features/agents/providers.ts, which drifted from the
 * backend every time a provider changed.
 */
/** STT / LLM registry entry. Registry fields are optional so an older backend still parses. */
const stageProviderSchema = z.object({
  id: z.string(),
  label: z.string(),
  note: z.string(),
  requiresKey: z.boolean().optional(),
  latencyMs: z.number().optional(),
  pricePerMin: z.number().nullable().optional(),
  streaming: z.boolean().optional(),
  keyProvider: z.string().optional(),
  models: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        languages: z.array(z.string()).optional(),
        /** STT: this model's price when it differs from the provider's. */
        pricePerMin: z.number().nullable().optional(),
        /** STT: languages billed at another rate (Hinglish). */
        pricePerMinByLanguage: z.record(z.string(), z.number().nullable()).optional(),
        /** LLM: per-1k-prompt-token part of this model's price. */
        promptPricePerMinPer1kTokens: z.number().nullable().optional(),
        /** Never run on the platform's keys: needs the account's own key. */
        ownKeyOnly: z.boolean().optional(),
      }),
    )
    .optional(),
  /** LLM: added to pricePerMin per 1,000 system-prompt tokens. */
  promptPricePerMinPer1kTokens: z.number().nullable().optional(),
  /** null = language-agnostic (LLM); ['*'] = any language. */
  languages: z.array(z.string()).nullable().optional(),
  /** Which per-agent knobs this provider honours; the Voice tab only shows those. */
  capabilities: z
    .object({ temperature: z.boolean().optional(), keywords: z.boolean().optional() })
    .optional(),
});

export const voiceCatalogSchema = z.object({
  tts: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      note: z.string(),
      requiresKey: z.boolean(),
      defaultModel: z.string(),
      models: z.array(
        z.object({
          id: z.string(),
          label: z.string(),
          languages: z.array(z.string()),
          voices: z.array(
            z.object({
              id: z.string(),
              label: z.string(),
              gender: z.enum(['male', 'female', 'neutral']).optional(),
              languages: z.array(z.string()).optional(),
            }),
          ),
        }),
      ),
      latencyMs: z.number().optional(),
      pricePerMin: z.number().nullable().optional(),
      streaming: z.boolean().optional(),
      keyProvider: z.string().optional(),
      speedRange: z.object({ min: z.number(), max: z.number() }).nullable(),
      options: z.array(z.record(z.string(), z.unknown())),
      allowCustomVoiceId: z.boolean(),
    }),
  ),
  stt: z.array(stageProviderSchema),
  llm: z.array(stageProviderSchema),
  /** One row per account key (Settings → API keys). Optional so an older backend still parses. */
  keyProviders: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        mono: z.string(),
        stages: z.array(z.enum(['STT', 'LLM', 'TTS'])),
        consoleUrl: z.string().nullable(),
        keyPlaceholder: z.string(),
      }),
    )
    .optional(),
  languages: z.array(z.object({ id: z.string(), label: z.string() })),
  defaults: z.object({
    stt: z.string(),
    llm: z.string(),
    tts: z.string(),
    language: z.string(),
  }),
});

export type VoiceCatalog = z.infer<typeof voiceCatalogSchema>;
export type TtsProviderEntry = VoiceCatalog['tts'][number];
export type TtsModelEntry = TtsProviderEntry['models'][number];
export type StageProviderEntry = VoiceCatalog['stt'][number];
export type KeyProviderEntry = NonNullable<VoiceCatalog['keyProviders']>[number];

export async function fetchVoiceCatalog(): Promise<VoiceCatalog> {
  const res = await fetch('/api/voice-catalog');
  if (!res.ok) throw new Error('Failed to load voice catalogue');
  return voiceCatalogSchema.parse(await res.json());
}

const liveVoicesSchema = z.object({
  voices: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      gender: z.enum(['male', 'female', 'neutral']).optional(),
    }),
  ),
  error: z.string().optional(),
});

/** The account's Cartesia library, listed live with its own key. */
export async function fetchCartesiaVoices(
  language?: string,
): Promise<z.infer<typeof liveVoicesSchema>> {
  const query = language ? `?language=${encodeURIComponent(language)}` : '';
  const res = await fetch(`/api/voice-catalog/cartesia/voices${query}`);
  if (!res.ok) throw new Error('Failed to load Cartesia voices');
  return liveVoicesSchema.parse(await res.json());
}

const freeModelsSchema = z.object({
  models: z.array(
    z.object({ id: z.string(), label: z.string(), contextLength: z.number().optional() }),
  ),
  error: z.string().optional(),
});

export type OpenRouterFreeModel = z.infer<typeof freeModelsSchema>['models'][number];

/** OpenRouter's free, tool-capable models, most used first (listed live by the API). */
export async function fetchOpenRouterFreeModels(): Promise<z.infer<typeof freeModelsSchema>> {
  const res = await fetch('/api/voice-catalog/openrouter/free-models');
  if (!res.ok) throw new Error('Failed to load OpenRouter models');
  return freeModelsSchema.parse(await res.json());
}

const groqModelsSchema = z.object({
  available: z.array(z.string()).nullable(),
  error: z.string().optional(),
});

/** Groq model ids this account's key can run; `available: null` when unknown. */
export async function fetchGroqModels(): Promise<z.infer<typeof groqModelsSchema>> {
  const res = await fetch('/api/voice-catalog/groq/models');
  if (!res.ok) throw new Error('Failed to check Groq models');
  return groqModelsSchema.parse(await res.json());
}

/** Speak `text` (or a server sample) with an unsaved voice config. Resolves to a playable blob. */
export async function previewVoice(
  voice: VoiceConfig,
  language?: string,
  text?: string,
): Promise<Blob> {
  const res = await fetch('/api/voice-preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ voice, language, text }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { message?: string | string[] } | null;
    const message = Array.isArray(err?.message) ? err.message.join(', ') : err?.message;
    throw new Error(message ?? 'Preview failed');
  }
  return res.blob();
}

export async function fetchAgents(): Promise<Agent[]> {
  const res = await fetch('/api/agents');
  if (!res.ok) throw new Error('Failed to load agents');
  return z.array(agentSchema).parse(await res.json());
}

export async function createAgent(body: {
  name: string;
  systemPrompt?: string;
}): Promise<Agent> {
  const res = await fetch('/api/agents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { message?: string | string[] } | null;
    const message = Array.isArray(err?.message)
      ? err.message.join(', ')
      : err?.message ?? 'Failed to create agent';
    throw new Error(message);
  }
  return agentSchema.parse(await res.json());
}

export async function fetchAgent(agentId: string): Promise<Agent> {
  const res = await fetch(`/api/agents/${encodeURIComponent(agentId)}`);
  if (!res.ok) throw new Error('Agent not found');
  return agentSchema.parse(await res.json());
}

export async function updateAgent(
  agentId: string,
  body: {
    name?: string;
    systemPrompt?: string;
    greeting?: string;
    defaultProviders?: { stt?: string; llm?: string };
    voice?: VoiceConfig;
    language?: string;
    /** Pass null to explicitly clear a previously set phone number. */
    phoneNumber?: string | null;
    disallowedTopics?: string[];
    /** Replaces the whole map; `{}` clears every default. */
    variableDefaults?: Record<string, string>;
    interruptionSensitivity?: number;
    matureContent?: boolean;
    /** null clears back to the provider default. */
    llmTemperature?: number | null;
    sttKeywords?: string[];
    sttModel?: string;
    /** '' = the provider's default model. */
    llmModel?: string;
    replyLength?: 'short' | 'medium' | 'long';
    /** null clears back to the global call cap. */
    maxCallMinutes?: number | null;
    /** Silence handling, seconds: null = default, 0 = off. */
    idleReminderSeconds?: number | null;
    idleHangupSeconds?: number | null;
    /** '' = the default line in the agent's language. */
    idleReminderText?: string;
    idleHangupText?: string;
    /** Replaces the whole list; [] clears it. */
    analysisFields?: AnalysisField[];
    responsiveness?: 'patient' | 'normal' | 'snappy';
    recordingEnabled?: boolean;
    /** Replaces the whole list; [] detaches every knowledge base. */
    knowledgeBaseIds?: string[];
    /** '' turns webhooks off. */
    webhookUrl?: string;
    /** Issue a new signing secret (the old one stops verifying). */
    rotateWebhookSecret?: boolean;
  },
): Promise<Agent> {
  const res = await fetch(`/api/agents/${encodeURIComponent(agentId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error('Failed to update agent');
  return agentSchema.parse(await res.json());
}

export async function deleteAgent(agentId: string): Promise<void> {
  const res = await fetch(`/api/agents/${encodeURIComponent(agentId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error('Failed to delete agent');
}

export async function fetchAgentTools(
  agentId: string,
): Promise<AgentToolAssignment[]> {
  const res = await fetch(`/api/agents/${encodeURIComponent(agentId)}/tools`);
  if (!res.ok) throw new Error('Failed to load agent tools');
  return z.array(agentToolAssignmentSchema).parse(await res.json());
}

export async function saveAgentTools(
  agentId: string,
  tools: Array<{
    toolName: string;
    enabled: boolean;
    config: Record<string, unknown>;
  }>,
): Promise<AgentToolAssignment[]> {
  const res = await fetch(`/api/agents/${encodeURIComponent(agentId)}/tools`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tools }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { message?: string | string[] } | null;
    const message = Array.isArray(err?.message)
      ? err.message.join(', ')
      : err?.message ?? 'Failed to save tools';
    throw new Error(message);
  }
  return z.array(agentToolAssignmentSchema).parse(await res.json());
}

export async function testAgentTool(
  agentId: string,
  toolName: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const res = await fetch(
    `/api/agents/${encodeURIComponent(agentId)}/tools/${encodeURIComponent(toolName)}/test`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ args }),
    },
  );
  if (!res.ok) throw new Error('Tool test failed');
  return res.json();
}

// ─── Custom (HTTP) tools ────────────────────────────────────────────────────────

/** Marker + mask shared with the backend so the UI can detect/preserve secrets. */
export const CUSTOM_TOOL_KIND = 'custom_http';
export const SECRET_MASK = '••••••••';

export type CustomToolHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** The full definition of a user-configured HTTP tool (stored as tool config). */
export interface CustomToolDefinition {
  kind: typeof CUSTOM_TOOL_KIND;
  description: string;
  method: CustomToolHttpMethod;
  url: string;
  headers?: Record<string, string>;
  queryParams?: Record<string, string>;
  bodyTemplate?: unknown;
  inputSchema?: Record<string, unknown>;
  timeoutMs?: number;
  responseMapping?: Record<string, string>;
  resultInstruction?: string;
  speakDuringExecution?: boolean;
  executionMessage?: string;
}

export function isCustomToolConfig(
  config: Record<string, unknown> | undefined,
): config is CustomToolDefinition & Record<string, unknown> {
  return !!config && config.kind === CUSTOM_TOOL_KIND && typeof config.url === 'string';
}

/** Test a definition before assigning it. Returns { success, output? , error? }. */
export async function testCustomTool(
  definition: CustomToolDefinition,
  args: Record<string, unknown>,
): Promise<{ success: boolean; output?: unknown; error?: string }> {
  const res = await fetch('/api/agents/tools/custom/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ definition, args }),
  });
  return res.json() as Promise<{ success: boolean; output?: unknown; error?: string }>;
}

/** Delete a single tool assignment (built-in or custom) from an agent. */
export async function deleteAgentTool(agentId: string, toolName: string): Promise<void> {
  const res = await fetch(
    `/api/agents/${encodeURIComponent(agentId)}/tools/${encodeURIComponent(toolName)}`,
    { method: 'DELETE' },
  );
  if (!res.ok) throw new Error('Failed to delete tool');
}
