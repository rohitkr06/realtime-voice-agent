import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TtsRequest, TtsResult } from '../../common/types/tts.types';
import { TtsProvider } from '../interfaces/tts-provider.interface';
import { fetchWithRetry } from '../../common/utils/fetch-with-retry';
import { readBodyChunks } from '../../common/utils/read-body-chunks';
import { getProviderEntry } from '../voice-catalog';

const CATALOG = getProviderEntry('rumik');
const RUMIK_TTS_URL = 'https://silk-api.rumik.ai/v1/tts';
const DEFAULT_MODEL = CATALOG?.defaultModel ?? 'mulberry';
/** Rumik's `pcm` format is fixed at this rate (s16le mono) — there is no rate field. */
const RUMIK_SAMPLE_RATE = 24000;
/** Per-request text cap; longer is a 422. */
const MAX_TEXT_CHARS = 2000;
const TONE_TAG = /^\s*\[(neutral|happy|excited|sad|angry|whisper)\]/i;

function optionDefault(key: string): string {
  const spec = CATALOG?.options.find((o) => o.key === key);
  return spec && 'default' in spec ? String(spec.default) : '';
}

function stringOption(request: TtsRequest, key: string): string {
  const value = request.options?.[key];
  return typeof value === 'string' && value.trim()
    ? value.trim()
    : optionDefault(key);
}

/**
 * The model-specific request body. Each Silk model is steered differently:
 * - muga: a `[tone]` tag leading the text (required; the text itself wins if
 *   it already carries one, so an LLM emitting tags keeps control)
 * - mulberry (1.5): a natural-language `description` — "always send it", per
 *   the docs, or it falls back to a generic neutral voice
 * - mulberry-1.6: `description` in the fixed "style, accent, pace" shape;
 *   accent is left out so the script's native accent applies, and language
 *   is picked from the script — there is no language field.
 * Exported for tests.
 */
export function buildRumikBody(request: TtsRequest): Record<string, unknown> {
  const model = request.model ?? DEFAULT_MODEL;
  const text = request.text.slice(0, MAX_TEXT_CHARS);
  const body: Record<string, unknown> = {
    model,
    audio_format: 'pcm',
    ...(request.voiceId ? { speaker: request.voiceId } : {}),
  };

  if (model === 'muga') {
    body.text = TONE_TAG.test(text)
      ? text
      : `[${stringOption(request, 'tone')}] ${text}`;
  } else if (model === 'mulberry-1.6') {
    body.text = text;
    body.description = `${stringOption(request, 'style')}, ${stringOption(request, 'pace')} pace`;
  } else {
    body.text = text;
    body.description = stringOption(request, 'description');
  }
  return body;
}

/**
 * Rumik Silk TTS — expressive Indian-language voices.
 * Protocol: https://docs.rumik.ai/api-reference (POST /v1/tts).
 *
 * Plain HTTP with `audio_format: pcm`, read incrementally: bytes reach
 * playback as they arrive if the server streams the body, and in one piece if
 * it doesn't — correct either way.
 * ponytail: one HTTP request per sentence. Rumik's websocket session
 * (/v1/tts/ws-connect) keeps a connection open per call and streams
 * token-by-token; move to it if time-to-first-audio proves too high.
 */
@Injectable()
export class RumikTtsProvider implements TtsProvider {
  readonly name = 'rumik';
  private readonly logger = new Logger(RumikTtsProvider.name);

  constructor(private readonly configService: ConfigService) {}

  async synthesizeSpeech(
    request: TtsRequest,
    apiKey?: string,
    signal?: AbortSignal,
    onChunk?: (chunk: Buffer) => void,
  ): Promise<TtsResult> {
    const key = apiKey ?? this.configService.get<string>('rumik.apiKey');
    if (!key) {
      this.logger.warn('RUMIK_API_KEY not set — returning silent audio');
      return this.silentBuffer(request);
    }
    if (request.text.length > MAX_TEXT_CHARS) {
      this.logger.warn(
        `Text (${request.text.length} chars) exceeds Rumik's ${MAX_TEXT_CHARS}-char cap — truncating`,
      );
    }

    const response = await fetchWithRetry(
      RUMIK_TTS_URL,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(buildRumikBody(request)),
      },
      { signal },
    );

    if (!response.ok) {
      // Errors are JSON ({ code, detail }) — keep the body so a bad key (401),
      // missing scope (403) or capacity limit (429) is readable in the notice.
      const body = await response.text();
      throw new Error(`Rumik TTS error (${response.status}): ${body}`);
    }

    const audio = response.body
      ? await readBodyChunks(response.body, onChunk)
      : Buffer.from(await response.arrayBuffer());

    return {
      audio,
      format: 'pcm',
      sampleRate: RUMIK_SAMPLE_RATE,
      durationMs: Math.floor((audio.length / 2 / RUMIK_SAMPLE_RATE) * 1000),
    };
  }

  private silentBuffer(request: TtsRequest): TtsResult {
    const durationMs = Math.max(500, request.text.length * 50);
    return {
      audio: Buffer.alloc(
        Math.floor((RUMIK_SAMPLE_RATE * durationMs) / 1000) * 2,
      ),
      format: 'pcm',
      durationMs,
      sampleRate: RUMIK_SAMPLE_RATE,
    };
  }
}
