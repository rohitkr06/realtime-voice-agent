import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import WebSocket from 'ws';
import { TtsRequest, TtsResult, TtsWordTimestamp } from '../../common/types/tts.types';
import { TtsProvider } from '../interfaces/tts-provider.interface';
import { getProviderEntry } from '../voice-catalog';

// 2024-06-10 and the 'sonic-english' model it shipped with were both
// sunsetted server-side ("Model sunsetted" 400s in production) — bumped to
// the current documented version/model per Cartesia's API reference.
export const CARTESIA_API_VERSION = '2026-08-14';
const CARTESIA_WS_URL = 'wss://api.cartesia.ai/tts/websocket';
// Defaults, the voice list and the speed range all live in the voice catalog
// so the API, the UI and this provider cannot disagree about them.
const CATALOG = getProviderEntry('cartesia');
const CARTESIA_DEFAULT_VOICE_ID =
  CATALOG?.models[0]?.voices[0]?.id ?? 'a0e99841-438c-4a64-b679-ae501e7d6091';
const CARTESIA_DEFAULT_MODEL_ID = CATALOG?.defaultModel ?? 'sonic-3.6';
// generation_config.speed is only valid on sonic-3+ models — sonic-english
// (the old default) never supported it, which is why this wasn't wired up
// before. Range per docs: 0.6-1.5.
const MIN_SPEED = CATALOG?.speedRange?.min ?? 0.6;
const MAX_SPEED = CATALOG?.speedRange?.max ?? 1.5;
/** No single HTTP request to time via fetchWithRetry here — this is a
 *  persistent connection, so a manual ceiling guards against a 'done'
 *  that never arrives. */
const SYNTHESIS_TIMEOUT_MS = 20_000;

interface CartesiaChunkMessage {
  type: 'chunk';
  data: string; // base64 PCM
  done?: boolean;
}
interface CartesiaTimestampsMessage {
  type: 'timestamps';
  word_timestamps?: { words: string[]; start: number[]; end: number[] };
}
interface CartesiaDoneMessage {
  type: 'done';
}
interface CartesiaErrorMessage {
  type: 'error';
  message?: string;
  error_code?: string;
}
type CartesiaMessage =
  | CartesiaChunkMessage
  | CartesiaTimestampsMessage
  | CartesiaDoneMessage
  | CartesiaErrorMessage
  | { type: string };

/**
 * Cartesia TTS over their WebSocket protocol (not the simpler REST
 * /tts/bytes endpoint) specifically to get `add_timestamps` — real
 * per-word start/end offsets from the provider. This is what lets the
 * caption reveal be scheduled to match actual audio playback instead of
 * showing a whole sentence's text the instant its audio starts (the bug:
 * a long sentence's full text appeared on screen while only its first
 * word had actually played — see VoiceAgentService's caption scheduler).
 * Protocol: https://docs.cartesia.ai/api-reference/tts/tts
 */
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
    onWordTimestamps?: (words: TtsWordTimestamp[]) => void,
  ): Promise<TtsResult> {
    const key = apiKey ?? this.configService.get<string>('cartesia.apiKey');
    if (!key) {
      this.logger.warn('CARTESIA_API_KEY not set — returning silent audio');
      return this.silentBuffer(request);
    }

    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const sampleRate = request.sampleRate ?? 24000;
    const voiceId = request.voiceId ?? CARTESIA_DEFAULT_VOICE_ID;

    return new Promise<TtsResult>((resolve, reject) => {
      const contextId = randomUUID();
      const chunks: Buffer[] = [];
      const wordTimestamps: TtsWordTimestamp[] = [];
      let settled = false;

      const ws = new WebSocket(
        `${CARTESIA_WS_URL}?cartesia_version=${CARTESIA_API_VERSION}`,
        { headers: { 'X-API-Key': key } },
      );

      const cleanup = () => {
        clearTimeout(timeoutTimer);
        signal?.removeEventListener('abort', onAbort);
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      };
      const settleReject = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };
      const settleResolve = (result: TtsResult) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      };

      const onAbort = () => settleReject(new DOMException('Aborted', 'AbortError'));
      signal?.addEventListener('abort', onAbort);

      const timeoutTimer = setTimeout(() => {
        settleReject(new Error('Cartesia TTS WebSocket timed out waiting for synthesis to finish'));
      }, SYNTHESIS_TIMEOUT_MS);

      ws.on('open', () => {
        ws.send(
          JSON.stringify({
            model_id: request.model ?? CARTESIA_DEFAULT_MODEL_ID,
            transcript: request.text,
            voice: { id: voiceId },
            context_id: contextId,
            output_format: {
              container: 'raw',
              encoding: 'pcm_s16le',
              sample_rate: sampleRate,
            },
            language: request.language ?? 'en',
            continue: false,
            add_timestamps: true,
            ...(request.speed !== undefined
              ? {
                  generation_config: {
                    speed: Math.min(MAX_SPEED, Math.max(MIN_SPEED, request.speed)),
                  },
                }
              : {}),
          }),
        );
      });

      ws.on('message', (data) => {
        let message: CartesiaMessage;
        try {
          message = JSON.parse(data.toString()) as CartesiaMessage;
        } catch {
          return;
        }

        switch (message.type) {
          case 'chunk': {
            const chunkMsg = message as CartesiaChunkMessage;
            const buf = Buffer.from(chunkMsg.data, 'base64');
            chunks.push(buf);
            onChunk?.(buf);
            return;
          }
          case 'timestamps': {
            const wt = (message as CartesiaTimestampsMessage).word_timestamps;
            if (!wt?.words?.length) return;
            const newWords: TtsWordTimestamp[] = wt.words.map((word, i) => ({
              word,
              startMs: Math.round((wt.start[i] ?? 0) * 1000),
              endMs: Math.round((wt.end[i] ?? 0) * 1000),
            }));
            wordTimestamps.push(...newWords);
            onWordTimestamps?.(newWords);
            return;
          }
          case 'done': {
            const audio = Buffer.concat(chunks);
            const durationMs = Math.floor((audio.length / 2 / sampleRate) * 1000);
            settleResolve({
              audio,
              format: 'pcm',
              sampleRate,
              durationMs,
              wordTimestamps,
            });
            return;
          }
          case 'error': {
            const errMsg = message as CartesiaErrorMessage;
            settleReject(
              new Error(
                `Cartesia TTS error (${errMsg.error_code ?? 'unknown'}): ${errMsg.message ?? 'no message'}`,
              ),
            );
            return;
          }
          default:
            return; // flush_done / phoneme_timestamps — nothing to act on.
        }
      });

      ws.on('error', (err) => {
        settleReject(new Error(`Cartesia TTS WebSocket error: ${err.message}`));
      });

      ws.on('close', (code, reason) => {
        if (settled) return;
        settleReject(
          new Error(
            `Cartesia TTS WebSocket closed before synthesis finished (code=${code} reason=${reason?.toString() || 'n/a'})`,
          ),
        );
      });
    });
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
