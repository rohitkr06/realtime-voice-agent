'use client';

import { useEffect, useState } from 'react';
import { Ear, BrainCircuit, AudioLines, Info, Check } from 'lucide-react';
import { Field, Input, Select, Textarea } from '@/components/ui/Field';
import { Section, Panel } from '@/components/ui/Section';
import type { AgentDraft } from '../useAgentConfig';
import {
  fetchCartesiaVoices,
  type StageProviderEntry,
  type TtsProviderEntry,
  type VoiceCatalog,
  type VoiceConfig,
} from '@/lib/api/agents';
import { getTtsProvider, modelsFor, voicesFor } from '../voice-catalog';

/**
 * Voice pipeline configuration, ordered to match the actual signal path:
 * speech in (STT) → reasoning (LLM) → speech out (TTS) → voice + language.
 *
 * Every option here comes from the server's voice catalogue. Language sits
 * above the voice controls because it filters them: a model that can't speak
 * the selected language is not offered, and picking one that can't is what
 * used to leave an agent transcribing Hindi and answering in English.
 */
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
  const live = useLiveVoices(draft.voice.provider, draft.language || undefined);

  if (!catalog) {
    return (
      <p className="text-caption" style={{ color: 'var(--fg-muted)' }}>
        Loading voice options…
      </p>
    );
  }

  const language = draft.language || undefined;
  const providerId = draft.voice.provider || catalog.defaults.tts;
  const provider = getTtsProvider(catalog, providerId);
  const models = modelsFor(provider, language);
  const model = models.find((m) => m.id === draft.voice.model) ?? models[0];
  // Catalog presets first, then the account's live library (deduped).
  const presets = voicesFor(model, language);
  const voices = [...presets, ...live.voices.filter((v) => !presets.some((p) => p.id === v.id))];
  const isCustomVoice = Boolean(
    draft.voice.voiceId && !voices.some((v) => v.id === draft.voice.voiceId),
  );

  const setVoice = (patch: Partial<VoiceConfig>) =>
    setField('voice', { ...draft.voice, provider: providerId, ...patch });

  return (
    <div className="flex flex-col gap-8">
      <Section
        title="Pipeline"
        description="Each stage falls back to the server default when left unset. Changes apply to this agent only."
      >
        <div className="flex flex-col gap-3">
          <ProviderPicker
            stage="Speech to text"
            icon={Ear}
            options={catalog.stt}
            value={draft.sttProvider}
            defaultId={catalog.defaults.stt}
            onChange={(v) => setField('sttProvider', v)}
          />
          <ProviderPicker
            stage="Language model"
            icon={BrainCircuit}
            options={catalog.llm}
            value={draft.llmProvider}
            defaultId={catalog.defaults.llm}
            onChange={(v) => setField('llmProvider', v)}
          />
          <ProviderPicker
            stage="Text to speech"
            icon={AudioLines}
            options={catalog.tts}
            value={draft.voice.provider}
            defaultId={catalog.defaults.tts}
            allowDefault={false}
            onChange={(v) => setVoice({ provider: v })}
          />
        </div>
      </Section>

      <Section title="Voice & language" description="How the agent sounds and which language it speaks.">
        <Panel>
          <Field
            label="Language"
            hint="Sets the transcription language, the speech model, and how the agent is told to reply."
          >
            <Select value={draft.language} onChange={(e) => setField('language', e.target.value)}>
              <option value="">Default (English)</option>
              {catalog.languages.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </Select>
          </Field>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field
              label="Speech model"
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
                onChange={(e) =>
                  setVoice({ voiceId: e.target.value === CUSTOM_VOICE ? '' : e.target.value })
                }
              >
                {voices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
                {provider?.allowCustomVoiceId && (
                  <option value={CUSTOM_VOICE}>Custom voice ID…</option>
                )}
              </Select>
              {isCustomVoice && (
                <Input
                  className="mt-2"
                  value={draft.voice.voiceId}
                  onChange={(e) => setVoice({ voiceId: e.target.value })}
                  placeholder="e.g. 21m00Tcm4TlvDq8ikWAM"
                />
              )}
            </Field>
          </div>

          <SpeedField provider={provider} voice={draft.voice} onChange={setVoice} />

          {provider?.options
            .filter((opt) => !Array.isArray(opt.models) || opt.models.includes(model?.id))
            .map((opt) => (
              <ProviderOption
                key={String(opt.key)}
                spec={opt}
                value={draft.voice.options?.[String(opt.key)]}
                onChange={(value) =>
                  setVoice({ options: { ...draft.voice.options, [String(opt.key)]: value } })
                }
              />
            ))}

          {notes.length > 0 && (
            <div
              className="mt-4 flex items-start gap-2 pt-4"
              style={{ borderTop: '1px solid var(--line-hairline)' }}
            >
              <Info
                size={16}
                strokeWidth={2}
                aria-hidden="true"
                className="mt-[2px] flex-shrink-0"
                style={{ color: 'var(--fg-muted)' }}
              />
              <ul className="text-caption leading-body" style={{ color: 'var(--fg-muted)' }}>
                {notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
      </Section>
    </div>
  );
}

const CUSTOM_VOICE = '__custom__';

type LiveVoice = { id: string; label: string };

/**
 * Providers whose voice library is listed live from the account (only
 * Cartesia today — the static catalog carries a single Cartesia preset).
 * A failure degrades to presets plus a pasted id, never blocks the form.
 */
function useLiveVoices(providerId: string, language: string | undefined) {
  const [state, setState] = useState<{
    status: 'idle' | 'loading' | 'done';
    voices: LiveVoice[];
    error?: string;
  }>({ status: 'idle', voices: [] });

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

/** Speed bounds come from the catalogue; a provider without one disables the control. */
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
  if (!range) {
    return (
      <Field
        label="Speaking speed"
        hint={`${provider?.label ?? 'This provider'} has no speed control.`}
        className="mt-4"
      >
        <Input value="1.0x" disabled readOnly />
      </Field>
    );
  }
  return (
    <Field
      label="Speaking speed"
      hint={`${range.min}x to ${range.max}x. 1.0x is the provider's normal pace.`}
      className="mt-4"
    >
      <input
        type="range"
        className="w-full"
        min={range.min}
        max={range.max}
        step={0.05}
        value={voice.speed ?? 1}
        aria-label="Speaking speed"
        onChange={(e) => onChange({ speed: Number(e.target.value) })}
      />
      <span className="text-caption" style={{ color: 'var(--fg-muted)' }}>
        {(voice.speed ?? 1).toFixed(2)}x
      </span>
    </Field>
  );
}

/**
 * Provider-specific knobs are rendered from their catalogue spec rather than
 * hardcoded per provider, so adding one to the backend needs no change here.
 * No provider declares a boolean knob yet, so that type renders nothing.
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
      <Field label={label} hint={hint} className="mt-4">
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
      <Field label={label} hint={hint} className="mt-4">
        <Textarea
          rows={2}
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
    <Field label={label} hint={hint} className="mt-4">
      <input
        type="range"
        className="w-full"
        min={min}
        max={max}
        step={Number(spec.step) || 0.05}
        value={current}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="text-caption" style={{ color: 'var(--fg-muted)' }}>
        {current}
      </span>
    </Field>
  );
}

/**
 * One pipeline stage as a row of selectable cards. Cards beat a select here:
 * the option count is small and each option carries a differentiator worth
 * showing without a click.
 */
function ProviderPicker({
  stage,
  icon: Icon,
  options,
  value,
  defaultId,
  allowDefault = true,
  onChange,
}: {
  stage: string;
  icon: React.ElementType;
  options: (StageProviderEntry | TtsProviderEntry)[];
  value: string;
  defaultId: string;
  /** TTS has no "server default" card — the provider is part of the voice. */
  allowDefault?: boolean;
  onChange: (value: string) => void;
}) {
  const defaultLabel = options.find((o) => o.id === defaultId)?.label ?? defaultId;
  const selected = value || (allowDefault ? '' : defaultId);

  return (
    <Panel>
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <Icon size={16} strokeWidth={2} aria-hidden="true" style={{ color: 'var(--fg-muted)' }} />
          <span className="text-caption font-medium" style={{ color: 'var(--fg-strong)' }}>
            {stage}
          </span>
        </div>

        <div
          role="radiogroup"
          aria-label={stage}
          className="grid gap-3"
          style={{ gridTemplateColumns: `repeat(auto-fit, minmax(148px, 1fr))` }}
        >
          {allowDefault && (
            <ProviderCard
              label="Server default"
              note={defaultLabel}
              selected={selected === ''}
              onSelect={() => onChange('')}
            />
          )}
          {options.map((opt) => (
            <ProviderCard
              key={opt.id}
              label={opt.label}
              note={opt.note}
              requiresKey={opt.requiresKey}
              selected={selected === opt.id}
              onSelect={() => onChange(opt.id)}
            />
          ))}
        </div>
      </div>
    </Panel>
  );
}

/**
 * Selected state on an option card is an ink border, a stepped grey fill, and an
 * ink check badge — three monochrome signals. An accent border here is the most
 * tempting colour-as-chrome move in the language; selection is chrome.
 */
const PICKER_BASE =
  'flex cursor-pointer text-left transition-colors duration-[var(--duration-hover)] rounded-md border';

function pickerStyle(selected: boolean): React.CSSProperties {
  return {
    borderColor: selected ? 'var(--fg-ink)' : 'var(--line-hairline)',
    background: selected ? 'var(--surface-selected)' : 'var(--surface-card)',
  };
}

/** 18px ink pill with an inverted glyph. Never a status colour — this is not "healthy". */
function CheckBadge() {
  return (
    <span
      aria-hidden="true"
      className="flex flex-shrink-0 items-center justify-center rounded-full"
      style={{
        width: 18,
        height: 18,
        background: 'var(--fg-ink)',
        color: 'var(--fg-on-ink)',
      }}
    >
      <Check size={12} strokeWidth={2.4} />
    </span>
  );
}

function ProviderCard({
  label,
  note,
  requiresKey,
  selected,
  onSelect,
}: {
  label: string;
  note: string;
  requiresKey?: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={`${PICKER_BASE} flex-col items-start gap-1 px-3 py-3 ${
        selected ? '' : 'hover:border-[var(--line-strong)]'
      }`}
      style={pickerStyle(selected)}
    >
      <span className="flex w-full items-center justify-between gap-2">
        <span className="text-nav font-medium" style={{ color: 'var(--fg-ink)' }}>
          {label}
        </span>
        {selected && <CheckBadge />}
      </span>
      <span className="text-caption leading-body" style={{ color: 'var(--fg-muted)' }}>
        {note}
        {requiresKey && ' · needs key'}
      </span>
    </button>
  );
}
