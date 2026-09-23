import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TtsRequest, TtsResult } from '../../common/types/tts.types';
import { TtsProvider } from '../interfaces/tts-provider.interface';
import { fetchWithRetry } from '../../common/utils/fetch-with-retry';
import { readBodyChunks } from '../../common/utils/read-body-chunks';
import { getProviderEntry } from '../voice-catalog';

const CATALOG = getProviderEntry('pyai');
const PYAI_DEFAULT_VOICE_ID = CATALOG?.models[0]?.voices[0]?.id ?? 'stock_dorit_en_us';
const PYAI_DEFAULT_MODEL = CATALOG?.defaultModel ?? 'pyai-speak';
const PYAI_SPEECH_URL = 'https://api.pyai.com/v1/audio/speech';
/** Speak caps `input` at this length; longer text is rejected with 400. */
const MAX_INPUT_CHARS = 2000;

/**
 * PyAI "Speak" TTS — a standalone product, distinct from PyAI's bundled Omni
 * speech+LLM engine (only Hear/STT and Speak/TTS are integrated here).
 * Protocol: https://docs.pyai.com/guides/speak-overview
 *
 * `request.speed` is intentionally ignored: the docs explicitly say
 * "speed, seed, and temperature are not active Speak controls. Sending
 * them returns 400 unsupported_parameter" — sending it would break every
 * call, not just no-op.
 */
@Injectable()
export class PyaiTtsProvider implements TtsProvider {
  readonly name = 'pyai';
  private readonly logger = new Logger(PyaiTtsProvider.name);

  constructor(private readonly configService: ConfigService) {}

  async synthesizeSpeech(
    request: TtsRequest,
    apiKey?: string,
    signal?: AbortSignal,
    onChunk?: (chunk: Buffer) => void,
  ): Promise<TtsResult> {
    const key = apiKey ?? this.configService.get<string>('pyai.apiKey');
    const sampleRate = request.sampleRate ?? 24000;

    if (!key) {
      this.logger.warn('PYAI_API_KEY not set — returning silent audio');
      return this.silentBuffer(request, sampleRate);
    }

    let text = request.text;
    if (text.length > MAX_INPUT_CHARS) {
      this.logger.warn(
        `Text (${text.length} chars) exceeds Speak's ${MAX_INPUT_CHARS}-char cap — truncating`,
      );
      text = text.slice(0, MAX_INPUT_CHARS);
    }

    const response = await fetchWithRetry(
      PYAI_SPEECH_URL,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: request.model ?? PYAI_DEFAULT_MODEL,
          input: text,
          voice: request.voiceId ?? PYAI_DEFAULT_VOICE_ID,
          response_format: 'pcm',
          sample_rate: sampleRate,
          stream: true,
        }),
      },
      { signal },
    );

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`PyAI Speak error (${response.status}): ${body}`);
    }

    // Most catalog voices stream (bytes forwarded via onChunk as they
    // arrive); a few (today: Hindi and some es/fr/de voices) have no
    // streaming lane and are always rendered fully before responding,
    // regardless of the `stream` flag we sent — same body, higher TTFB.
    // Logged so a slow-feeling call is traceable to "this voice has no
    // streaming lane" rather than looking like a bug in our chunk forwarding.
    const streamMode = response.headers.get('x-pyai-stream');
    if (streamMode && streamMode !== 'true') {
      this.logger.debug(
        `PyAI voice "${request.voiceId ?? PYAI_DEFAULT_VOICE_ID}" served on the buffered lane (x-pyai-stream: ${streamMode}) — no incremental audio for this call`,
      );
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

  private silentBuffer(request: TtsRequest, sampleRate: number): TtsResult {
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
