'use client';

import { Ear, BrainCircuit, AudioLines, Languages, Check } from 'lucide-react';
import { Field, Input, Select } from '@/components/ui/Field';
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

          {/* Voice preview is a future capability — stated, not faked. */}
          <div
            className="mt-4 flex items-center gap-2.5 pt-3.5"
            style={{ borderTop: '1px solid var(--color-border)' }}
          >
            <Languages size={12} strokeWidth={2} style={{ color: 'var(--color-text-faint)' }} />
            <p className="text-[11.5px]" style={{ color: 'var(--color-text-faint)' }}>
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
          <Icon size={13} strokeWidth={2} style={{ color: 'var(--color-accent)' }} />
          <span
            className="text-[12px] font-[550] tracking-[-0.005em]"
            style={{ color: 'var(--color-text)' }}
          >
            {stage}
          </span>
        </div>

        <div
          role="radiogroup"
          aria-label={stage}
          className="grid gap-2"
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
      className="group relative flex cursor-pointer flex-col items-start gap-1 rounded-[9px] px-3 py-2.5 text-left transition-all duration-[160ms]"
      style={{
        background: selected ? 'var(--color-accent-subtle)' : 'var(--color-surface)',
        border: `1px solid ${selected ? 'var(--color-accent-border)' : 'var(--color-border)'}`,
      }}
      onMouseEnter={(e) => {
        if (!selected) e.currentTarget.style.borderColor = 'var(--color-border-strong)';
      }}
      onMouseLeave={(e) => {
        if (!selected) e.currentTarget.style.borderColor = 'var(--color-border)';
      }}
    >
      <span className="flex w-full items-center justify-between gap-2">
        <span
          className="text-[12.5px] font-[500]"
          style={{ color: selected ? 'var(--color-accent)' : 'var(--color-text)' }}
        >
          {label}
        </span>
        {selected && (
          <Check size={11} strokeWidth={2.8} style={{ color: 'var(--color-accent)' }} />
        )}
      </span>
      <span
        className="text-[11px] leading-[1.4]"
        style={{ color: 'var(--color-text-faint)' }}
      >
        {note}
        {requiresKey && ' · needs key'}
      </span>
    </button>
  );
}
