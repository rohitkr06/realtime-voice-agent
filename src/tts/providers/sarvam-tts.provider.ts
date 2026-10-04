import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TtsRequest, TtsResult } from '../../common/types/tts.types';
import { TtsProvider } from '../interfaces/tts-provider.interface';
import { fetchWithRetry } from '../../common/utils/fetch-with-retry';
import { readBodyChunks } from '../../common/utils/read-body-chunks';
import { getProviderEntry, HINGLISH } from '../voice-catalog';

const CATALOG = getProviderEntry('sarvam');
/** Streams the audio body as it is generated (no base64, unlike /text-to-speech). */
const SARVAM_TTS_URL = 'https://api.sarvam.ai/text-to-speech/stream';
const DEFAULT_MODEL = CATALOG?.defaultModel ?? 'bulbul:v3';
const DEFAULT_SPEAKER = 'shubh';
/** The rate the rest of the pipeline already plays; linear16 = s16le mono. */
const SAMPLE_RATE = 24000;
/** Bulbul's per-request cap (REST); a sentence is far below it. */
const MAX_TEXT_CHARS = 2500;
const PACE_RANGE = { min: 0.5, max: 2.0 };

/**
 * Sarvam takes BCP-47 with an India region. Hinglish is code-mixed text in a
 * Hindi voice; Odia is `od-IN` there, not `or-IN`. Anything else Bulbul
 * doesn't speak goes as English. Exported for tests.
 */
export function sarvamLanguageCode(language: string | undefined): string {
  if (language === HINGLISH) return 'hi-IN';
  if (language === 'or') return 'od-IN';
  const spoken = ['hi', 'bn', 'ta', 'te', 'gu', 'kn', 'ml', 'mr', 'pa', 'en'];
  return language && spoken.includes(language) ? `${language}-IN` : 'en-IN';
}

/** Exported for tests. */
export function buildSarvamBody(request: TtsRequest): Record<string, unknown> {
  const temperature = request.options?.temperature;
  return {
    text: request.text.slice(0, MAX_TEXT_CHARS),
    // The docs page says `language_code`; the API (and Sarvam's SDKs and
    // Pipecat) take `target_language_code`.
    target_language_code: sarvamLanguageCode(request.language),
    // Speaker names are case-sensitive and lowercase.
    speaker: (request.voiceId || DEFAULT_SPEAKER).toLowerCase(),
    model: request.model ?? DEFAULT_MODEL,
    speech_sample_rate: SAMPLE_RATE,
    output_audio_codec: 'linear16',
    ...(request.speed !== undefined
      ? { pace: Math.min(PACE_RANGE.max, Math.max(PACE_RANGE.min, request.speed)) }
      : {}),
    ...(typeof temperature === 'number' ? { temperature } : {}),
  };
}

/**
 * Sarvam Bulbul v3: Indian-language voices (10 Indian languages + English).
 * https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/streaming-api/http-stream
 *
 * The HTTP stream endpoint returns raw audio as it is generated, read
 * incrementally so playback starts on the first bytes.
 * ponytail: one request per sentence. The websocket (wss://api.sarvam.ai/
 * text-to-speech/ws) keeps one connection per call; move to it if the
 * per-sentence handshake shows up in time-to-first-audio.
 */
@Injectable()
export class SarvamTtsProvider implements TtsProvider {
  readonly name = 'sarvam';
  private readonly logger = new Logger(SarvamTtsProvider.name);

  constructor(private readonly configService: ConfigService) {}

  async synthesizeSpeech(
    request: TtsRequest,
    apiKey?: string,
    signal?: AbortSignal,
    onChunk?: (chunk: Buffer) => void,
  ): Promise<TtsResult> {
    const key = apiKey ?? this.configService.get<string>('sarvam.apiKey');
    if (!key) {
      this.logger.warn('SARVAM_API_KEY not set — returning silent audio');
      return this.silentBuffer(request);
    }

    const response = await fetchWithRetry(
      SARVAM_TTS_URL,
      {
        method: 'POST',
        headers: {
          'api-subscription-key': key,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(buildSarvamBody(request)),
      },
      { signal },
    );

    if (!response.ok) {
      // Errors are JSON; keep the body so a bad key or speaker is readable.
      const body = await response.text();
      throw new Error(`Sarvam TTS error (${response.status}): ${body}`);
    }

    const audio = response.body
      ? await readBodyChunks(response.body, onChunk)
      : Buffer.from(await response.arrayBuffer());

    return {
      audio,
      format: 'pcm',
      sampleRate: SAMPLE_RATE,
      durationMs: Math.floor((audio.length / 2 / SAMPLE_RATE) * 1000),
    };
  }

  private silentBuffer(request: TtsRequest): TtsResult {
    const durationMs = Math.max(500, request.text.length * 50);
    return {
      audio: Buffer.alloc(Math.floor((SAMPLE_RATE * durationMs) / 1000) * 2),
      format: 'pcm',
      durationMs,
      sampleRate: SAMPLE_RATE,
    };
  }
}
