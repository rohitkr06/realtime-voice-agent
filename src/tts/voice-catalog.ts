import { BadRequestException } from '@nestjs/common';
import { VoiceConfig } from '../common/types/voice-config.types';
import { llmPricing, sttPricePerMin, ttsPricePerMin } from '../cost/cost-estimate';
import { OPENAI_LLM_MODEL } from '../llm/providers/openai-llm.provider';
import { DEFAULT_MODEL as CLAUDE_LLM_MODEL } from '../llm/providers/claude-llm.provider';
import { OPENROUTER_DEFAULT_MODEL } from '../llm/providers/openrouter-llm.provider';
import { isOpenRouterModelId } from '../llm/openrouter-models';
import { GROQ_DEFAULT_MODEL } from '../llm/providers/groq-llm.provider';

/**
 * The single source of truth for which TTS providers, models, voices and
 * tuning knobs exist. The providers in `providers/` import their defaults and
 * bounds from here, the agents API validates against it, and the web app
 * renders its pickers from it via GET /voice-catalog — so a new provider is
 * one entry here plus its implementation, and nothing else duplicates the list.
 *
 * Deliberately static rather than a live per-provider voice API: with four
 * providers, a proxy would add a cache and a failure mode to save an
 * occasional edit. The shape below is what a live fetch would return, so
 * swapping the source later is a handler change and nothing else.
 */

/** Language codes are ISO 639-1, matching what Deepgram/PyAI STT already receive. */
export const ANY_LANGUAGE = '*';

export interface VoiceCatalogEntry {
  id: string;
  label: string;
  gender?: 'male' | 'female' | 'neutral';
  /** Omitted = inherits the model's languages. */
  languages?: string[];
}

export interface TtsModelEntry {
  id: string;
  label: string;
  /** ISO 639-1 codes, or [ANY_LANGUAGE] when the model handles any language. */
  languages: string[];
  voices: VoiceCatalogEntry[];
}

interface TtsOptionBase {
  key: string;
  label: string;
  hint?: string;
  /**
   * Model ids the option applies to; omitted = every model. Only drives what
   * the UI shows — a stored value for another model is kept (so switching
   * back restores it) and simply not sent by the provider.
   */
  models?: string[];
}

export type TtsOptionSpec = TtsOptionBase &
  (
    | { type: 'number'; min: number; max: number; step: number; default: number }
    | { type: 'enum'; values: string[]; default: string }
    | { type: 'boolean'; default: boolean }
    | { type: 'text'; default: string; maxLength: number }
  );

/**
 * What the Voice tab needs to compare providers within a stage. Registry data,
 * never UI constants: adding a provider means adding these fields here.
 */
export interface ProviderMeta {
  /**
   * Typical time to first output, ms.
   * ponytail: static published/observed figures; replace with each provider's
   * measured p50 from call analytics once stage latency is recorded per provider.
   */
  latencyMs: number;
  /** USD per minute of conversation; null when there is no published rate. */
  pricePerMin: number | null;
  /** Emits output incrementally rather than after the whole request. */
  streaming: boolean;
  /** Account key this provider runs on (AccountService.PROVIDER_NAMES). */
  keyProvider: string;
}

export interface TtsProviderCatalogEntry extends ProviderMeta {
  id: string;
  label: string;
  note: string;
  requiresKey: boolean;
  models: TtsModelEntry[];
  defaultModel: string;
  /** null = the provider has no speed control; the UI disables it and we never send one. */
  speedRange: { min: number; max: number } | null;
  options: TtsOptionSpec[];
  /** True when a voice id outside the catalog (a cloned/custom voice) is usable. */
  allowCustomVoiceId: boolean;
}

/** OpenAI's voices are model-independent, so the same list serves every model. */
const OPENAI_VOICES: VoiceCatalogEntry[] = [
  { id: 'alloy', label: 'Alloy — neutral, balanced', gender: 'neutral' },
  { id: 'echo', label: 'Echo — warm, measured', gender: 'male' },
  { id: 'fable', label: 'Fable — expressive, bright', gender: 'neutral' },
  { id: 'onyx', label: 'Onyx — deep, authoritative', gender: 'male' },
  { id: 'nova', label: 'Nova — energetic, youthful', gender: 'female' },
  { id: 'shimmer', label: 'Shimmer — soft, airy', gender: 'female' },
  { id: 'ash', label: 'Ash — calm, grounded', gender: 'male' },
  { id: 'sage', label: 'Sage — even, unhurried', gender: 'female' },
  { id: 'coral', label: 'Coral — friendly, upbeat', gender: 'female' },
];

/** ElevenLabs stock voices. Custom/cloned ids are allowed alongside these. */
const ELEVENLABS_VOICES: VoiceCatalogEntry[] = [
  { id: '21m00Tcm4TlvDq8ikWAM', label: 'Rachel — calm, narrative', gender: 'female' },
  { id: 'AZnzlk1XvdvUeBnXmlld', label: 'Domi — strong, confident', gender: 'female' },
  { id: 'EXAVITQu4vr4xnSDxMaL', label: 'Bella — soft, young', gender: 'female' },
  { id: 'ErXwobaYiN019PkySvjV', label: 'Antoni — warm, well-rounded', gender: 'male' },
  { id: 'MF3mGyEYCl7XYWbV9V6O', label: 'Elli — bright, emotional', gender: 'female' },
  { id: 'TxGEqnHWrfWFTfGW9XjX', label: 'Josh — deep, young', gender: 'male' },
  { id: 'VR6AewLTigWG4xSOukaG', label: 'Arnold — crisp, assertive', gender: 'male' },
  { id: 'pNInz6obpgDQGcFmaJgB', label: 'Adam — deep, narrative', gender: 'male' },
  { id: 'yoZ06aMxZJJ28mfd3POQ', label: 'Sam — dynamic, casual', gender: 'male' },
];

/** Rumik Silk preset speakers (Muga / Mulberry 1.5). https://docs.rumik.ai/api-reference */
const RUMIK_VOICES: VoiceCatalogEntry[] = [
  ...['ira', 'siya', 'aisha', 'zoya', 'emma', 'mia', 'sophia', 'ava'].map((id) => ({
    id,
    label: `${id[0].toUpperCase()}${id.slice(1)} — female`,
    gender: 'female' as const,
  })),
  ...['lucas', 'noah', 'theo', 'adam'].map((id) => ({
    id,
    label: `${id[0].toUpperCase()}${id.slice(1)} — male`,
    gender: 'male' as const,
  })),
];

/**
 * Mulberry 1.6 has four speakers and picks the language from the text's
 * script — there is no language field. ISO 639-1 where one exists, 639-2
 * otherwise (Bodo, Dogri, Konkani, Maithili, Manipuri, Santali). Only codes
 * also in LANGUAGES are selectable today; the rest are declared so widening
 * LANGUAGES (it also drives STT) needs no change here.
 */
const RUMIK_MULBERRY_16_LANGUAGES = [
  'as', 'bn', 'brx', 'doi', 'en', 'gu', 'hi', 'kn', 'ks', 'kok', 'mai',
  'ml', 'mni', 'mr', 'ne', 'or', 'pa', 'sa', 'sat', 'ta', 'te', 'ur',
];

/**
 * Sarvam Bulbul v3 speakers (lowercase ids; the API is case-sensitive).
 * https://docs.sarvam.ai/api/getting-started/models/bulbul — the docs give no
 * genders, so none are guessed here.
 */
const SARVAM_VOICES: VoiceCatalogEntry[] = [
  'shubh', 'aditya', 'ritu', 'priya', 'neha', 'rahul', 'pooja', 'rohan',
  'simran', 'kavya', 'amit', 'dev', 'ishita', 'shreya', 'ratan', 'varun',
  'manan', 'sumit', 'roopa', 'kabir', 'aayan', 'ashutosh', 'advait', 'anand',
  'tanya', 'tarun', 'sunny', 'mani', 'gokul', 'vijay', 'shruti', 'suhani',
  'mohit', 'kavitha', 'rehan', 'soham', 'rupali',
].map((id) => ({ id, label: `${id[0].toUpperCase()}${id.slice(1)}` }));

/** Bulbul v3's languages (10 Indian + English); Odia is `or` here, `od-IN` there. */
const SARVAM_LANGUAGES = ['en', 'hi', 'bn', 'ta', 'te', 'gu', 'kn', 'ml', 'mr', 'pa', 'or'];

export const TTS_CATALOG: TtsProviderCatalogEntry[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    note: 'Nine preset voices',
    requiresKey: false,
    latencyMs: 300,
    pricePerMin: ttsPricePerMin('openai'),
    streaming: true,
    keyProvider: 'openai',
    defaultModel: 'tts-1',
    models: [
      { id: 'tts-1', label: 'tts-1 — fastest', languages: [ANY_LANGUAGE], voices: OPENAI_VOICES },
      { id: 'tts-1-hd', label: 'tts-1-hd — higher fidelity', languages: [ANY_LANGUAGE], voices: OPENAI_VOICES },
      {
        id: 'gpt-4o-mini-tts',
        label: 'gpt-4o-mini-tts — most natural',
        languages: [ANY_LANGUAGE],
        voices: OPENAI_VOICES,
      },
    ],
    speedRange: { min: 0.25, max: 4.0 },
    options: [],
    allowCustomVoiceId: false,
  },
  {
    id: 'cartesia',
    label: 'Cartesia',
    note: 'Native PCM, fastest playback, word timings',
    requiresKey: true,
    latencyMs: 90,
    pricePerMin: ttsPricePerMin('cartesia'),
    streaming: true,
    keyProvider: 'cartesia',
    defaultModel: 'sonic-3.6',
    models: [
      {
        id: 'sonic-3.6',
        label: 'Sonic 3.6',
        languages: [ANY_LANGUAGE],
        voices: [
          { id: 'a0e99841-438c-4a64-b679-ae501e7d6091', label: 'Barbershop Man', gender: 'male' },
        ],
      },
      {
        id: 'sonic-3.5',
        label: 'Sonic 3.5',
        languages: [ANY_LANGUAGE],
        voices: [
          { id: 'a0e99841-438c-4a64-b679-ae501e7d6091', label: 'Barbershop Man', gender: 'male' },
        ],
      },
    ],
    speedRange: { min: 0.6, max: 1.5 },
    options: [],
    allowCustomVoiceId: true,
  },
  {
    id: 'elevenlabs',
    label: 'ElevenLabs',
    note: 'Highest voice quality',
    requiresKey: true,
    latencyMs: 250,
    pricePerMin: ttsPricePerMin('elevenlabs'),
    streaming: true,
    keyProvider: 'elevenlabs',
    // eleven_turbo_v2 is English-only. Kept as the default because it is what
    // this codebase has always sent; selecting a non-English agent language
    // moves the model to a multilingual one via reconcileVoiceConfig.
    defaultModel: 'eleven_turbo_v2',
    models: [
      { id: 'eleven_turbo_v2', label: 'Turbo v2 — English only, lowest latency', languages: ['en'], voices: ELEVENLABS_VOICES },
      { id: 'eleven_turbo_v2_5', label: 'Turbo v2.5 — multilingual, low latency', languages: [ANY_LANGUAGE], voices: ELEVENLABS_VOICES },
      { id: 'eleven_flash_v2_5', label: 'Flash v2.5 — multilingual, fastest', languages: [ANY_LANGUAGE], voices: ELEVENLABS_VOICES },
      { id: 'eleven_multilingual_v2', label: 'Multilingual v2 — highest quality', languages: [ANY_LANGUAGE], voices: ELEVENLABS_VOICES },
    ],
    // Wider ranges are accepted by the API, but the docs note quality degrades
    // noticeably outside this span.
    speedRange: { min: 0.7, max: 1.2 },
    options: [
      {
        key: 'stability',
        label: 'Stability',
        hint: 'Lower is more expressive and more variable between takes.',
        type: 'number',
        min: 0,
        max: 1,
        step: 0.05,
        default: 0.5,
      },
      {
        key: 'similarityBoost',
        label: 'Similarity boost',
        hint: 'How closely the output tracks the original voice.',
        type: 'number',
        min: 0,
        max: 1,
        step: 0.05,
        default: 0.75,
      },
    ],
    allowCustomVoiceId: true,
  },
  {
    id: 'pyai',
    label: 'PyAI',
    note: 'Speak — streaming',
    requiresKey: true,
    latencyMs: 200,
    pricePerMin: ttsPricePerMin('pyai'),
    streaming: true,
    keyProvider: 'pyai',
    defaultModel: 'pyai-speak',
    models: [
      {
        id: 'pyai-speak',
        label: 'Speak',
        languages: [ANY_LANGUAGE],
        voices: [{ id: 'stock_dorit_en_us', label: 'Dorit (en-US)', gender: 'female', languages: ['en'] }],
      },
    ],
    // Speak rejects `speed` with 400 unsupported_parameter — not merely ignored.
    speedRange: null,
    options: [],
    allowCustomVoiceId: true,
  },
  {
    id: 'rumik',
    label: 'Rumik',
    note: 'Expressive Indian voices — Hindi, Hinglish, 22 Indian languages',
    requiresKey: true,
    latencyMs: 180,
    pricePerMin: ttsPricePerMin('rumik'),
    streaming: true,
    keyProvider: 'rumik',
    // Rumik's own guidance: Mulberry for low-latency conversation, Muga for
    // maximum expressiveness (it synthesises whole paragraphs, not tokens).
    defaultModel: 'mulberry',
    models: [
      {
        id: 'mulberry',
        label: 'Silk Mulberry 1.5 — fastest, Hindi & English',
        languages: ['en', 'hi'],
        voices: RUMIK_VOICES,
      },
      {
        id: 'muga',
        label: 'Silk Muga 1 — most expressive, Hindi & English',
        languages: ['en', 'hi'],
        voices: RUMIK_VOICES,
      },
      {
        id: 'mulberry-1.6',
        label: 'Silk Mulberry 1.6 — 22 Indian languages',
        languages: RUMIK_MULBERRY_16_LANGUAGES,
        voices: RUMIK_VOICES.filter((v) => ['ira', 'aisha', 'siya', 'zoya'].includes(v.id)),
      },
    ],
    speedRange: null, // No speed field; Mulberry 1.6 takes "fast pace" via Pace below.
    options: [
      {
        key: 'description',
        label: 'Voice description',
        hint: 'Natural-language steering, e.g. "a female 30s hindi voice, smooth timbre, conversational pacing, like a podcast host".',
        type: 'text',
        default: 'a warm 30s voice, smooth timbre, conversational pacing, friendly casual register',
        maxLength: 300,
        models: ['mulberry'],
      },
      {
        key: 'tone',
        label: 'Tone',
        hint: 'Muga reads every sentence in this tone unless the text already starts with a [tone] tag.',
        type: 'enum',
        values: ['neutral', 'happy', 'excited', 'sad', 'angry', 'whisper'],
        default: 'neutral',
        models: ['muga'],
      },
      {
        key: 'style',
        label: 'Style',
        type: 'enum',
        values: ['professional', 'neutral', 'happy', 'excited', 'sad', 'angry', 'whisper'],
        default: 'professional',
        models: ['mulberry-1.6'],
      },
      {
        key: 'pace',
        label: 'Pace',
        type: 'enum',
        values: ['steady', 'fast'],
        default: 'steady',
        models: ['mulberry-1.6'],
      },
    ],
    allowCustomVoiceId: false,
  },
  {
    id: 'sarvam',
    label: 'Sarvam',
    note: 'Bulbul v3: 10 Indian languages + English, code-mixed text',
    requiresKey: true,
    latencyMs: 250,
    pricePerMin: ttsPricePerMin('sarvam'),
    streaming: true,
    keyProvider: 'sarvam',
    defaultModel: 'bulbul:v3',
    // bulbul:v2 is deprecated; the API rejects it.
    models: [
      { id: 'bulbul:v3', label: 'Bulbul v3', languages: SARVAM_LANGUAGES, voices: SARVAM_VOICES },
    ],
    speedRange: { min: 0.5, max: 2.0 }, // sent as `pace`
    options: [
      {
        key: 'temperature',
        label: 'Expressiveness',
        hint: 'Higher sounds livelier and varies more between takes.',
        type: 'number',
        min: 0.01,
        max: 1,
        step: 0.05,
        default: 0.6,
      },
    ],
    allowCustomVoiceId: false,
  },
];

export const DEFAULT_TTS_PROVIDER = 'openai';

/**
 * The rest of the Voice tab's metadata. It lives here rather than in a second
 * file because the tab fetches one payload, and splitting it would recreate
 * the duplication this module exists to remove.
 */
export interface StageProviderEntry extends ProviderMeta {
  id: string;
  label: string;
  note: string;
  requiresKey?: boolean;
  /**
   * The model(s) the provider runs, first = default. An STT model may narrow
   * the provider's languages (Deepgram nova-2 vs nova-3); the Voice tab only
   * offers models that transcribe the agent's language.
   */
  models: {
    id: string;
    label: string;
    languages?: string[];
    /** STT: this model's price, when it differs from the provider's. */
    pricePerMin?: number | null;
    /** STT: a language billed at another rate (Hinglish = code-switching). */
    pricePerMinByLanguage?: Record<string, number | null>;
    /** LLM: per-1k-prompt-token part of this model's price (see llmPricing). */
    promptPricePerMinPer1kTokens?: number | null;
    /** Never run on the operator's keys (free calls): the account's own key is required. */
    ownKeyOnly?: boolean;
  }[];
  /** LLM: added to `pricePerMin` per 1,000 system-prompt tokens (see llmPricing). */
  promptPricePerMinPer1kTokens?: number | null;
  /** ISO 639-1 codes it transcribes; [ANY_LANGUAGE] for any; null = language-agnostic (LLM). */
  languages: string[] | null;
  /** Per-agent settings this integration honours; the Voice tab shows only these. */
  capabilities?: { temperature?: boolean; keywords?: boolean };
}

/**
 * Hinglish — Hindi and English mixed in one sentence, the way most Indian
 * callers actually talk. Not an ISO code: STT hears it with Deepgram's
 * code-switching (`language=multi`), TTS speaks it with Hindi voices, and the
 * LLM is told to reply in the same mix. See sttLanguageFor / voiceLanguage.
 */
export const HINGLISH = 'hinglish';

/** Deepgram languages per model — https://developers.deepgram.com/docs/models-languages-overview */
const DEEPGRAM_NOVA_2_LANGUAGES = ['en', 'es', 'fr', 'de', 'pt', 'hi', 'ja', 'ko', 'zh'];
const DEEPGRAM_NOVA_3_LANGUAGES = [
  ...DEEPGRAM_NOVA_2_LANGUAGES,
  // Indian languages nova-2 does not have (no Malayalam or Odia on either).
  'bn', 'ta', 'te', 'mr', 'gu', 'kn', 'pa', 'as', 'ne', 'ur',
  HINGLISH,
];

export const STT_PROVIDERS: StageProviderEntry[] = [
  {
    id: 'deepgram',
    label: 'Deepgram',
    note: 'Streaming, lowest latency',
    latencyMs: 150,
    pricePerMin: sttPricePerMin('deepgram'),
    streaming: true,
    keyProvider: 'deepgram',
    models: [
      {
        id: 'nova-2',
        label: 'Nova-2',
        languages: DEEPGRAM_NOVA_2_LANGUAGES,
        pricePerMin: sttPricePerMin('deepgram:nova-2'),
      },
      {
        id: 'nova-3',
        label: 'Nova-3 — Indian languages, Hinglish',
        languages: DEEPGRAM_NOVA_3_LANGUAGES,
        pricePerMin: sttPricePerMin('deepgram:nova-3'),
        pricePerMinByLanguage: { [HINGLISH]: sttPricePerMin('deepgram:nova-3:multi') },
      },
    ],
    capabilities: { keywords: true },
    languages: DEEPGRAM_NOVA_3_LANGUAGES,
  },
  {
    id: 'pyai',
    label: 'PyAI',
    note: 'Hear — streaming, low cost',
    requiresKey: true,
    latencyMs: 220,
    pricePerMin: sttPricePerMin('pyai'),
    streaming: true,
    keyProvider: 'pyai',
    models: [{ id: 'pyai-hear', label: 'Hear' }],
    languages: [ANY_LANGUAGE],
  },
];

/** An LLM entry's price fields for `model`; nulls when its rate is unknown. */
export function llmPriceFields(
  model: string,
): Pick<StageProviderEntry, 'pricePerMin' | 'promptPricePerMinPer1kTokens'> {
  const pricing = llmPricing(model);
  return {
    pricePerMin: pricing?.pricePerMin ?? null,
    promptPricePerMinPer1kTokens: pricing?.promptPricePerMinPer1kTokens ?? null,
  };
}

/** A selectable LLM model, priced from the cost table. First in a list = default. */
function llmModelEntry(id: string, label: string, ownKeyOnly = false) {
  return { id, label, ...llmPriceFields(id), ...(ownKeyOnly ? { ownKeyOnly } : {}) };
}

/**
 * The model an agent's LLM requests run: its saved choice when the provider
 * lists it, else the provider's default (first). Undefined for a provider with
 * nothing to choose, so the integration's own default applies.
 *
 * OpenRouter's list is live (free models change weekly; see
 * openrouter-models.ts), so any well-formed id is kept and OpenRouter itself
 * rejects one that doesn't exist. Undefined runs OPENROUTER_MODEL / the
 * default. Whether the operator's key may run it is checked at call start.
 */
export function llmModelFor(provider: string | undefined, requested: string | undefined) {
  if (provider === 'openrouter') {
    return isOpenRouterModelId(requested) ? requested : undefined;
  }
  const models = LLM_PROVIDERS.find((p) => p.id === provider)?.models ?? [];
  if (models.length < 2) return undefined;
  return (models.find((m) => m.id === requested) ?? models[0]).id;
}

export const LLM_PROVIDERS: StageProviderEntry[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    note: 'GPT models, tool calling',
    latencyMs: 350,
    ...llmPriceFields(OPENAI_LLM_MODEL),
    streaming: true,
    keyProvider: 'openai',
    models: [
      llmModelEntry(OPENAI_LLM_MODEL, 'GPT-4.1 nano — fastest, cheapest'),
      llmModelEntry('gpt-4.1-mini', 'GPT-4.1 mini — smarter, still fast'),
      llmModelEntry('gpt-4o-mini', 'GPT-4o mini'),
      llmModelEntry('gpt-4.1', 'GPT-4.1 — most capable, slower', true),
      llmModelEntry('gpt-4o', 'GPT-4o', true),
    ],
    capabilities: { temperature: true },
    languages: null,
  },
  {
    id: 'claude',
    // Same name as its key row on Settings; the key is an Anthropic key.
    label: 'Anthropic',
    note: 'Claude models, strong instruction following',
    latencyMs: 450,
    ...llmPriceFields(CLAUDE_LLM_MODEL),
    streaming: true,
    keyProvider: 'claude',
    models: [
      llmModelEntry(CLAUDE_LLM_MODEL, 'Claude Haiku 4.5 — fast'),
      llmModelEntry('claude-sonnet-4-5', 'Claude Sonnet 4.5 — most capable, slower', true),
    ],
    capabilities: { temperature: true },
    languages: null,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    note: 'Free models (listed live), 50 requests/day on a free account',
    requiresKey: true,
    // Reasoning model: it thinks before the first token.
    latencyMs: 900,
    // The controller swaps in OPENROUTER_MODEL (and its price) when set. The
    // web app adds the live free list (GET voice-catalog/openrouter/free-models).
    ...llmPriceFields(OPENROUTER_DEFAULT_MODEL),
    streaming: true,
    keyProvider: 'openrouter',
    models: [{ id: OPENROUTER_DEFAULT_MODEL, label: OPENROUTER_DEFAULT_MODEL }],
    capabilities: { temperature: true },
    languages: null,
  },
  {
    id: 'groq',
    label: 'Groq',
    note: 'Fastest first token; free key available (rate-limited)',
    requiresKey: true,
    latencyMs: 200,
    ...llmPriceFields(GROQ_DEFAULT_MODEL),
    streaming: true,
    keyProvider: 'groq',
    // https://console.groq.com/docs/models — every Groq model supports tools.
    // Which ones a key can run varies (Llama needs sales access now), so the
    // Voice tab marks the rest via GET voice-catalog/groq/models.
    models: [
      llmModelEntry(GROQ_DEFAULT_MODEL, 'GPT-OSS 20B — very fast, light reasoning'),
      llmModelEntry('openai/gpt-oss-120b', 'GPT-OSS 120B — smarter, light reasoning'),
      llmModelEntry('qwen/qwen3.8-27b', 'Qwen 3.8 27B — preview'),
      llmModelEntry('llama-3.3-70b-versatile', 'Llama 3.3 70B — needs Groq access'),
      llmModelEntry('llama-3.1-8b-instant', 'Llama 3.1 8B — needs Groq access'),
    ],
    capabilities: { temperature: true },
    languages: null,
  },
];

export type PipelineStage = 'STT' | 'LLM' | 'TTS';

/**
 * One row per account key (Settings → API keys). A key can serve several
 * stages (an OpenAI key runs both the LLM and TTS), so this is keyed by
 * `keyProvider`, not by stage entry. `stages` is derived from the lists above
 * so a new stage provider shows up on its key's row without touching this.
 */
export interface KeyProviderEntry {
  id: string;
  label: string;
  /** Two-letter badge until real logos exist. */
  mono: string;
  stages: PipelineStage[];
  /** Where to create a key; null when the provider has no public console. */
  consoleUrl: string | null;
  keyPlaceholder: string;
}

const KEY_PROVIDER_META: Omit<KeyProviderEntry, 'stages'>[] = [
  { id: 'openai', label: 'OpenAI', mono: 'OA', consoleUrl: 'https://platform.openai.com/api-keys', keyPlaceholder: 'sk-…' },
  { id: 'claude', label: 'Anthropic', mono: 'AN', consoleUrl: 'https://console.anthropic.com/settings/keys', keyPlaceholder: 'sk-ant-…' },
  { id: 'openrouter', label: 'OpenRouter', mono: 'OR', consoleUrl: 'https://openrouter.ai/keys', keyPlaceholder: 'sk-or-…' },
  { id: 'groq', label: 'Groq', mono: 'GQ', consoleUrl: 'https://console.groq.com/keys', keyPlaceholder: 'gsk_…' },
  { id: 'deepgram', label: 'Deepgram', mono: 'DG', consoleUrl: 'https://console.deepgram.com', keyPlaceholder: 'Deepgram API key' },
  { id: 'pyai', label: 'PyAI', mono: 'PY', consoleUrl: null, keyPlaceholder: 'PyAI API key' },
  { id: 'elevenlabs', label: 'ElevenLabs', mono: 'EL', consoleUrl: 'https://elevenlabs.io/app/settings/api-keys', keyPlaceholder: 'ElevenLabs API key' },
  { id: 'cartesia', label: 'Cartesia', mono: 'CA', consoleUrl: 'https://play.cartesia.ai/keys', keyPlaceholder: 'Cartesia API key' },
  { id: 'rumik', label: 'Rumik', mono: 'RU', consoleUrl: null, keyPlaceholder: 'Rumik API key' },
  { id: 'sarvam', label: 'Sarvam', mono: 'SV', consoleUrl: 'https://dashboard.sarvam.ai', keyPlaceholder: 'Sarvam API subscription key' },
];

export const KEY_PROVIDERS: KeyProviderEntry[] = KEY_PROVIDER_META.map((p) => ({
  ...p,
  stages: (
    [
      ['STT', STT_PROVIDERS],
      ['LLM', LLM_PROVIDERS],
      ['TTS', TTS_CATALOG],
    ] as const
  )
    .filter(([, list]) => list.some((e: ProviderMeta) => e.keyProvider === p.id))
    .map(([stage]) => stage),
}));

/**
 * ISO 639-1 (plus HINGLISH). Every entry must be transcribable by at least one
 * STT model above — Deepgram nova-3 is what makes the Indian languages
 * available; an agent on one of them runs nova-3 whatever model is selected.
 */
export const LANGUAGES: { id: string; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'hi', label: 'Hindi' },
  { id: HINGLISH, label: 'Hinglish (Hindi + English)' },
  { id: 'bn', label: 'Bengali' },
  { id: 'ta', label: 'Tamil' },
  { id: 'te', label: 'Telugu' },
  { id: 'mr', label: 'Marathi' },
  { id: 'gu', label: 'Gujarati' },
  { id: 'kn', label: 'Kannada' },
  { id: 'pa', label: 'Punjabi' },
  { id: 'ur', label: 'Urdu' },
  { id: 'as', label: 'Assamese' },
  { id: 'ne', label: 'Nepali' },
  { id: 'es', label: 'Spanish' },
  { id: 'fr', label: 'French' },
  { id: 'de', label: 'German' },
  { id: 'pt', label: 'Portuguese' },
  { id: 'ja', label: 'Japanese' },
  { id: 'ko', label: 'Korean' },
  { id: 'zh', label: 'Chinese' },
];

export const DEFAULT_LANGUAGE = 'en';

/** For prompting the LLM — "Hindi" reads better to a model than "hi". */
export function languageName(id: string): string {
  return LANGUAGES.find((l) => l.id === id)?.label ?? id;
}

/**
 * The instruction that makes the LLM reply in the agent's language.
 * Hinglish gets its own: "reply in Hinglish" alone yields either pure Hindi
 * or romanised text a Hindi TTS voice mispronounces.
 */
export function replyLanguageInstruction(id: string): string {
  if (id === HINGLISH) {
    return 'Always reply in Hinglish: mix Hindi and English naturally, the way people talk in India. Write Hindi words in Devanagari and English words in English.';
  }
  return `Always reply in ${languageName(id)}, whatever language the caller uses.`;
}

/** The language voices speak for an agent language — Hinglish uses Hindi voices. */
export function voiceLanguage(language: string | undefined): string | undefined {
  return language === HINGLISH ? 'hi' : language;
}

/**
 * The Deepgram model to run: the agent's choice when it transcribes the
 * language, else the first (cheapest) model that does. So an agent switched
 * to Tamil never starts nova-2 — a stream Deepgram would reject — just
 * because nova-2 was saved earlier. Unknown ids fall back the same way.
 */
export function deepgramModelFor(
  requested: string | undefined,
  language: string | undefined,
): string {
  const models = STT_PROVIDERS.find((p) => p.id === 'deepgram')!.models;
  const lang = language ?? DEFAULT_LANGUAGE;
  const covers = (m: (typeof models)[number]) => !m.languages || m.languages.includes(lang);
  const chosen = models.find((m) => m.id === requested);
  if (chosen && covers(chosen)) return chosen.id;
  return (models.find(covers) ?? models[models.length - 1]).id;
}

/**
 * The `language` an STT provider is sent. Hinglish is Deepgram's
 * code-switching mode (`multi`); providers without one hear it as Hindi.
 */
export function sttLanguageFor(
  provider: string | undefined,
  language: string | undefined,
): string | undefined {
  if (language !== HINGLISH) return language;
  return provider === 'deepgram' ? 'multi' : 'hi';
}

export interface VoiceCatalogPayload {
  tts: TtsProviderCatalogEntry[];
  stt: StageProviderEntry[];
  llm: StageProviderEntry[];
  keyProviders: KeyProviderEntry[];
  languages: { id: string; label: string }[];
  defaults: { stt: string; llm: string; tts: string; language: string };
}

export function getProviderEntry(providerId: string): TtsProviderCatalogEntry | undefined {
  return TTS_CATALOG.find((p) => p.id === providerId);
}

function coversLanguage(languages: string[], language: string | undefined): boolean {
  if (!language) return true;
  return languages.includes(ANY_LANGUAGE) || languages.includes(language);
}

function modelCoversLanguage(model: TtsModelEntry, language: string | undefined): boolean {
  return coversLanguage(model.languages, language);
}

function voiceCoversLanguage(
  voice: VoiceCatalogEntry,
  model: TtsModelEntry,
  language: string | undefined,
): boolean {
  return coversLanguage(voice.languages ?? model.languages, language);
}

/**
 * True when `voiceId` is a catalog voice of some *other* provider — i.e. a
 * leftover from before a provider switch rather than a deliberate custom id.
 *
 * ponytail: heuristic, not a flag on the record. It catches the real case
 * (switching between providers whose voices we know) without another schema
 * field; a cloned id that happens to collide with another provider's catalog
 * would be reset wrongly. Add an explicit `customVoiceId` flag if that ever
 * actually happens.
 */
function belongsToAnotherProvider(voiceId: string, providerId: string): boolean {
  return TTS_CATALOG.some(
    (p) =>
      p.id !== providerId &&
      p.models.some((m) => m.voices.some((v) => v.id === voiceId)),
  );
}

export interface ReconcileResult {
  voice: VoiceConfig;
  /** Human-readable notes about every field this reconciliation changed. */
  notes: string[];
}

/**
 * Resolve a requested voice config against the catalog and the agent's
 * language, returning a config that is guaranteed valid to synthesise with.
 *
 * Rebuild, don't merge: anything that no longer fits the selected provider,
 * model or language is reset rather than carried forward, because a stale
 * value produces a silently wrong voice (OpenAI) or a mid-call 4xx (everyone
 * else). Every reset is reported in `notes` so the caller can surface it
 * instead of changing the user's config behind their back.
 *
 * Pure and shared: the API calls it as the authority, the web app calls the
 * same rules to keep the form live.
 */
export function reconcileVoiceConfig(
  requested: Partial<VoiceConfig> | undefined,
  language?: string,
): ReconcileResult {
  // Voices are chosen for the language they speak: Hinglish → Hindi voices.
  language = voiceLanguage(language);
  const notes: string[] = [];

  const providerId = requested?.provider ?? DEFAULT_TTS_PROVIDER;
  const provider = getProviderEntry(providerId);
  if (!provider) {
    throw new BadRequestException(
      `Unknown TTS provider "${providerId}". Valid providers: ${TTS_CATALOG.map((p) => p.id).join(', ')}`,
    );
  }

  // ── Model ────────────────────────────────────────────────────────────────
  let model = provider.models.find((m) => m.id === requested?.model);
  if (requested?.model && !model) {
    notes.push(`Model "${requested.model}" is not a ${provider.label} model — reset.`);
  }
  if (model && !modelCoversLanguage(model, language)) {
    notes.push(`${model.label} does not speak "${language}" — switched model.`);
    model = undefined;
  }
  if (!model) {
    const preferred = provider.models.find((m) => m.id === provider.defaultModel);
    model =
      preferred && modelCoversLanguage(preferred, language)
        ? preferred
        : provider.models.find((m) => modelCoversLanguage(m, language));
  }
  if (!model) {
    throw new BadRequestException(
      `${provider.label} has no TTS model that supports language "${language}". Choose another provider or language.`,
    );
  }

  // ── Voice ────────────────────────────────────────────────────────────────
  const requestedVoiceId = requested?.voiceId?.trim();
  let voiceId: string | undefined;
  if (requestedVoiceId) {
    const known = model.voices.find((v) => v.id === requestedVoiceId);
    if (known && voiceCoversLanguage(known, model, language)) {
      voiceId = known.id;
    } else if (known) {
      notes.push(`Voice "${known.label}" does not speak "${language}" — reset.`);
    } else if (belongsToAnotherProvider(requestedVoiceId, provider.id)) {
      notes.push(`Voice "${requestedVoiceId}" belongs to a different provider — reset.`);
    } else if (provider.allowCustomVoiceId) {
      voiceId = requestedVoiceId; // A cloned or dashboard voice we don't list.
    } else {
      notes.push(`"${requestedVoiceId}" is not a ${provider.label} voice — reset.`);
    }
  }
  if (!voiceId) {
    const fallback =
      model.voices.find((v) => voiceCoversLanguage(v, model, language)) ?? model.voices[0];
    if (!fallback) {
      throw new BadRequestException(
        `${provider.label} lists no voice for model "${model.id}".`,
      );
    }
    voiceId = fallback.id;
    if (requestedVoiceId) notes.push(`Voice set to ${fallback.label}.`);
  }

  // ── Speed ────────────────────────────────────────────────────────────────
  let speed: number | undefined;
  if (requested?.speed !== undefined) {
    if (!provider.speedRange) {
      notes.push(`${provider.label} has no speed control — speed dropped.`);
    } else {
      const { min, max } = provider.speedRange;
      speed = Math.min(max, Math.max(min, requested.speed));
      if (speed !== requested.speed) {
        notes.push(`Speed clamped to ${speed}x (${provider.label} supports ${min}x–${max}x).`);
      }
    }
  }

  // ── Provider-specific options ────────────────────────────────────────────
  let options: Record<string, number | string | boolean> | undefined;
  for (const [key, value] of Object.entries(requested?.options ?? {})) {
    const spec = provider.options.find((o) => o.key === key);
    if (!spec) {
      notes.push(`"${key}" is not a ${provider.label} option — dropped.`);
      continue;
    }
    const resolved = coerceOption(spec, value, notes, provider.label);
    if (resolved === undefined) continue;
    options = { ...options, [key]: resolved };
  }

  return {
    voice: {
      provider: provider.id,
      voiceId,
      model: model.id,
      ...(speed !== undefined ? { speed } : {}),
      ...(options ? { options } : {}),
    },
    notes,
  };
}

/** The pre-catalog persisted shape, still present on documents not yet rewritten. */
export interface LegacyVoiceFields {
  voice?: Partial<VoiceConfig>;
  voiceId?: string;
  voiceSpeed?: number;
  defaultProviders?: { tts?: string };
}

/**
 * Read-path normalisation: present every stored agent as a valid VoiceConfig,
 * whether it was written before or after the voice-config redesign. This is
 * why the redesign needs no migration script — a legacy document is folded on
 * read and rewritten in the new shape the next time it is saved.
 *
 * Never throws: a record that fails reconciliation (a provider we no longer
 * ship, say) still has to load so the user can fix it in the UI.
 */
export function normalizeStoredVoice(
  doc: LegacyVoiceFields,
  language?: string,
): VoiceConfig {
  const requested: Partial<VoiceConfig> = doc.voice ?? {
    provider: doc.defaultProviders?.tts ?? DEFAULT_TTS_PROVIDER,
    ...(doc.voiceId ? { voiceId: doc.voiceId } : {}),
    ...(doc.voiceSpeed !== undefined ? { speed: doc.voiceSpeed } : {}),
  };
  try {
    return reconcileVoiceConfig(requested, language).voice;
  } catch {
    return reconcileVoiceConfig({ provider: DEFAULT_TTS_PROVIDER }, language).voice;
  }
}

function coerceOption(
  spec: TtsOptionSpec,
  value: unknown,
  notes: string[],
  providerLabel: string,
): number | string | boolean | undefined {
  if (spec.type === 'number') {
    if (typeof value !== 'number' || Number.isNaN(value)) {
      notes.push(`"${spec.key}" must be a number — dropped.`);
      return undefined;
    }
    const clamped = Math.min(spec.max, Math.max(spec.min, value));
    if (clamped !== value) {
      notes.push(`${spec.label} clamped to ${clamped} (${spec.min}–${spec.max}).`);
    }
    return clamped;
  }
  if (spec.type === 'boolean') {
    if (typeof value !== 'boolean') {
      notes.push(`"${spec.key}" must be true or false — dropped.`);
      return undefined;
    }
    return value;
  }
  if (spec.type === 'text') {
    if (typeof value !== 'string') {
      notes.push(`"${spec.key}" must be text — dropped.`);
      return undefined;
    }
    const trimmed = value.trim();
    if (!trimmed) return undefined; // Empty = use the provider default.
    if (trimmed.length > spec.maxLength) {
      notes.push(`${spec.label} shortened to ${spec.maxLength} characters.`);
      return trimmed.slice(0, spec.maxLength);
    }
    return trimmed;
  }
  if (typeof value !== 'string' || !spec.values.includes(value)) {
    notes.push(
      `"${String(value)}" is not a valid ${providerLabel} ${spec.label} — dropped. Valid: ${spec.values.join(', ')}`,
    );
    return undefined;
  }
  return value;
}
