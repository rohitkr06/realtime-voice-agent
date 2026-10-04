'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Info, Play, Search, Square } from 'lucide-react';
import { Field, Input, Select, Textarea } from '@/components/ui/Field';
import type { AgentDraft } from '../useAgentConfig';
import {
  fetchCartesiaVoices,
  fetchGroqModels,
  fetchOpenRouterFreeModels,
  previewVoice,
  type OpenRouterFreeModel,
  type StageProviderEntry,
  type TtsProviderEntry,
  type VoiceCatalog,
  type VoiceConfig,
} from '@/lib/api/agents';
import { fetchKeys, type KeysResponse } from '@/lib/api/account';
import { APP_NAME } from '@/lib/env';
import {
  COST_ESTIMATE_BASIS,
  HINGLISH,
  estimateCostPerMin,
  formatEstimateTotal,
  formatUsdPerMin,
  getTtsProvider,
  languageLabel,
  modelsFor,
  sttModelsFor,
  voiceLabel,
  voicesFor,
} from '../voice-catalog';

/**
 * Voice pipeline editor: a strip of the three stages (STT → LLM → TTS), a
 * searchable provider list for the active stage, and a settings panel for the
 * chosen provider. Everything listed — providers, models, voices, latency,
 * price, streaming, language support, key status — comes from the server's
 * provider registry (GET /voice-catalog) and the account's key status, so a
 * new provider needs a registry entry and nothing here.
 */

type Stage = 'stt' | 'llm' | 'tts';
type FilterKey = 'all' | 'key' | 'stream' | 'lang';

const STAGES: { id: Stage; step: string; code: string; name: string }[] = [
  { id: 'stt', step: '01', code: 'STT', name: 'Speech to text' },
  { id: 'llm', step: '02', code: 'LLM', name: 'Language model' },
  { id: 'tts', step: '03', code: 'TTS', name: 'Text to speech' },
];

const ANY_LANGUAGE = '*';

/** A registry entry of any stage, normalised for the list and the strip. */
interface ProviderView {
  id: string;
  label: string;
  note: string;
  latencyMs?: number;
  pricePerMin?: number | null;
  streaming?: boolean;
  requiresKey?: boolean;
  keyProvider?: string;
  /** null = language-agnostic. */
  languages: string[] | null;
  models: { id: string; label: string; languages?: string[]; ownKeyOnly?: boolean }[];
  capabilities?: { temperature?: boolean; keywords?: boolean };
}

function stageProviders(catalog: VoiceCatalog, stage: Stage): ProviderView[] {
  if (stage === 'tts') {
    return catalog.tts.map((p) => {
      const langs = new Set(p.models.flatMap((m) => m.languages));
      // Hinglish is spoken with Hindi voices, so a Hindi-capable TTS supports it.
      if (langs.has('hi')) langs.add(HINGLISH);
      return {
        ...p,
        languages: [...langs],
        models: p.models.map((m) => ({ id: m.id, label: m.label })),
      };
    });
  }
  return (stage === 'stt' ? catalog.stt : catalog.llm).map((p: StageProviderEntry) => ({
    ...p,
    languages: p.languages === undefined ? (stage === 'llm' ? null : [ANY_LANGUAGE]) : p.languages,
    models: p.models ?? [],
  }));
}

function supports(p: ProviderView, language: string): boolean {
  return p.languages === null || p.languages.includes(ANY_LANGUAGE) || p.languages.includes(language);
}

/** A provider that runs on the platform's key is always usable. */
function keyConnected(p: ProviderView, keys: KeysResponse | null): boolean {
  if (!p.requiresKey) return true;
  return Boolean(keys?.[p.keyProvider ?? p.id]?.configured);
}

function priceTag(price: number | null | undefined): string | null {
  if (price === undefined) return null;
  return price === null ? 'Your cost' : `$${price}/min`;
}

export function VoiceTab({
  draft,
  setField,
  catalog,
  notes,
}: {
  draft: AgentDraft;
  setField: <K extends keyof AgentDraft>(key: K, value: AgentDraft[K]) => void;
  catalog: VoiceCatalog | null;
  notes: string[];
}) {
  const [stage, setStage] = useState<Stage>('tts');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const keys = useAccountKeys();
  const live = useLiveVoices(draft.voice.provider, draft.language || undefined);

  if (!catalog) {
    return (
      <p className="text-caption" style={{ color: 'var(--mut)' }}>
        Loading voice options…
      </p>
    );
  }

  const language = draft.language || catalog.defaults.language;
  const langName = languageLabel(catalog, language);

  /** '' = the stage follows the server default. TTS always names a provider. */
  const selectedId = (s: Stage): string =>
    s === 'stt' ? draft.sttProvider : s === 'llm' ? draft.llmProvider : draft.voice.provider || catalog.defaults.tts;
  const effective = (s: Stage): ProviderView | undefined => {
    const list = stageProviders(catalog, s);
    return list.find((p) => p.id === (selectedId(s) || catalog.defaults[s])) ?? list[0];
  };

  const choose = (s: Stage, id: string) => {
    if (s === 'stt') setField('sttProvider', id);
    else if (s === 'llm') setField('llmProvider', id);
    // A new TTS provider starts from its own defaults (model, first voice);
    // the catalogue reconciliation in setField fills them in.
    else setField('voice', { provider: id, voiceId: '' });
  };

  const switchStage = (s: Stage) => {
    setStage(s);
    setQuery('');
    setFilter('all');
  };

  const strip = STAGES.map((s) => ({ ...s, provider: effective(s.id) }));
  const known = strip.filter((s) => s.provider?.latencyMs !== undefined);
  const totalMs = known.reduce((sum, s) => sum + (s.provider?.latencyMs ?? 0), 0);
  const cost = estimateCostPerMin(catalog, {
    ...draft,
    ttsProvider: draft.voice.provider,
  });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="m-0 text-[16px] font-semibold" style={{ color: 'var(--tx)' }}>
            Voice pipeline
          </h2>
          <p className="m-0 text-[13px]" style={{ color: 'var(--mut)' }}>
            Pick a provider for each stage. Unset stages use the server default.
          </p>
        </div>
        <label className="flex items-center gap-2.5 text-[13px]" style={{ color: 'var(--mut)' }}>
          Language
          <Select
            style={{ height: 34, width: 'auto', minWidth: 180, fontSize: 13, fontWeight: 500 }}
            value={draft.language}
            onChange={(e) => setField('language', e.target.value)}
            aria-label="Language"
            aria-describedby="vp-lang-hint"
          >
            <option value="">Default ({languageLabel(catalog, catalog.defaults.language)})</option>
            {catalog.languages.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </Select>
        </label>
      </div>
      <p id="vp-lang-hint" className="sr-only">
        Sets the transcription language, the speech model, and how the agent is told to reply.
      </p>

      {/* Pipeline strip */}
      <div>
        <div className="vp-strip" role="tablist" aria-label="Pipeline stages">
          {strip.map((s) => {
            const p = s.provider;
            const active = s.id === stage;
            const connected = p ? keyConnected(p, keys) : true;
            const isDefault = s.id !== 'tts' && !selectedId(s.id);
            const detail =
              s.id === 'tts'
                ? [
                    modelsFor(getTtsProvider(catalog, p?.id), draft.language || undefined).find(
                      (m) => m.id === draft.voice.model,
                    )?.label ?? draft.voice.model,
                    voiceLabel(catalog, draft.voice),
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : s.id === 'llm'
                  ? (p?.models.find((m) => m.id === draft.llmModel) ?? p?.models[0])?.label ?? ''
                  : (
                      sttModelsFor(p?.models ?? [], language).find((m) => m.id === draft.sttModel) ??
                      sttModelsFor(p?.models ?? [], language)[0]
                    )?.label ?? '';
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={active}
                className="vp-stage"
                data-active={active || undefined}
                onClick={() => switchStage(s.id)}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="vp-stage__label">
                    {s.step} · {s.code}
                  </span>
                  {p?.latencyMs !== undefined && <span className="vp-mono-faint">~{p.latencyMs} ms</span>}
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-[15px] font-medium" style={{ color: 'var(--tx)' }}>
                    {isDefault ? 'Default · ' : ''}
                    {p?.label ?? '—'}
                  </span>
                  <span className="truncate text-[12.5px]" style={{ color: 'var(--mut)' }} title={detail}>
                    {detail || '—'}
                  </span>
                </span>
                <KeyStatus connected={connected} long />
              </button>
            );
          })}
        </div>
        <p className="vp-mono-faint mt-2 flex flex-wrap items-center gap-x-1.5 text-[12px]">
          <span>Est. first response ~{totalMs} ms</span>
          <span aria-hidden="true">·</span>
          <span title={COST_ESTIMATE_BASIS}>
            {formatEstimateTotal(cost)} (STT {formatUsdPerMin(cost.stt)} · LLM{' '}
            {formatUsdPerMin(cost.llm)} · TTS {formatUsdPerMin(cost.tts)})
          </span>
          <Info size={12} strokeWidth={2} aria-label={COST_ESTIMATE_BASIS} role="img">
            <title>{COST_ESTIMATE_BASIS}</title>
          </Info>
        </p>
      </div>

      <div className="flex flex-wrap items-start gap-4">
        <ProviderList
          stage={stage}
          catalog={catalog}
          language={language}
          langName={langName}
          selectedId={selectedId(stage)}
          keys={keys}
          query={query}
          onQuery={setQuery}
          filter={filter}
          onFilter={setFilter}
          onChoose={(id) => choose(stage, id)}
        />
        <SettingsPanel
          stage={stage}
          catalog={catalog}
          provider={effective(stage)}
          keys={keys}
          draft={draft}
          setField={setField}
          live={live}
          notes={notes}
        />
      </div>
    </div>
  );
}

function KeyStatus({ connected, long = false }: { connected: boolean; long?: boolean }) {
  const color = connected ? 'var(--ok)' : long ? 'var(--acc-tx)' : 'var(--faint)';
  return (
    <span className="flex items-center gap-1.5 whitespace-nowrap text-[12px]" style={{ color }}>
      {long && <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} aria-hidden="true" />}
      {connected ? (long ? 'Key connected' : 'Connected') : long ? 'Needs API key' : 'Needs key'}
    </span>
  );
}

// ─── Provider list ────────────────────────────────────────────────────────────

function ProviderList({
  stage,
  catalog,
  language,
  langName,
  selectedId,
  keys,
  query,
  onQuery,
  filter,
  onFilter,
  onChoose,
}: {
  stage: Stage;
  catalog: VoiceCatalog;
  language: string;
  langName: string;
  selectedId: string;
  keys: KeysResponse | null;
  query: string;
  onQuery: (q: string) => void;
  filter: FilterKey;
  onFilter: (f: FilterKey) => void;
  onChoose: (id: string) => void;
}) {
  const meta = STAGES.find((s) => s.id === stage)!;
  const all = stageProviders(catalog, stage);
  const q = query.trim().toLowerCase();
  const rows = all.filter(
    (p) =>
      (!q || `${p.label} ${p.note}`.toLowerCase().includes(q)) &&
      (filter === 'all' ||
        (filter === 'key' && keyConnected(p, keys)) ||
        (filter === 'stream' && p.streaming) ||
        (filter === 'lang' && supports(p, language))),
  );
  const filters: [FilterKey, string][] = [
    ['all', 'All'],
    ['key', 'Connected'],
    ['stream', 'Streaming'],
    ...(stage !== 'llm' ? ([['lang', `Supports ${langName}`]] as [FilterKey, string][]) : []),
  ];
  // TTS has no server-default row: the provider is part of the stored voice.
  const defaultName = all.find((p) => p.id === catalog.defaults[stage])?.label ?? catalog.defaults[stage];

  return (
    <section className="vp-card" style={{ flex: '1 1 440px' }} aria-label={`${meta.name} providers`}>
      <div className="flex flex-col gap-3 border-b px-4 py-3.5" style={{ borderColor: 'var(--line)' }}>
        <div className="flex items-center justify-between gap-3">
          <span className="text-[14px] font-medium" style={{ color: 'var(--tx)' }}>
            {meta.name} providers
          </span>
          <span className="text-[12px]" style={{ color: 'var(--faint)' }} role="status">
            {rows.length} of {all.length}
          </span>
        </div>
        <div className="search" style={{ maxWidth: 'none', flex: 'none' }}>
          <Search size={14} strokeWidth={2} aria-hidden="true" />
          <input
            className="input"
            style={{ height: 34, fontSize: 13 }}
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && onQuery('')}
            placeholder="Search providers"
            aria-label={`Search ${meta.name} providers`}
          />
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter providers">
          {filters.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className="vp-chip"
              data-active={filter === key || undefined}
              aria-pressed={filter === key}
              onClick={() => onFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div role="radiogroup" aria-label={`${meta.name} provider`}>
        {stage !== 'tts' && (
          <button
            type="button"
            role="radio"
            aria-checked={selectedId === ''}
            className="vp-row"
            data-active={selectedId === '' || undefined}
            onClick={() => onChoose('')}
          >
            <Radio on={selectedId === ''} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[14px] font-medium" style={{ color: 'var(--tx)' }}>
                Server default
              </span>
              <span className="text-[12.5px]" style={{ color: 'var(--mut)' }}>
                Currently {defaultName}. Follows server changes.
              </span>
            </span>
          </button>
        )}

        <div className="max-h-[420px] overflow-y-auto">
          {rows.map((p) => {
            const on = selectedId === p.id;
            const ok = supports(p, language);
            const price = priceTag(p.pricePerMin);
            return (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={on}
                className="vp-row"
                data-active={on || undefined}
                style={{ opacity: ok ? 1 : 0.55 }}
                onClick={() => onChoose(p.id)}
              >
                <Radio on={on} />
                <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-[14px] font-medium" style={{ color: 'var(--tx)' }}>
                      {p.label}
                    </span>
                    <span className="text-[12.5px]" style={{ color: 'var(--mut)' }}>
                      {p.note}
                    </span>
                  </span>
                  <span className="flex flex-wrap gap-1">
                    {p.latencyMs !== undefined && <span className="vp-tag">~{p.latencyMs} ms</span>}
                    {price && <span className="vp-tag">{price}</span>}
                    {p.streaming && <span className="vp-tag">streaming</span>}
                    {!ok && (
                      <span className="vp-tag" style={{ color: 'var(--bad)' }}>
                        no {langName}
                      </span>
                    )}
                  </span>
                </span>
                <KeyStatus connected={keyConnected(p, keys)} />
              </button>
            );
          })}
          {rows.length === 0 && (
            <p className="m-0 px-4 py-7 text-center text-[13px]" style={{ color: 'var(--mut)' }}>
              No providers match.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

function Radio({ on }: { on: boolean }) {
  return (
    <span className="vp-radio" data-on={on || undefined} aria-hidden="true">
      <span />
    </span>
  );
}

// ─── Settings panel ───────────────────────────────────────────────────────────

const CUSTOM_VOICE = '__custom__';

function SettingsPanel({
  stage,
  catalog,
  provider,
  keys,
  draft,
  setField,
  live,
  notes,
}: {
  stage: Stage;
  catalog: VoiceCatalog;
  provider: ProviderView | undefined;
  keys: KeysResponse | null;
  draft: AgentDraft;
  setField: <K extends keyof AgentDraft>(key: K, value: AgentDraft[K]) => void;
  live: LiveVoicesState;
  notes: string[];
}) {
  const meta = STAGES.find((s) => s.id === stage)!;
  const name = provider?.label ?? 'Provider';
  const needsKey = provider ? !keyConnected(provider, keys) : false;

  return (
    <section className="vp-card flex flex-col gap-4 p-4" style={{ flex: '1 1 320px' }} aria-label={`${name} settings`}>
      <div className="flex flex-col gap-0.5">
        <span className="text-[14px] font-medium" style={{ color: 'var(--tx)' }}>
          {name} settings
        </span>
        <span className="text-[12px]" style={{ color: 'var(--mut)' }}>
          {meta.name}
        </span>
      </div>

      {needsKey && (
        <div className="vp-banner" role="note">
          <span>Add a {name} API key to use this provider.</span>
          {/* Opens Settings → API keys with this provider's Connect panel expanded. */}
          <Link href={`/settings?connect=${encodeURIComponent(provider?.keyProvider ?? provider?.id ?? '')}`}className="whitespace-nowrap font-medium" style={{ color: 'var(--acc-tx)' }}>
            Add key
          </Link>
        </div>
      )}

      {stage === 'tts' ? (
        <TtsSettings catalog={catalog} draft={draft} setField={setField} live={live} notes={notes} />
      ) : (
        <>
          {stage === 'stt' && (provider?.models.length ?? 0) > 1 ? (
            <SttModelField
              provider={provider!}
              language={draft.language || catalog.defaults.language}
              languageName={languageLabel(catalog, draft.language || catalog.defaults.language)}
              value={draft.sttModel}
              onChange={(v) => setField('sttModel', v)}
            />
          ) : stage === 'llm' && provider?.id === 'openrouter' ? (
            <OpenRouterModelField
              defaultModel={provider.models[0]?.id ?? ''}
              hasOwnKey={Boolean(keys?.[provider.keyProvider ?? provider.id]?.configured)}
              value={draft.llmModel}
              onChange={(v) => setField('llmModel', v)}
            />
          ) : stage === 'llm' && provider?.id === 'groq' ? (
            <GroqModelField
              provider={provider}
              hasOwnKey={Boolean(keys?.[provider.keyProvider ?? provider.id]?.configured)}
              value={draft.llmModel}
              onChange={(v) => setField('llmModel', v)}
            />
          ) : stage === 'llm' && (provider?.models.length ?? 0) > 1 ? (
            <LlmModelField
              provider={provider!}
              hasOwnKey={Boolean(keys?.[provider?.keyProvider ?? provider?.id ?? '']?.configured)}
              value={draft.llmModel}
              onChange={(v) => setField('llmModel', v)}
            />
          ) : (
            <Field label="Model" hint={`The model this ${meta.code} integration runs.`}>
              <Select value={provider?.models[0]?.id ?? ''} disabled onChange={() => undefined}>
                {(provider?.models ?? []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {stage === 'llm' && provider?.capabilities?.temperature && (
            <TemperatureField value={draft.llmTemperature} onChange={(v) => setField('llmTemperature', v)} />
          )}
          {stage === 'stt' && provider?.capabilities?.keywords && (
            <Field label="Keywords" hint="Boosts recognition of words the agent should hear correctly. Comma-separated.">
              <Input
                value={draft.sttKeywords}
                onChange={(e) => setField('sttKeywords', e.target.value)}
                placeholder="e.g. Yumi, Kotak, EMI"
              />
            </Field>
          )}
        </>
      )}
    </section>
  );
}

/**
 * STT model picker. Only models that transcribe the agent's language are
 * offered; a saved model that can't (nova-2 after switching to Tamil) is shown
 * as the one that will actually run — the server upgrades it the same way.
 */
function SttModelField({
  provider,
  language,
  languageName,
  value,
  onChange,
}: {
  provider: ProviderView;
  language: string;
  languageName: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const usable = sttModelsFor(provider.models, language);
  const effective = usable.find((m) => m.id === value) ?? usable[0];
  const narrowed = usable.length < provider.models.length;
  return (
    <Field
      label="Model"
      hint={
        narrowed
          ? `Only models that transcribe ${languageName} are listed.`
          : 'Newer models hear more languages and accents; Nova-3 is needed for most Indian languages and Hinglish.'
      }
    >
      <Select value={effective?.id ?? ''} onChange={(e) => onChange(e.target.value)}>
        {usable.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/**
 * LLM model picker. The first model is the provider default; premium models
 * (ownKeyOnly) are never run on the platform's keys, so without the account's
 * own key they are marked, and a call using one is refused with that reason.
 */
function LlmModelField({
  provider,
  hasOwnKey,
  value,
  onChange,
  available,
}: {
  provider: ProviderView;
  hasOwnKey: boolean;
  value: string;
  onChange: (value: string) => void;
  /** Model ids the key can run (Groq); unset = no per-key check. */
  available?: string[];
}) {
  const effective = provider.models.find((m) => m.id === value) ?? provider.models[0];
  const premiumWithoutKey = Boolean(effective?.ownKeyOnly) && !hasOwnKey;
  const isAvailable = (id: string) => !available || available.includes(id);
  return (
    <Field
      label="Model"
      hint={
        effective && !isAvailable(effective.id)
          ? `Your ${provider.label} key can't use ${effective.label.split(' — ')[0]}, so calls would fail. Pick another model.`
          : premiumWithoutKey
            ? `${effective.label.split(' — ')[0]} needs your own ${provider.label} key — free minutes only cover the faster models.`
            : 'Smaller models answer faster and cost less; larger ones follow complex prompts better.'
      }
    >
      <Select value={effective?.id ?? ''} onChange={(e) => onChange(e.target.value)}>
        {provider.models.map((m) => (
          <option key={m.id} value={m.id} disabled={!isAvailable(m.id) && m.id !== effective?.id}>
            {!isAvailable(m.id)
              ? `${m.label.split(' — ')[0]} · not available on your key`
              : m.ownKeyOnly && !hasOwnKey
                ? `${m.label} · needs your key`
                : m.label}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/**
 * Groq's model access differs per key (Llama needs sales approval now), so the
 * picker asks which models this account's key can run and greys out the rest.
 * Until it knows, or if it can't tell, every model stays selectable.
 */
function GroqModelField(props: {
  provider: ProviderView;
  hasOwnKey: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  const [available, setAvailable] = useState<string[] | undefined>();
  useEffect(() => {
    let cancelled = false;
    fetchGroqModels()
      .then((res) => {
        if (!cancelled && res.available) setAvailable(res.available);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [props.hasOwnKey]);
  return <LlmModelField {...props} available={available} />;
}

/**
 * OpenRouter model picker: its free models, listed live (most used first)
 * because the free set changes weekly. '' runs the server default. A saved
 * model that has since left the free list stays selectable so the draft isn't
 * silently changed; without an own key the server refuses it if it's paid now.
 */
function OpenRouterModelField({
  defaultModel,
  hasOwnKey,
  value,
  onChange,
}: {
  defaultModel: string;
  hasOwnKey: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  const [models, setModels] = useState<OpenRouterFreeModel[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchOpenRouterFreeModels()
      .then((res) => {
        if (cancelled) return;
        setModels(res.models);
        setError(res.error ?? null);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const free = (models ?? []).filter((m) => m.id !== defaultModel);
  const unlisted = value && value !== defaultModel && !free.some((m) => m.id === value);

  return (
    <Field
      label="Model"
      hint={
        error
          ? `${error} The default model still works.`
          : hasOwnKey
            ? 'OpenRouter’s free models, most used first. On your key: 20 requests/min and 50/day (1,000/day once you have bought $10 of credits). Each reply is at least one request.'
            : `OpenRouter’s free models, most used first. Only free models run on ${APP_NAME}'s OpenRouter key, with a shared daily limit. Add your own free OpenRouter key for your own limit.`
      }
    >
      <Select value={value} onChange={(e) => onChange(e.target.value)} disabled={models === null && !error}>
        <option value="">Default · {defaultModel}</option>
        {unlisted && <option value={value}>{value} · no longer free</option>}
        {/* Flat: the shared Select reads direct <option> children only (no optgroup). */}
        {free.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/** Every existing TTS control: model, voice (presets, live library, custom id), speed and per-provider options. */
function TtsSettings({
  catalog,
  draft,
  setField,
  live,
  notes,
}: {
  catalog: VoiceCatalog;
  draft: AgentDraft;
  setField: <K extends keyof AgentDraft>(key: K, value: AgentDraft[K]) => void;
  live: LiveVoicesState;
  notes: string[];
}) {
  const language = draft.language || undefined;
  const providerId = draft.voice.provider || catalog.defaults.tts;
  const provider = getTtsProvider(catalog, providerId);
  const models = modelsFor(provider, language);
  const model = models.find((m) => m.id === draft.voice.model) ?? models[0];
  // Catalog presets first, then the account's live library (deduped).
  const presets = voicesFor(model, language);
  const voices = [...presets, ...live.voices.filter((v) => !presets.some((p) => p.id === v.id))];
  const isCustomVoice = Boolean(draft.voice.voiceId && !voices.some((v) => v.id === draft.voice.voiceId));

  const setVoice = (patch: Partial<VoiceConfig>) =>
    setField('voice', { ...draft.voice, provider: providerId, ...patch });

  return (
    <>
      <Field
        label="Model"
        hint={
          models.length < (provider?.models.length ?? 0)
            ? 'Only models that support the selected language are listed.'
            : 'Newer models sound better; faster ones start speaking sooner.'
        }
      >
        <Select value={model?.id ?? ''} onChange={(e) => setVoice({ model: e.target.value })}>
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </Select>
      </Field>

      <Field
        label="Voice"
        hint={
          live.status === 'loading'
            ? 'Loading voices from your Cartesia account…'
            : live.error
              ? `${live.error} Showing presets only.`
              : provider?.allowCustomVoiceId
                ? 'Pick a voice, or choose "Custom voice ID" to paste one from your provider dashboard.'
                : 'Preset voices for the selected provider.'
        }
      >
        <Select
          value={isCustomVoice ? CUSTOM_VOICE : draft.voice.voiceId}
          onChange={(e) => setVoice({ voiceId: e.target.value === CUSTOM_VOICE ? '' : e.target.value })}
        >
          {voices.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
          {provider?.allowCustomVoiceId && <option value={CUSTOM_VOICE}>Custom voice ID…</option>}
        </Select>
        {isCustomVoice && (
          <Input
            className="mt-2"
            value={draft.voice.voiceId}
            onChange={(e) => setVoice({ voiceId: e.target.value })}
            placeholder="e.g. 21m00Tcm4TlvDq8ikWAM"
            aria-label="Custom voice ID"
          />
        )}
      </Field>

      <SpeedField provider={provider} voice={draft.voice} onChange={setVoice} />

      {provider?.options
        .filter((opt) => !Array.isArray(opt.models) || opt.models.includes(model?.id))
        .map((opt) => (
          <ProviderOption
            key={String(opt.key)}
            spec={opt}
            value={draft.voice.options?.[String(opt.key)]}
            onChange={(value) => setVoice({ options: { ...draft.voice.options, [String(opt.key)]: value } })}
          />
        ))}

      <PreviewButton draft={draft} voice={{ ...draft.voice, provider: providerId, model: model?.id }} />

      {notes.length > 0 && (
        <div className="flex items-start gap-2 border-t pt-3" style={{ borderColor: 'var(--line)' }}>
          <Info size={15} strokeWidth={2} aria-hidden="true" className="mt-[2px] flex-shrink-0" style={{ color: 'var(--mut)' }} />
          <ul className="m-0 list-none p-0 text-[12.5px] leading-[1.5]" style={{ color: 'var(--mut)' }}>
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/** '' = the provider's own default; the slider only writes once touched. */
function TemperatureField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const set = value !== '';
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex justify-between text-[13px]">
        <span className="font-medium" style={{ color: 'var(--tx)' }}>
          Temperature
        </span>
        <span className="flex items-center gap-2 font-mono" style={{ color: 'var(--mut)' }}>
          {set ? Number(value).toFixed(1) : 'Default'}
          {set && (
            <button type="button" className="text-[12px] font-sans underline" onClick={() => onChange('')}>
              Reset
            </button>
          )}
        </span>
      </span>
      <input
        type="range"
        className="vp-range"
        min={0}
        max={1}
        step={0.1}
        value={set ? Number(value) : 0.7}
        aria-label="Temperature"
        style={{ opacity: set ? 1 : 0.6 }}
        onChange={(e) => onChange(e.target.value)}
      />
      <span className="text-[12px]" style={{ color: 'var(--mut)' }}>
        Lower is more consistent. 0.3–0.5 suits most phone agents.
      </span>
    </div>
  );
}

/**
 * Plays the agent's greeting (else a server sample) with the unsaved voice
 * settings. `{{var}}` placeholders take their defaults so the sample doesn't
 * read braces aloud.
 */
function PreviewButton({ draft, voice }: { draft: AgentDraft; voice: VoiceConfig }) {
  const [state, setState] = useState<'idle' | 'loading' | 'playing'>('idle');
  const [error, setError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => () => audioRef.current?.pause(), []);

  const play = async () => {
    if (state === 'playing') {
      audioRef.current?.pause();
      setState('idle');
      return;
    }
    setError(null);
    setState('loading');
    const text = draft.greeting
      .replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, name: string) => draft.variableDefaults[name] ?? '')
      .trim()
      .slice(0, 300);
    try {
      const blob = await previewVoice(voice, draft.language || undefined, text || undefined);
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = audio.onpause = () => {
        URL.revokeObjectURL(url);
        setState('idle');
      };
      await audio.play();
      setState('playing');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview failed');
      setState('idle');
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        className="btn btn--secondary btn--sm self-start"
        onClick={() => void play()}
        disabled={state === 'loading' || !voice.provider}
      >
        {state === 'playing' ? <Square size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
        {state === 'loading' ? 'Generating…' : state === 'playing' ? 'Stop' : 'Preview voice'}
      </button>
      <span className="text-[12px]" style={{ color: error ? 'var(--bad)' : 'var(--mut)' }} role={error ? 'alert' : undefined}>
        {error ?? (draft.greeting.trim() ? 'Speaks your greeting with these settings.' : 'Speaks a short sample with these settings.')}
      </span>
    </div>
  );
}

/**
 * Speed bounds come from the registry. A provider without speed control keeps
 * the slider visible but disabled at 40% with a note, so the gap is explicit.
 */
function SpeedField({
  provider,
  voice,
  onChange,
}: {
  provider: TtsProviderEntry | undefined;
  voice: VoiceConfig;
  onChange: (patch: Partial<VoiceConfig>) => void;
}) {
  const range = provider?.speedRange;
  const speed = voice.speed ?? 1;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex justify-between text-[13px]">
        <span className="font-medium" style={{ color: 'var(--tx)' }}>
          Speaking speed
        </span>
        <span className="font-mono" style={{ color: 'var(--mut)' }}>
          {range ? `${speed.toFixed(2)}×` : '—'}
        </span>
      </span>
      <input
        type="range"
        className="vp-range"
        min={range?.min ?? 0.5}
        max={range?.max ?? 2}
        step={0.05}
        value={range ? speed : 1}
        disabled={!range}
        aria-label="Speaking speed"
        style={{ opacity: range ? 1 : 0.4 }}
        onChange={(e) => onChange({ speed: Number(e.target.value) })}
      />
      <span className="text-[12px]" style={{ color: 'var(--mut)' }}>
        {range
          ? `${range.min}× to ${range.max}×. 1.0× is the provider's normal pace.`
          : `${provider?.label ?? 'This provider'} has no speed control.`}
      </span>
    </div>
  );
}

/**
 * Provider-specific knobs rendered from their registry spec (ElevenLabs
 * stability, Rumik description/tone/style/pace, …), so adding one to the
 * backend needs no change here.
 */
function ProviderOption({
  spec,
  value,
  onChange,
}: {
  spec: Record<string, unknown>;
  value: number | string | boolean | undefined;
  onChange: (value: number | string) => void;
}) {
  const label = String(spec.label);
  const hint = spec.hint ? String(spec.hint) : undefined;

  if (spec.type === 'enum' && Array.isArray(spec.values)) {
    const current = typeof value === 'string' ? value : String(spec.default);
    return (
      <Field label={label} hint={hint}>
        <Select value={current} aria-label={label} onChange={(e) => onChange(e.target.value)}>
          {spec.values.map((v) => (
            <option key={String(v)} value={String(v)}>
              {String(v)[0].toUpperCase() + String(v).slice(1)}
            </option>
          ))}
        </Select>
      </Field>
    );
  }

  if (spec.type === 'text') {
    return (
      <Field label={label} hint={hint}>
        <Textarea
          rows={3}
          maxLength={Number(spec.maxLength) || undefined}
          value={typeof value === 'string' ? value : ''}
          placeholder={String(spec.default)}
          aria-label={label}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
    );
  }

  if (spec.type !== 'number') return null;
  const min = Number(spec.min);
  const max = Number(spec.max);
  const current = typeof value === 'number' ? value : Number(spec.default);
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex justify-between text-[13px]">
        <span className="font-medium" style={{ color: 'var(--tx)' }}>
          {label}
        </span>
        <span className="font-mono" style={{ color: 'var(--mut)' }}>
          {current}
        </span>
      </span>
      <input
        type="range"
        className="vp-range"
        min={min}
        max={max}
        step={Number(spec.step) || 0.05}
        value={current}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {hint && (
        <span className="text-[12px]" style={{ color: 'var(--mut)' }}>
          {hint}
        </span>
      )}
    </div>
  );
}

// ─── Data hooks ───────────────────────────────────────────────────────────────

/**
 * Per-workspace key status. null when unavailable (memory mode has no BYOK
 * keys), in which case only providers that run on the platform key show as
 * connected.
 */
function useAccountKeys(): KeysResponse | null {
  const [keys, setKeys] = useState<KeysResponse | null>(null);
  useEffect(() => {
    let active = true;
    fetchKeys()
      .then((k) => active && setKeys(k))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  return keys;
}

type LiveVoice = { id: string; label: string };
interface LiveVoicesState {
  status: 'idle' | 'loading' | 'done';
  voices: LiveVoice[];
  error?: string;
}

/**
 * Providers whose voice library is listed live from the account (only
 * Cartesia today — the static catalog carries a single Cartesia preset).
 * A failure degrades to presets plus a pasted id, never blocks the form.
 */
function useLiveVoices(providerId: string, language: string | undefined): LiveVoicesState {
  const [state, setState] = useState<LiveVoicesState>({ status: 'idle', voices: [] });

  useEffect(() => {
    if (providerId !== 'cartesia') {
      setState({ status: 'idle', voices: [] });
      return;
    }
    let cancelled = false;
    setState({ status: 'loading', voices: [] });
    fetchCartesiaVoices(language)
      .then((r) => !cancelled && setState({ status: 'done', voices: r.voices, error: r.error }))
      .catch((err: Error) => !cancelled && setState({ status: 'done', voices: [], error: err.message }));
    return () => {
      cancelled = true;
    };
  }, [providerId, language]);

  return state;
}
