/**
 * Voice configuration, provider-agnostic in shape with a provider-specific
 * `options` bag. `voiceId` is meaningful only inside `provider` — that coupling
 * is the whole point of this type, and why the old flat
 * `{ ttsProvider, voiceId }` pair was replaced.
 */
export interface VoiceConfig {
  /** A TTS provider id registered in the voice catalog. */
  provider: string;
  /** Voice id as the provider understands it. */
  voiceId: string;
  /** TTS model. Falls back to the provider's catalog default when unset. */
  model?: string;
  /** Normalised playback speed. Clamped to the provider's catalog range. */
  speed?: number;
  /** Provider-specific knobs (e.g. ElevenLabs stability). Validated against the catalog. */
  options?: Record<string, number | string | boolean>;
  // Reserved: cross-provider fallback lands here without a schema change.
  // fallback?: VoiceConfig[];
}

/**
 * A voice as supplied by a caller: naming the provider is enough, the catalog
 * resolves the rest. Distinct from VoiceConfig, which is the *resolved* form
 * that persistence and synthesis see — everything is filled in by then.
 */
export type VoiceConfigInput = Partial<VoiceConfig> & Pick<VoiceConfig, 'provider'>;
