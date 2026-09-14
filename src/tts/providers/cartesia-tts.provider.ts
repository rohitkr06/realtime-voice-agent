import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TtsRequest, TtsResult } from '../../common/types/tts.types';
import { TtsProvider } from '../interfaces/tts-provider.interface';
import { fetchWithRetry } from '../../common/utils/fetch-with-retry';
import { readBodyChunks } from '../../common/utils/read-body-chunks';

// 2024-06-10 and the 'sonic-english' model it shipped with were both
// sunsetted server-side ("Model sunsetted" 400s in production) — bumped to
// the current documented version/model per Cartesia's API reference.
const CARTESIA_API_VERSION = '2026-08-14';
const CARTESIA_TTS_URL = 'https://api.cartesia.ai/tts/bytes';
const CARTESIA_DEFAULT_VOICE_ID = 'a0e99841-438c-4a64-b679-ae501e7d6091'; // Barbershop Man
const CARTESIA_MODEL_ID = 'sonic-3.6';
// generation_config.speed is only valid on sonic-3+ models — sonic-english
// (the old default) never supported it, which is why this wasn't wired up
// before. Range per docs: 0.6-1.5.
const MIN_SPEED = 0.6;
const MAX_SPEED = 1.5;

@Injectable()
export class CartesiaTtsProvider implements TtsProvider {
  readonly name = 'cartesia';
  private readonly logger = new Logger(CartesiaTtsProvider.name);

  constructor(private readonly configService: ConfigService) {}

  async synthesizeSpeech(
    request: TtsRequest,
    apiKey?: string,
    signal?: AbortSignal,
    onChunk?: (chunk: Buffer) => void,
  ): Promise<TtsResult> {
    const key = apiKey ?? this.configService.get<string>('cartesia.apiKey');
    if (!key) {
      this.logger.warn('CARTESIA_API_KEY not set — returning silent audio');
      return this.silentBuffer(request);
    }

    const sampleRate = request.sampleRate ?? 24000;
    const voiceId = request.voiceId ?? CARTESIA_DEFAULT_VOICE_ID;

    const response = await fetchWithRetry(
      CARTESIA_TTS_URL,
      {
        method: 'POST',
        headers: {
          'X-API-Key': key,
          'Cartesia-Version': CARTESIA_API_VERSION,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model_id: CARTESIA_MODEL_ID,
          transcript: request.text,
          voice: {
            id: voiceId,
          },
          output_format: {
            container: 'raw',
            encoding: 'pcm_s16le',
            sample_rate: sampleRate,
          },
          ...(request.speed !== undefined
            ? { generation_config: { speed: Math.min(MAX_SPEED, Math.max(MIN_SPEED, request.speed)) } }
            : {}),
        }),
      },
      { signal },
    );

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Cartesia TTS error (${response.status}): ${body}`);
    }

    const audio = response.body
      ? await readBodyChunks(response.body, onChunk)
      : Buffer.from(await response.arrayBuffer());
    const durationMs = Math.floor((audio.length / 2 / sampleRate) * 1000);

    return {
      audio,
      format: 'pcm',
      sampleRate,
      durationMs,
    };
  }

  private silentBuffer(request: TtsRequest): TtsResult {
    const sampleRate = request.sampleRate ?? 24000;
    const durationMs = Math.max(400, request.text.length * 40);
    const numSamples = Math.floor((sampleRate * durationMs) / 1000);
    return {
      audio: Buffer.alloc(numSamples * 2),
      format: 'pcm',
      durationMs,
      sampleRate,
    };
  }
}
