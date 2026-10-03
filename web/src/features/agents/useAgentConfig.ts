'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  deleteAgentTool,
  fetchAgent,
  fetchAgentTools,
  fetchCatalogue,
  isCustomToolConfig,
  saveAgentTools,
  testAgentTool,
  testCustomTool,
  updateAgent,
  type Agent,
  type AgentEngine,
  type AgentToolAssignment,
  type AnalysisField,
  type CatalogueTool,
  type CustomToolDefinition,
  type VoiceCatalog,
  type VoiceConfig,
} from '@/lib/api/agents';
import { reconcileDraftVoice, useVoiceCatalog } from './voice-catalog';

export interface ToolDraft {
  enabled: boolean;
  config: Record<string, unknown>;
}

/** A user-configured HTTP tool assigned to this agent. */
export interface CustomToolEntry {
  toolName: string;
  enabled: boolean;
  def: CustomToolDefinition;
}

export interface AgentDraft {
  name: string;
  engine: AgentEngine;
  systemPrompt: string;
  greeting: string;
  sttProvider: string;
  llmProvider: string;
  /**
   * Provider + voice + model + tuning as one object, mirroring what the API
   * stores. Kept whole rather than split into sibling text fields so the form
   * can never hold a voice that belongs to a different provider.
   */
  voice: VoiceConfig;
  language: string;
  phoneNumber: string;
  /** One topic per line. Empty = no restriction. */
  disallowedTopics: string;
  /** `{{name}}` fallbacks. Empty values are dropped on save. */
  variableDefaults: Record<string, string>;
  /** Empty string = global env defaults. 0-1 stored as text like voiceSpeed. */
  interruptionSensitivity: string;
  /** Owner opt-in to adult (18+) conversation. */
  matureContent: boolean;
  /** Empty string = provider default. Text for the same reason as interruptionSensitivity. */
  llmTemperature: string;
  /** Comma-separated STT boost terms. */
  sttKeywords: string;
  /** STT model id; '' = the cheapest model that transcribes the language. */
  sttModel: string;
  /** LLM model id; '' = the provider's default. */
  llmModel: string;
  /** Spoken reply length; medium is the default. */
  replyLength: 'short' | 'medium' | 'long';
  /** Whole minutes as text; '' = the global call cap. */
  maxCallMinutes: string;
  /** Silence handling, seconds as text: '' = default, '0' = off. */
  idleReminderSeconds: string;
  idleHangupSeconds: string;
  /** '' = the default line in the agent's language. */
  idleReminderText: string;
  idleHangupText: string;
  /** Custom post-call fields; options edited as comma-separated text. */
  analysisFields: AnalysisFieldDraft[];
  /** How quickly the agent replies after the caller stops. */
  responsiveness: 'patient' | 'normal' | 'snappy';
  /** Record calls (on unless the owner turned it off). */
  recordingEnabled: boolean;
  /** '' = no webhook. */
  webhookUrl: string;
  /** Transient: ask the server for a new signing secret on the next save. */
  rotateWebhookSecret: boolean;
}

export interface AnalysisFieldDraft {
  name: string;
  description: string;
  type: AnalysisField['type'];
  /** `choice` only, comma-separated. */
  options: string;
}

/**
 * Draft rows → API fields. Rows without a name are dropped (a half-added
 * row shouldn't fail the save); names are normalised to the API's
 * lowercase_underscore form so "Callback time" saves as callback_time.
 */
export function toAnalysisFields(rows: AnalysisFieldDraft[]): AnalysisField[] {
  return rows
    .map((r) => ({ ...r, name: r.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') }))
    .filter((r) => r.name)
    .map((r) => ({
      name: /^[a-z]/.test(r.name) ? r.name.slice(0, 40) : `f_${r.name}`.slice(0, 40),
      description: r.description.trim() || r.name,
      type: r.type,
      ...(r.type === 'choice'
        ? { options: r.options.split(',').map((o) => o.trim()).filter(Boolean).slice(0, 10) }
        : {}),
    }));
}

const EMPTY_DRAFT: AgentDraft = {
  name: '',
  engine: 'pipeline',
  systemPrompt: '',
  greeting: '',
  sttProvider: '',
  llmProvider: '',
  voice: { provider: '', voiceId: '' },
  language: '',
  phoneNumber: '',
  disallowedTopics: '',
  variableDefaults: {},
  interruptionSensitivity: '',
  matureContent: false,
  llmTemperature: '',
  sttKeywords: '',
  sttModel: '',
  llmModel: '',
  replyLength: 'medium',
  maxCallMinutes: '',
  idleReminderSeconds: '',
  idleHangupSeconds: '',
  idleReminderText: '',
  idleHangupText: '',
  analysisFields: [],
  responsiveness: 'normal',
  recordingEnabled: true,
  webhookUrl: '',
  rotateWebhookSecret: false,
};

/** Silence timer: whole seconds 0..max (0 = off), else null = the default. */
export function validSeconds(text: string, max: number): number | null {
  if (text.trim() === '') return null;
  const n = Number(text);
  return Number.isInteger(n) && n >= 0 && n <= max ? n : null;
}

/** Per-agent call cap: whole minutes 1–240 (the API's range), else null = the global cap. */
export function validMinutes(text: string): number | null {
  const n = Number(text);
  return Number.isInteger(n) && n >= 1 && n <= 240 ? n : null;
}

function draftFromAgent(agent: Agent): AgentDraft {
  return {
    name: agent.name,
    engine: agent.engine ?? 'pipeline',
    systemPrompt: agent.systemPrompt ?? '',
    greeting: agent.greeting ?? '',
    sttProvider: agent.defaultProviders?.stt ?? '',
    llmProvider: agent.defaultProviders?.llm ?? '',
    voice: agent.voice ?? { provider: '', voiceId: '' },
    language: agent.language ?? '',
    phoneNumber: agent.phoneNumber ?? '',
    disallowedTopics: (agent.disallowedTopics ?? []).join('\n'),
    variableDefaults: { ...(agent.variableDefaults ?? {}) },
    interruptionSensitivity:
      agent.interruptionSensitivity !== undefined ? String(agent.interruptionSensitivity) : '',
    matureContent: agent.matureContent === true,
    llmTemperature: agent.llmTemperature != null ? String(agent.llmTemperature) : '',
    sttKeywords: (agent.sttKeywords ?? []).join(', '),
    sttModel: agent.sttModel ?? '',
    llmModel: agent.llmModel ?? '',
    replyLength: agent.replyLength ?? 'medium',
    maxCallMinutes: agent.maxCallMinutes != null ? String(agent.maxCallMinutes) : '',
    idleReminderSeconds: agent.idleReminderSeconds != null ? String(agent.idleReminderSeconds) : '',
    idleHangupSeconds: agent.idleHangupSeconds != null ? String(agent.idleHangupSeconds) : '',
    idleReminderText: agent.idleReminderText ?? '',
    idleHangupText: agent.idleHangupText ?? '',
    analysisFields: (agent.analysisFields ?? []).map((f) => ({
      name: f.name,
      description: f.description,
      type: f.type,
      options: (f.options ?? []).join(', '),
    })),
    responsiveness: agent.responsiveness ?? 'normal',
    recordingEnabled: agent.recordingEnabled !== false,
    webhookUrl: agent.webhookUrl ?? '',
    rotateWebhookSecret: false,
  };
}

/**
 * Owns all agent-configuration state: loading, drafts, dirty tracking, saving,
 * and tool testing. Presentation components read this and stay stateless, so
 * new tabs can consume the same hook without duplicating logic.
 */
export function useAgentConfig(agentId: string) {
  const [agent, setAgent] = useState<Agent | null>(null);
  const [catalogue, setCatalogue] = useState<CatalogueTool[]>([]);
  const voiceCatalog = useVoiceCatalog();
  /** setField runs inside a state updater, where it can't read render state. */
  const catalogRef = useRef<VoiceCatalog | null>(null);
  catalogRef.current = voiceCatalog;
  /** What the last reconciliation changed — shown so resets aren't silent. */
  const [voiceNotes, setVoiceNotes] = useState<string[]>([]);
  const [draft, setDraft] = useState<AgentDraft>(EMPTY_DRAFT);
  const [toolDrafts, setToolDrafts] = useState<Record<string, ToolDraft>>({});
  const [customTools, setCustomTools] = useState<CustomToolEntry[]>([]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  const [testing, setTesting] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, string>>({});

  // Baselines for dirty comparison — the last known server state.
  const baseline = useRef<AgentDraft>(EMPTY_DRAFT);
  const toolBaseline = useRef<Record<string, ToolDraft>>({});
  const customBaseline = useRef<CustomToolEntry[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [agentData, toolsData, catalogueData] = await Promise.all([
        fetchAgent(agentId),
        fetchAgentTools(agentId),
        fetchCatalogue(),
      ]);

      const nextDraft = draftFromAgent(agentData);
      setAgent(agentData);
      setDraft(nextDraft);
      baseline.current = nextDraft;
      setCatalogue(catalogueData);

      const assignments = new Map(
        toolsData.map((t: AgentToolAssignment) => [t.toolName, t]),
      );
      const nextTools: Record<string, ToolDraft> = {};
      for (const tool of catalogueData) {
        const existing = assignments.get(tool.name);
        nextTools[tool.name] = {
          enabled: existing?.enabled ?? false,
          config: { ...tool.defaultConfig, ...(existing?.config ?? {}) },
        };
      }
      setToolDrafts(nextTools);
      toolBaseline.current = structuredClone(nextTools);

      // Custom HTTP tools have no catalogue entry — their config IS the
      // definition. Secret header values arrive masked from the server.
      const customEntries: CustomToolEntry[] = toolsData
        .filter((t: AgentToolAssignment) => isCustomToolConfig(t.config))
        .map((t: AgentToolAssignment) => ({
          toolName: t.toolName,
          enabled: t.enabled,
          def: t.config as unknown as CustomToolDefinition,
        }));
      setCustomTools(customEntries);
      customBaseline.current = structuredClone(customEntries);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load agent');
    } finally {
      setLoading(false);
    }
  }, [agentId]);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * Changing the TTS provider, model or language can invalidate the selected
   * voice, so those edits run through the catalogue instead of being stored
   * verbatim — otherwise the form would show a voice the provider can't speak.
   * The server re-runs its own rules on save and its answer wins.
   */
  const setField = useCallback(<K extends keyof AgentDraft>(key: K, value: AgentDraft[K]) => {
    setDraft((prev) => {
      const next = { ...prev, [key]: value };
      if (key !== 'voice' && key !== 'language') return next;
      const { voice, notes } = reconcileDraftVoice(
        catalogRef.current,
        next.voice,
        next.language || undefined,
      );
      setVoiceNotes(notes);
      return { ...next, voice };
    });
  }, []);

  const setToolEnabled = useCallback((toolName: string, enabled: boolean) => {
    setToolDrafts((prev) => ({
      ...prev,
      [toolName]: { ...prev[toolName], enabled },
    }));
  }, []);

  const setToolConfigValue = useCallback((toolName: string, key: string, value: unknown) => {
    setToolDrafts((prev) => ({
      ...prev,
      [toolName]: {
        ...prev[toolName],
        config: { ...prev[toolName]?.config, [key]: value },
      },
    }));
  }, []);

  /** Restore a tool's config to the catalogue defaults, keeping enabled state. */
  const resetToolConfig = useCallback(
    (toolName: string) => {
      const tool = catalogue.find((t) => t.name === toolName);
      if (!tool) return;
      setToolDrafts((prev) => ({
        ...prev,
        [toolName]: { ...prev[toolName], config: { ...tool.defaultConfig } },
      }));
    },
    [catalogue],
  );

  /**
   * Draft fields that differ from the last saved snapshot. Compared by value:
   * setField always replaces objects (voice, variableDefaults, analysisFields),
   * so identity would report a change after an edit is reverted. The tab bar
   * turns this into per-tab "unsaved" dots.
   */
  const dirtyFields = useMemo(
    () =>
      (Object.keys(draft) as (keyof AgentDraft)[]).filter(
        (k) => JSON.stringify(draft[k]) !== JSON.stringify(baseline.current[k]),
      ),
    [draft],
  );

  const toolsDirty = useMemo(
    () =>
      JSON.stringify(toolDrafts) !== JSON.stringify(toolBaseline.current) ||
      JSON.stringify(customTools) !== JSON.stringify(customBaseline.current),
    [toolDrafts, customTools],
  );

  const isDirty = dirtyFields.length > 0 || toolsDirty;

  const enabledCount = useMemo(
    () =>
      Object.values(toolDrafts).filter((d) => d.enabled).length +
      customTools.filter((c) => c.enabled).length,
    [toolDrafts, customTools],
  );

  const save = useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      await updateAgent(agentId, {
        name: draft.name.trim(),
        systemPrompt: draft.systemPrompt,
        greeting: draft.greeting,
        defaultProviders: {
          stt: draft.sttProvider || undefined,
          llm: draft.llmProvider || undefined,
        },
        voice: draft.voice.provider ? draft.voice : undefined,
        language: draft.language || undefined,
        phoneNumber: draft.phoneNumber || undefined,
        disallowedTopics: draft.disallowedTopics
          .split('\n')
          .map((t) => t.trim())
          .filter(Boolean),
        variableDefaults: Object.fromEntries(
          Object.entries(draft.variableDefaults).filter(([, v]) => v.trim() !== ''),
        ),
        interruptionSensitivity: draft.interruptionSensitivity
          ? Number(draft.interruptionSensitivity)
          : undefined,
        matureContent: draft.matureContent,
        llmTemperature: draft.llmTemperature ? Number(draft.llmTemperature) : null,
        sttKeywords: draft.sttKeywords
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        sttModel: draft.sttModel || undefined,
        llmModel: draft.llmModel,
        replyLength: draft.replyLength,
        // Out-of-range input (0, 500, "abc") clears to the global cap rather than failing the save.
        maxCallMinutes: validMinutes(draft.maxCallMinutes),
        // Ranges match the API (reminder ≤ 5 min, hang-up ≤ 30 min).
        idleReminderSeconds: validSeconds(draft.idleReminderSeconds, 300),
        idleHangupSeconds: validSeconds(draft.idleHangupSeconds, 1800),
        idleReminderText: draft.idleReminderText.trim(),
        idleHangupText: draft.idleHangupText.trim(),
        analysisFields: toAnalysisFields(draft.analysisFields),
        responsiveness: draft.responsiveness,
        recordingEnabled: draft.recordingEnabled,
        webhookUrl: draft.webhookUrl.trim(),
        ...(draft.rotateWebhookSecret ? { rotateWebhookSecret: true } : {}),
      });
      await saveAgentTools(agentId, [
        ...Object.entries(toolDrafts).map(([toolName, d]) => ({
          toolName,
          enabled: d.enabled,
          config: d.config,
        })),
        ...customTools.map((c) => ({
          toolName: c.toolName,
          enabled: c.enabled,
          config: c.def as unknown as Record<string, unknown>,
        })),
      ]);
      setSavedAt(Date.now());
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }, [agentId, draft, toolDrafts, customTools, load]);

  /**
   * Persist and invoke one tool. Enables it first — the backend only executes
   * assigned tools, so testing a disabled tool would always fail.
   */
  const testTool = useCallback(
    async (toolName: string, args: Record<string, unknown>) => {
      setTesting(toolName);
      setTestResults((prev) => ({ ...prev, [toolName]: '' }));
      try {
        // The backend only executes assigned tools, so enable it server-side for
        // the duration of the test. The local draft is deliberately NOT changed:
        // if the user has just disabled this tool, that intent must survive and
        // stay dirty so the next save reasserts it.
        await saveAgentTools(agentId, [
          { toolName, enabled: true, config: toolDrafts[toolName]?.config ?? {} },
        ]);
        const result = await testAgentTool(agentId, toolName, args);
        setTestResults((prev) => ({
          ...prev,
          [toolName]: JSON.stringify(result, null, 2),
        }));
      } catch (err) {
        setTestResults((prev) => ({
          ...prev,
          [toolName]: err instanceof Error ? err.message : 'Test failed',
        }));
      } finally {
        setTesting(null);
      }
    },
    [agentId, toolDrafts],
  );

  // ── Custom tools ────────────────────────────────────────────────────────────

  /** Create or replace a custom tool by name (edit reuses the same name). */
  const upsertCustomTool = useCallback((entry: CustomToolEntry) => {
    setCustomTools((prev) => {
      const idx = prev.findIndex((c) => c.toolName === entry.toolName);
      if (idx === -1) return [...prev, entry];
      const next = [...prev];
      next[idx] = entry;
      return next;
    });
  }, []);

  const setCustomToolEnabled = useCallback((toolName: string, enabled: boolean) => {
    setCustomTools((prev) =>
      prev.map((c) => (c.toolName === toolName ? { ...c, enabled } : c)),
    );
  }, []);

  /** Remove a custom tool. Persisted ones are deleted server-side immediately. */
  const removeCustomTool = useCallback(
    async (toolName: string) => {
      const persisted = customBaseline.current.some((c) => c.toolName === toolName);
      if (persisted) {
        await deleteAgentTool(agentId, toolName);
        await load();
        return;
      }
      setCustomTools((prev) => prev.filter((c) => c.toolName !== toolName));
    },
    [agentId, load],
  );

  /** Test a custom definition without assigning it (pre-assign preview). */
  const testCustomDefinition = useCallback(
    async (key: string, def: CustomToolDefinition, args: Record<string, unknown>) => {
      setTesting(key);
      setTestResults((prev) => ({ ...prev, [key]: '' }));
      try {
        const result = await testCustomTool(def, args);
        setTestResults((prev) => ({
          ...prev,
          [key]: JSON.stringify(result, null, 2),
        }));
      } catch (err) {
        setTestResults((prev) => ({
          ...prev,
          [key]: err instanceof Error ? err.message : 'Test failed',
        }));
      } finally {
        setTesting(null);
      }
    },
    [],
  );

  const discard = useCallback(() => {
    setDraft(baseline.current);
    setToolDrafts(structuredClone(toolBaseline.current));
    setCustomTools(structuredClone(customBaseline.current));
  }, []);

  return {
    agent,
    catalogue,
    voiceCatalog,
    voiceNotes,
    draft,
    toolDrafts,
    customTools,
    loading,
    saving,
    error,
    savedAt,
    isDirty,
    dirtyFields,
    toolsDirty,
    enabledCount,
    testing,
    testResults,
    setField,
    setToolEnabled,
    setToolConfigValue,
    resetToolConfig,
    upsertCustomTool,
    setCustomToolEnabled,
    removeCustomTool,
    testCustomDefinition,
    save,
    discard,
    testTool,
    reload: load,
  };
}
