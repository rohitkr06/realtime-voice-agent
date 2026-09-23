import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TtsRequest, TtsResult } from '../../common/types/tts.types';
import { TtsProvider } from '../interfaces/tts-provider.interface';
import { fetchWithRetry } from '../../common/utils/fetch-with-retry';
import { readBodyChunks } from '../../common/utils/read-body-chunks';
import { ANY_LANGUAGE, getProviderEntry } from '../voice-catalog';

// Defaults, the voice list, the model list and the speed range all live in the
// voice catalog so the API, the UI and this provider cannot disagree.
const CATALOG = getProviderEntry('elevenlabs');
const ELEVENLABS_DEFAULT_VOICE_ID =
  CATALOG?.models[0]?.voices[0]?.id ?? '21m00Tcm4TlvDq8ikWAM'; // Rachel
const ELEVENLABS_DEFAULT_MODEL_ID = CATALOG?.defaultModel ?? 'eleven_turbo_v2';
const ELEVENLABS_TTS_URL = 'https://api.elevenlabs.io/v1/text-to-speech';
// ElevenLabs only accepts these exact PCM output rates.
const SUPPORTED_PCM_RATES = [8000, 16000, 22050, 24000, 44100];
// ElevenLabs docs note quality degrades noticeably outside this range, even
// though voice_settings.speed itself accepts a wider span.
const MIN_SPEED = CATALOG?.speedRange?.min ?? 0.7;
const MAX_SPEED = CATALOG?.speedRange?.max ?? 1.2;
const DEFAULT_STABILITY = 0.5;
const DEFAULT_SIMILARITY_BOOST = 0.75;

/** Catalog options arrive already validated; this is the last-line type guard. */
function numberOption(value: unknown, fallback: number): number {
  return typeof value === 'number' && !Number.isNaN(value) ? value : fallback;
}

function isMultilingual(modelId: string): boolean {
  const model = CATALOG?.models.find((m) => m.id === modelId);
  return model ? model.languages.includes(ANY_LANGUAGE) : false;
}

@Injectable()
export class ElevenLabsTtsProvider implements TtsProvider {
  readonly name = 'elevenlabs';
  private readonly logger = new Logger(ElevenLabsTtsProvider.name);

  constructor(private readonly configService: ConfigService) {}

  async synthesizeSpeech(
    request: TtsRequest,
    apiKey?: string,
    signal?: AbortSignal,
    onChunk?: (chunk: Buffer) => void,
  ): Promise<TtsResult> {
    const key = apiKey ?? this.configService.get<string>('elevenlabs.apiKey');
    if (!key) {
      this.logger.warn('ELEVENLABS_API_KEY not set — returning silent audio');
      return this.silentBuffer(request);
    }

    const voiceId = request.voiceId ?? ELEVENLABS_DEFAULT_VOICE_ID;
    const modelId = request.model ?? ELEVENLABS_DEFAULT_MODEL_ID;
    const sampleRate = this.nearestSupportedRate(request.sampleRate ?? 24000);
    // The /stream endpoint with a raw pcm_* output_format returns headerless
    // 16-bit PCM directly — no MP3 decode step needed at all, which is what
    // used to require shelling out to ffmpeg via temp files (removed below).
    const url = `${ELEVENLABS_TTS_URL}/${voiceId}/stream?output_format=pcm_${sampleRate}`;

    const response = await fetchWithRetry(
      url,
      {
        method: 'POST',
        headers: {
          'xi-api-key': key,
          'Content-Type': 'application/json',
          Accept: 'audio/pcm',
        },
        body: JSON.stringify({
          text: request.text,
          model_id: modelId,
          // English-only models reject language_code; the multilingual ones
          // need it to actually speak the agent's language rather than
          // reading it aloud with an English voice. Which is which comes from
          // the catalog, so this provider doesn't hold a second copy.
          ...(request.language && isMultilingual(modelId)
            ? { language_code: request.language }
            : {}),
          voice_settings: {
            stability: numberOption(request.options?.stability, DEFAULT_STABILITY),
            similarity_boost: numberOption(
              request.options?.similarityBoost,
              DEFAULT_SIMILARITY_BOOST,
            ),
            ...(request.speed !== undefined
              ? { speed: Math.min(MAX_SPEED, Math.max(MIN_SPEED, request.speed)) }
              : {}),
          },
        }),
      },
      { signal },
    );

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`ElevenLabs TTS error (${response.status}): ${body}`);
    }

    const audio = response.body
      ? await readBodyChunks(response.body, onChunk)
      : Buffer.from(await response.arrayBuffer());

    return {
      audio,
      format: 'pcm',
      sampleRate,
      durationMs: Math.floor((audio.length / 2 / sampleRate) * 1000),
    };
  }

  private nearestSupportedRate(requested: number): number {
    if (SUPPORTED_PCM_RATES.includes(requested)) return requested;
    return SUPPORTED_PCM_RATES.reduce((closest, rate) =>
      Math.abs(rate - requested) < Math.abs(closest - requested) ? rate : closest,
    );
  }

  private silentBuffer(request: TtsRequest): TtsResult {
    const sampleRate = request.sampleRate ?? 24000;
    const durationMs = Math.max(500, request.text.length * 50);
    const numSamples = Math.floor((sampleRate * durationMs) / 1000);
    return {
      audio: Buffer.alloc(numSamples * 2),
      format: 'pcm',
      durationMs,
      sampleRate,
    };
  }
}
