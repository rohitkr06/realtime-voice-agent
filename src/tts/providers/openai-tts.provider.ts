import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TtsRequest, TtsResult } from '../../common/types/tts.types';
import { TtsProvider } from '../interfaces/tts-provider.interface';
import { fetchWithRetry } from '../../common/utils/fetch-with-retry';
import { readBodyChunks } from '../../common/utils/read-body-chunks';
import { getProviderEntry } from '../voice-catalog';

// The voice list, default model and speed range come from the voice catalog so
// the API, the UI and this provider cannot disagree about them.
const CATALOG = getProviderEntry('openai');
const OPENAI_VALID_VOICES = new Set(
  (CATALOG?.models[0]?.voices ?? []).map((v) => v.id),
);
const OPENAI_DEFAULT_MODEL = CATALOG?.defaultModel ?? 'tts-1';
// OpenAI's documented bounds for the `speed` param on /v1/audio/speech.
const MIN_SPEED = CATALOG?.speedRange?.min ?? 0.25;
const MAX_SPEED = CATALOG?.speedRange?.max ?? 4.0;

@Injectable()
export class OpenAiTtsProvider implements TtsProvider {
  readonly name = 'openai';
  private readonly logger = new Logger(OpenAiTtsProvider.name);

  constructor(private readonly configService: ConfigService) {}

  async synthesizeSpeech(
    request: TtsRequest,
    apiKey?: string,
    signal?: AbortSignal,
    onChunk?: (chunk: Buffer) => void,
  ): Promise<TtsResult> {
    const key = apiKey ?? this.configService.get<string>('openai.apiKey');
    const sampleRate = request.sampleRate ?? 24000;

    if (!key) {
      this.logger.warn('OPENAI_API_KEY not set — returning silent audio');
      const durationMs = Math.max(500, request.text.length * 40);
      const numSamples = Math.floor((sampleRate * durationMs) / 1000);
      return {
        audio: Buffer.alloc(numSamples * 2),
        format: 'pcm',
        durationMs,
        sampleRate,
      };
    }

    const response = await fetchWithRetry(
      'https://api.openai.com/v1/audio/speech',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: request.model ?? OPENAI_DEFAULT_MODEL,
          input: request.text,
          voice: (() => {
            if (request.voiceId && !OPENAI_VALID_VOICES.has(request.voiceId)) {
              this.logger.warn(`voiceId "${request.voiceId}" is not a valid OpenAI voice — falling back to alloy`);
              return 'alloy';
            }
            return request.voiceId ?? 'alloy';
          })(),
          response_format: 'pcm',
          ...(request.speed !== undefined
            ? { speed: Math.min(MAX_SPEED, Math.max(MIN_SPEED, request.speed)) }
            : {}),
        }),
      },
      { signal },
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`OpenAI TTS error (${response.status}): ${errorText}`);
    }

    const audio = response.body
      ? await readBodyChunks(response.body, onChunk)
      : Buffer.from(await response.arrayBuffer());
    const durationMs = Math.floor((audio.length / 2 / sampleRate) * 1000);

    return {
      audio,
      format: 'pcm',
      durationMs,
      sampleRate,
    };
  }
}
