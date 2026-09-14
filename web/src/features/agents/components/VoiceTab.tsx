'use client';

import { Ear, BrainCircuit, AudioLines, Languages, Check } from 'lucide-react';
import { Field, Input, Select, SegmentedControl } from '@/components/ui/Field';
import { Section, Panel } from '@/components/ui/Section';
import type { AgentDraft } from '../useAgentConfig';
import {
  STT_PROVIDERS,
  LLM_PROVIDERS,
  TTS_PROVIDERS,
  PRESET_VOICES,
  PLATFORM_DEFAULTS,
  LANGUAGES,
  type ProviderOption,
} from '../providers';

const SPEED_OPTIONS: { value: string; label: string }[] = [
  { value: '0.85', label: 'Slower' },
  { value: '', label: 'Default' },
  { value: '1.15', label: 'Faster' },
  { value: '1.3', label: 'Fastest' },
];

/**
 * Voice pipeline configuration, ordered to match the actual signal path:
 * speech in (STT) → reasoning (LLM) → speech out (TTS) → voice + language.
 */
export function VoiceTab({
  draft,
  setField,
}: {
  draft: AgentDraft;
  setField: <K extends keyof AgentDraft>(key: K, value: AgentDraft[K]) => void;
}) {
  const presets = PRESET_VOICES[draft.ttsProvider || PLATFORM_DEFAULTS.tts];
  const activeTtsProvider = draft.ttsProvider || PLATFORM_DEFAULTS.tts;
  const speedSupport: Record<string, string> = {
    openai: 'Supported — 0.25x to 4x.',
    elevenlabs: 'Supported — clamped to 0.7x–1.2x for voice quality.',
    cartesia: 'Not wired yet for this provider — has no effect.',
    pyai: "Not supported by PyAI's Speak API — has no effect.",
  };
  const speedHint =
    speedSupport[activeTtsProvider] ?? 'Provider support varies — verify by listening.';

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
            options={STT_PROVIDERS}
            value={draft.sttProvider}
            defaultId={PLATFORM_DEFAULTS.stt}
            onChange={(v) => setField('sttProvider', v)}
          />
          <ProviderPicker
            stage="Language model"
            icon={BrainCircuit}
            options={LLM_PROVIDERS}
            value={draft.llmProvider}
            defaultId={PLATFORM_DEFAULTS.llm}
            onChange={(v) => setField('llmProvider', v)}
          />
          <ProviderPicker
            stage="Text to speech"
            icon={AudioLines}
            options={TTS_PROVIDERS}
            value={draft.ttsProvider}
            defaultId={PLATFORM_DEFAULTS.tts}
            onChange={(v) => setField('ttsProvider', v)}
          />
        </div>
      </Section>

      <Section title="Voice & language" description="How the agent sounds and which language it speaks.">
        <Panel>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Voice"
              hint={
                presets
                  ? 'Preset voices for the selected provider.'
                  : 'Paste a voice ID from your provider dashboard.'
              }
            >
              {presets ? (
                <Select
                  value={draft.voiceId}
                  onChange={(e) => setField('voiceId', e.target.value)}
                >
                  <option value="">Default ({presets[0]?.id})</option>
                  {presets.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  value={draft.voiceId}
                  onChange={(e) => setField('voiceId', e.target.value)}
                  placeholder="e.g. 21m00Tcm4TlvDq8ikWAM"
                />
              )}
            </Field>

            <Field label="Language" hint="Sets the STT model and TTS locale.">
              <Select
                value={draft.language}
                onChange={(e) => setField('language', e.target.value)}
              >
                <option value="">Default (English)</option>
                {LANGUAGES.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field label="Speaking speed" hint={speedHint} className="mt-4">
            <SegmentedControl
              label="Speaking speed"
              value={draft.voiceSpeed}
              options={SPEED_OPTIONS}
              onChange={(v) => setField('voiceSpeed', v)}
            />
          </Field>

          <div
            className="mt-4 flex items-center gap-2 pt-4"
            style={{ borderTop: '1px solid var(--line-hairline)' }}
          >
            <Languages
              size={16}
              strokeWidth={2}
              aria-hidden="true"
              className="flex-shrink-0"
              style={{ color: 'var(--fg-muted)' }}
            />
            <p className="text-caption leading-body" style={{ color: 'var(--fg-muted)' }}>
              Voice preview and cloning arrive with the audio-sample endpoint. Start a voice
              session to hear the current configuration.
            </p>
          </div>
        </Panel>
      </Section>
    </div>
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
  onChange,
}: {
  stage: string;
  icon: React.ElementType;
  options: ProviderOption[];
  value: string;
  defaultId: string;
  onChange: (value: string) => void;
}) {
  const defaultLabel = options.find((o) => o.id === defaultId)?.label ?? defaultId;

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
          <ProviderCard
            label="Server default"
            note={defaultLabel}
            selected={value === ''}
            onSelect={() => onChange('')}
          />
          {options.map((opt) => (
            <ProviderCard
              key={opt.id}
              label={opt.label}
              note={opt.note}
              requiresKey={opt.requiresKey}
              selected={value === opt.id}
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
