'use client';

import { useEffect, useState } from 'react';
import {
  fetchVoiceCatalog,
  type StageProviderEntry,
  type TtsModelEntry,
  type TtsProviderEntry,
  type VoiceCatalog,
  type VoiceConfig,
} from '@/lib/api/agents';

/**
 * Client access to the server's provider/voice/language catalogue.
 *
 * This file replaces the old hand-maintained `providers.ts`, which duplicated
 * the backend's provider list and drifted from it. Nothing here declares a
 * provider, voice, model or speed range — it only reads what the server sent.
 */

const ANY_LANGUAGE = '*';

let cached: Promise<VoiceCatalog> | null = null;

/** One fetch per page load, shared by every component that asks. */
export function loadVoiceCatalog(): Promise<VoiceCatalog> {
  cached ??= fetchVoiceCatalog();
  return cached;
}

/**
 * Returns null until the catalogue arrives. Callers render the raw id in the
 * meantime rather than blocking — these are labels, not data.
 */
export function useVoiceCatalog(): VoiceCatalog | null {
  const [catalog, setCatalog] = useState<VoiceCatalog | null>(null);
  useEffect(() => {
    let active = true;
    loadVoiceCatalog()
      .then((c) => active && setCatalog(c))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  return catalog;
}

export function providerLabel(
  list: (StageProviderEntry | TtsProviderEntry)[] | undefined,
  id: string | undefined,
): string {
  if (!id) return '';
  return list?.find((p) => p.id === id)?.label ?? id;
}

export function languageLabel(
  catalog: VoiceCatalog | null,
  id: string | undefined,
): string {
  if (!id) return '';
  return catalog?.languages.find((l) => l.id === id)?.label ?? id.toUpperCase();
}

export function getTtsProvider(
  catalog: VoiceCatalog | null,
  providerId: string | undefined,
): TtsProviderEntry | undefined {
  return catalog?.tts.find((p) => p.id === providerId);
}

/** Hinglish (Hindi + English code-switching) is spoken with Hindi voices. Mirrors the server. */
export const HINGLISH = 'hinglish';
export function voiceLanguage(language: string | undefined): string | undefined {
  return language === HINGLISH ? 'hi' : language;
}

/** Whether TTS `languages` cover the agent's language (Hinglish counts as Hindi). */
function covers(languages: string[], language: string | undefined): boolean {
  const lang = voiceLanguage(language);
  return !lang || languages.includes(ANY_LANGUAGE) || languages.includes(lang);
}

/**
 * STT models of a provider that transcribe `language`, default first. A model
 * without a list takes any language. Mirrors the server's deepgramModelFor,
 * which also upgrades a saved model that can't hear the language.
 */
export function sttModelsFor<M extends { languages?: string[] }>(
  models: M[],
  language: string | undefined,
): M[] {
  return models.filter(
    (m) => !m.languages || !language || m.languages.includes(ANY_LANGUAGE) || m.languages.includes(language),
  );
}

/** USD per call minute per stage; null = no published rate. */
export interface CostEstimate {
  stt: number | null;
  llm: number | null;
  tts: number | null;
  /** Sum of the priced stages. */
  total: number;
  /** Stages left out of `total` for lack of a rate, e.g. ['TTS']. */
  unpriced: string[];
}

/** What an estimate is based on, for the tooltip beside it. */
export const COST_ESTIMATE_BASIS =
  'Estimate from list prices: the agent speaks half the call, replies every ~15 s, ' +
  'averaged over a 3-minute call. The LLM part grows with the system prompt. ' +
  'Excludes telephony and LiveKit minutes. Actual cost is measured per call in Call logs.';

/**
 * Per-minute cost of the draft's pipeline. The server prices each option
 * (src/cost/cost-estimate.ts holds the assumptions); this only picks the
 * options the draft will actually run and adds the system prompt's share.
 */
export function estimateCostPerMin(
  catalog: VoiceCatalog,
  sel: {
    sttProvider: string;
    sttModel: string;
    llmProvider: string;
    llmModel?: string;
    ttsProvider: string;
    language: string;
    systemPrompt: string;
  },
): CostEstimate {
  const language = sel.language || catalog.defaults.language;

  const stt = catalog.stt.find((p) => p.id === (sel.sttProvider || catalog.defaults.stt)) ?? catalog.stt[0];
  // The model the server will run: the saved one if it hears the language, else the first that does.
  const usable = sttModelsFor(stt?.models ?? [], language);
  const model = usable.find((m) => m.id === sel.sttModel) ?? usable[0];
  const byLanguage = model?.pricePerMinByLanguage?.[language];
  const sttPrice =
    byLanguage !== undefined ? byLanguage : model?.pricePerMin !== undefined ? model.pricePerMin : stt?.pricePerMin ?? null;

  const llm = catalog.llm.find((p) => p.id === (sel.llmProvider || catalog.defaults.llm)) ?? catalog.llm[0];
  // The chosen model's own price when it has one (server: llmModelFor), else the provider's.
  const llmModel = llm?.models?.find((m) => m.id === sel.llmModel) ?? llm?.models?.[0];
  const llmBase = llmModel?.pricePerMin !== undefined ? llmModel.pricePerMin : llm?.pricePerMin;
  const llmPerK =
    llmModel?.promptPricePerMinPer1kTokens !== undefined
      ? llmModel.promptPricePerMinPer1kTokens
      : llm?.promptPricePerMinPer1kTokens;
  const promptTokens = sel.systemPrompt.length / 4;
  const llmPrice = llmBase == null ? null : llmBase + (llmPerK ?? 0) * (promptTokens / 1000);

  const tts = catalog.tts.find((p) => p.id === (sel.ttsProvider || catalog.defaults.tts));
  const ttsPrice = tts?.pricePerMin ?? null;

  return {
    stt: sttPrice,
    llm: llmPrice,
    tts: ttsPrice,
    total: (sttPrice ?? 0) + (llmPrice ?? 0) + (ttsPrice ?? 0),
    unpriced: [
      ...(sttPrice === null ? ['STT'] : []),
      ...(llmPrice === null ? ['LLM'] : []),
      ...(ttsPrice === null ? ['TTS'] : []),
    ],
  };
}

/** `~$0.0113/min`, or `~$0.0045/min + TTS` when a stage has no rate. */
export function formatEstimateTotal(e: CostEstimate): string {
  const plus = e.unpriced.length ? ` + ${e.unpriced.join(', ')}` : '';
  return `~${formatUsdPerMin(e.total)}/min${plus}`;
}

/** `$0.0123`; small but non-zero prices keep a significant digit. */
export function formatUsdPerMin(usd: number | null): string {
  if (usd === null) return 'not published';
  if (usd === 0) return 'free';
  return usd < 0.0001 ? '<$0.0001' : `$${usd.toFixed(4)}`;
}

/** Models of `provider` that can speak `language`. */
export function modelsFor(
  provider: TtsProviderEntry | undefined,
  language: string | undefined,
): TtsModelEntry[] {
  return (provider?.models ?? []).filter((m) => covers(m.languages, language));
}

/** Voices of `model` that can speak `language`. */
export function voicesFor(
  model: TtsModelEntry | undefined,
  language: string | undefined,
): TtsModelEntry['voices'] {
  return (model?.voices ?? []).filter((v) => covers(v.languages ?? model!.languages, language));
}

export function voiceLabel(
  catalog: VoiceCatalog | null,
  voice: VoiceConfig | undefined,
): string {
  if (!voice) return '';
  const provider = getTtsProvider(catalog, voice.provider);
  for (const model of provider?.models ?? []) {
    const match = model.voices.find((v) => v.id === voice.voiceId);
    if (match) return match.label;
  }
  return voice.voiceId; // A custom/cloned id the catalogue doesn't list.
}

export interface DraftVoiceResult {
  voice: VoiceConfig;
  /** What this reconciliation changed, for surfacing to the user. */
  notes: string[];
}

/**
 * Keep the voice form coherent as the provider, model or language changes:
 * drop a model or voice that the new selection cannot use, and re-clamp speed.
 *
 * Deliberately a lighter pass than the server's `reconcileVoiceConfig` — this
 * exists so the form doesn't display an impossible combination, not to decide
 * what is legal. The server re-runs its own rules on save and its answer wins,
 * which is why this does not try to reproduce them.
 */
export function reconcileDraftVoice(
  catalog: VoiceCatalog | null,
  voice: VoiceConfig,
  language: string | undefined,
): DraftVoiceResult {
  const provider = getTtsProvider(catalog, voice.provider);
  if (!catalog || !provider) return { voice, notes: [] };

  const notes: string[] = [];
  const models = modelsFor(provider, language);

  let model = models.find((m) => m.id === voice.model);
  if (!model) {
    model = models.find((m) => m.id === provider.defaultModel) ?? models[0];
    if (voice.model && model) {
      notes.push(`Model set to ${model.label} — it supports the selected language.`);
    }
  }
  if (!model) {
    return {
      voice,
      notes: [`${provider.label} has no model for this language.`],
    };
  }

  const usable = voicesFor(model, language);
  let voiceId = voice.voiceId;
  const isKnownHere = usable.some((v) => v.id === voiceId);
  const isKnownElsewhere = catalog.tts.some(
    (p) => p.id !== provider.id && p.models.some((m) => m.voices.some((v) => v.id === voiceId)),
  );
  if (!isKnownHere && (isKnownElsewhere || !provider.allowCustomVoiceId || !voiceId)) {
    const next = usable[0] ?? model.voices[0];
    if (next) {
      if (voiceId) notes.push(`Voice set to ${next.label}.`);
      voiceId = next.id;
    }
  }

  let speed = voice.speed;
  if (speed !== undefined) {
    if (!provider.speedRange) {
      speed = undefined;
      notes.push(`${provider.label} has no speed control.`);
    } else {
      const clamped = Math.min(provider.speedRange.max, Math.max(provider.speedRange.min, speed));
      if (clamped !== speed) {
        notes.push(`Speed clamped to ${clamped}x.`);
      }
      speed = clamped;
    }
  }

  const allowed = new Set(provider.options.map((o) => String(o.key)));
  const options = Object.fromEntries(
    Object.entries(voice.options ?? {}).filter(([k]) => allowed.has(k)),
  );

  return {
    voice: {
      provider: provider.id,
      voiceId: voiceId ?? '',
      model: model.id,
      ...(speed !== undefined ? { speed } : {}),
      ...(Object.keys(options).length ? { options } : {}),
    },
    notes,
  };
}
