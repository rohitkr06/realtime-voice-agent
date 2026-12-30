import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import WebSocket from 'ws';
import {
  SttEvent,
  SttStreamHandle,
  SttStreamOptions,
} from '../../common/types/stt.types';
import { SttProvider } from '../interfaces/stt-provider.interface';

/**
 * Query string for Deepgram's streaming `/v1/listen`. Exported for tests.
 * - model: the resolved per-agent model (VoiceAgentService picks nova-3 for
 *   languages only it has); nova-2 when unset.
 * - boosting: nova-3 takes `keyterm`, older models `keywords` — each repeated
 *   per term (https://developers.deepgram.com/docs/keyterm).
 * - `language=multi` (Hinglish) is code-switching, for which Deepgram
 *   recommends 100 ms endpointing. The agent's responsiveness can shift it
 *   (options.endpointingMs, see responsiveness.ts).
 */
export function deepgramListenParams(options: SttStreamOptions): URLSearchParams {
  const model = options.model ?? 'nova-2';
  const language = options.language ?? 'en';
  const params = new URLSearchParams({
    encoding: 'linear16',
    sample_rate: String(options.sampleRate ?? 16000),
    channels: '1',
    interim_results: 'true',
    punctuate: 'true',
    // Faster end-of-speech + more frequent partials for live captions.
    utterance_end_ms: '1000',
    vad_events: 'true',
    endpointing: String(options.endpointingMs ?? (language === 'multi' ? 100 : 200)),
    model,
    language,
  });
  const boostParam = model.startsWith('nova-3') ? 'keyterm' : 'keywords';
  for (const term of options.keywords ?? []) params.append(boostParam, term);
  return params;
}

/** Longest endpointing lag we believe; anything larger is a clock mix-up. */
const MAX_PLAUSIBLE_STT_LAG_MS = 5000;

/**
 * Wall-clock moment the caller stopped talking. Caller audio is streamed in
 * real time, so `audioSentSec` of audio has been sent by `nowMs`; the last
 * word ended `audioSentSec - lastWordEndSec` seconds of audio ago — which is
 * the endpointing silence Deepgram waited out plus its processing and our
 * network hop. Clamped to [0, MAX_PLAUSIBLE_STT_LAG_MS] so a reconnect or a
 * jittery burst can't produce a nonsense value. Exported for tests.
 */
export function speechEndedAt(
  nowMs: number,
  audioSentSec: number,
  lastWordEndSec: number,
): number {
  const lagMs = Math.min(
    MAX_PLAUSIBLE_STT_LAG_MS,
    Math.max(0, Math.round((audioSentSec - lastWordEndSec) * 1000)),
  );
  return nowMs - lagMs;
}

/** Caller audio held while the socket is down; older audio is dropped. */
export const STT_REPLAY_BUFFER_MS = 2000;

/**
 * Bounded FIFO of PCM chunks for audio written while the socket isn't OPEN,
 * replayed in order once it is. Capped by bytes (not chunk count) so the bound
 * holds whatever frame size the caller uses; past the cap the oldest audio is
 * dropped, since a long outage is better served by recent speech than stale.
 * Exported for tests.
 */
export class AudioReplayBuffer {
  private chunks: Buffer[] = [];
  private bytes = 0;

  constructor(private readonly maxBytes: number) {}

  get size(): number {
    return this.bytes;
  }

  push(chunk: Buffer): void {
    if (this.maxBytes <= 0 || chunk.length === 0) return;
    this.chunks.push(chunk);
    this.bytes += chunk.length;
    while (this.bytes > this.maxBytes) {
      const excess = this.bytes - this.maxBytes;
      const first = this.chunks[0];
      if (first.length <= excess) {
        this.chunks.shift();
        this.bytes -= first.length;
      } else {
        // Trim inside the chunk, on a 16-bit sample boundary.
        const cut = excess + (excess % 2);
        this.chunks[0] = first.subarray(cut);
        this.bytes -= cut;
      }
    }
  }

  /** Hands back everything buffered, oldest first, and empties the buffer. */
  drain(): Buffer[] {
    const out = this.chunks;
    this.chunks = [];
    this.bytes = 0;
    return out;
  }
}

@Injectable()
export class DeepgramSttProvider implements SttProvider {
  readonly name = 'deepgram';
  private readonly logger = new Logger(DeepgramSttProvider.name);

  constructor(private readonly configService: ConfigService) {}

  transcribeStream(options: SttStreamOptions, apiKey?: string): SttStreamHandle {
    const key = apiKey ?? this.configService.get<string>('deepgram.apiKey');
    if (!key) {
      this.logger.warn(
        'DEEPGRAM_API_KEY not set — falling back to simulated STT',
      );
      return this.createSimulatedStream(options);
    }

    return this.createDeepgramStream(options, key);
  }

  private createDeepgramStream(
    options: SttStreamOptions,
    apiKey: string,
  ): SttStreamHandle {
    let callback: ((event: SttEvent) => void) | null = null;
    let fatalCallback: ((err: Error) => void) | null = null;
    let ws: WebSocket | null = null;
    let speechActive = false;
    let closedByUs = false;
    let keepAliveTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectAttempts = 0;
    /** Last socket-level error, so a close can report the cause and not just a code. */
    let lastErrorMessage: string | null = null;
    /**
     * Bytes sent on the *current* socket. Deepgram's word timestamps are
     * seconds of audio received on that connection (they restart at zero on
     * reconnect), so this is the clock to compare them against.
     */
    let bytesSentThisSocket = 0;
    const bytesPerSecond = (options.sampleRate ?? 16000) * 2;
    // ponytail: ~2 s of audio is replayed after a reconnect; anything older
    // is dropped. Raise STT_REPLAY_BUFFER_MS if outages routinely run longer
    // (replay is sent in one burst, so Deepgram sees it faster than real time).
    const replay = new AudioReplayBuffer(
      Math.floor((bytesPerSecond * STT_REPLAY_BUFFER_MS) / 1000),
    );

    const emit = (event: SttEvent) => {
      this.logger.debug(
        `[${options.callId}] STT ${event.type}: ${event.transcript ?? ''}`,
      );
      callback?.(event);
    };

    const clearKeepAlive = () => {
      if (keepAliveTimer) {
        clearInterval(keepAliveTimer);
        keepAliveTimer = null;
      }
    };

    const clearReconnect = () => {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const startKeepAlive = () => {
      clearKeepAlive();
      // Deepgram closes idle sockets ~10s; ping every 5s while the call is live.
      keepAliveTimer = setInterval(() => {
        if (ws?.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'KeepAlive' }));
        }
      }, 5000);
    };

    const connect = () => {
      const params = deepgramListenParams(options);

      ws = new WebSocket(
        `wss://api.deepgram.com/v1/listen?${params.toString()}`,
        { headers: { Authorization: `Token ${apiKey}` } },
      );

      ws.on('open', () => {
        bytesSentThisSocket = 0;
        this.logger.log(`Deepgram stream opened for call ${options.callId}`);
        // Only announce recovery if someone was told it broke, so a normal
        // first connect stays silent.
        if (reconnectAttempts > 0) {
          emit({
            type: 'status',
            status: 'reconnected',
            message: `Transcription reconnected after ${reconnectAttempts} ${reconnectAttempts === 1 ? 'attempt' : 'attempts'}`,
            timestamp: Date.now(),
            isFinal: false,
          });
        }
        reconnectAttempts = 0;
        // Oldest first, before any new frame, so Deepgram hears it in order.
        for (const buffered of replay.drain()) {
          ws?.send(buffered);
          bytesSentThisSocket += buffered.length;
        }
        startKeepAlive();
      });

      ws.on('message', (data) => {
        try {
          const message = JSON.parse(data.toString()) as {
            type?: string;
            channel?: {
              alternatives?: Array<{
                transcript?: string;
                confidence?: number;
                words?: Array<{ end?: number }>;
              }>;
            };
            /** Segment start and length, in seconds of audio on this socket. */
            start?: number;
            duration?: number;
            is_final?: boolean;
            speech_final?: boolean;
          };

          if (message.type === 'SpeechStarted') {
            speechActive = true;
            emit({
              type: 'speech_start',
              timestamp: Date.now(),
              isFinal: false,
              speakerId: options.participantId,
              raw: message,
            });
            return;
          }

          if (message.type === 'Results') {
            const transcript =
              message.channel?.alternatives?.[0]?.transcript ?? '';
            const confidence =
              message.channel?.alternatives?.[0]?.confidence;
            const isFinal = message.is_final === true;

            if (!transcript && !isFinal) return;

            emit({
              type: isFinal ? 'final' : 'interim',
              transcript,
              confidence,
              timestamp: Date.now(),
              isFinal,
              speakerId: options.participantId,
              raw: message,
            });

            if (isFinal && message.speech_final) {
              speechActive = false;
              const now = Date.now();
              const words = message.channel?.alternatives?.[0]?.words;
              const lastWordEnd =
                words?.[words.length - 1]?.end ??
                (message.start !== undefined && message.duration !== undefined
                  ? message.start + message.duration
                  : undefined);
              emit({
                type: 'speech_end',
                timestamp: now,
                isFinal: false,
                speakerId: options.participantId,
                raw: message,
                speechEndedAtMs:
                  lastWordEnd === undefined
                    ? undefined
                    : speechEndedAt(now, bytesSentThisSocket / bytesPerSecond, lastWordEnd),
              });
            }
          }
        } catch (error) {
          this.logger.warn(
            `Failed to parse Deepgram message: ${(error as Error).message}`,
          );
        }
      });

      ws.on('error', (error) => {
        this.logger.error(
          `[${options.callId}] Deepgram WebSocket error: ${error.message}`,
        );
        // Kept for the 'close' handler below: close reports a code, not a
        // cause, and the cause ("connect ETIMEDOUT 1.2.3.4:443") is the part
        // worth putting in front of an operator.
        lastErrorMessage = error.message;
      });

      ws.on('close', (code, reason) => {
        clearKeepAlive();
        this.logger.log(
          `Deepgram stream closed for call ${options.callId} (code=${code} reason=${reason?.toString() || 'n/a'} closedByUs=${closedByUs})`,
        );

        if (closedByUs) return;

        // Auto-reconnect so idle/agent-speaking gaps don't kill the call.
        if (reconnectAttempts >= 5) {
          const message = `Deepgram reconnect gave up after ${reconnectAttempts} attempts${
            lastErrorMessage ? ` (${lastErrorMessage})` : ''
          }`;
          this.logger.error(`[${options.callId}] ${message}`);
          fatalCallback?.(new Error(message));
          return;
        }

        const delayMs = Math.min(1000 * 2 ** reconnectAttempts, 8000);
        reconnectAttempts += 1;
        this.logger.warn(
          `[${options.callId}] Deepgram reconnecting in ${delayMs}ms (attempt ${reconnectAttempts})`,
        );
        emit({
          type: 'status',
          status: 'reconnecting',
          message: lastErrorMessage
            ? `Transcription dropped (${lastErrorMessage}) — reconnecting, attempt ${reconnectAttempts}`
            : `Transcription dropped (code ${code}) — reconnecting, attempt ${reconnectAttempts}`,
          timestamp: Date.now(),
          isFinal: false,
        });
        clearReconnect();
        reconnectTimer = setTimeout(() => {
          if (!closedByUs) connect();
        }, delayMs);
      });
    };

    return {
      onEvent: (cb) => {
        callback = cb;
        if (!ws) connect();
      },

      onFatalError: (cb) => {
        fatalCallback = cb;
      },

      writeAudio: (chunk: Buffer) => {
        if (ws?.readyState === WebSocket.OPEN) {
          ws.send(chunk);
          bytesSentThisSocket += chunk.length;
        } else if (!closedByUs) {
          replay.push(chunk);
        }
      },

      end: async () => {
        closedByUs = true;
        replay.drain();
        clearKeepAlive();
        clearReconnect();
        if (ws?.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'CloseStream' }));
          ws.close();
        }
        ws = null;
        speechActive = false;
      },
    };
  }

  /** Fallback when no API key is configured */
  private createSimulatedStream(options: SttStreamOptions): SttStreamHandle {
    let callback: ((event: SttEvent) => void) | null = null;
    let chunkCount = 0;

    const emit = (event: SttEvent) => callback?.(event);

    return {
      onEvent: (cb) => {
        callback = cb;
      },
      writeAudio: (chunk: Buffer) => {
        chunkCount++;
        if (chunkCount === 1) {
          emit({
            type: 'speech_start',
            timestamp: Date.now(),
            isFinal: false,
            speakerId: options.participantId,
          });
        }
      },
      end: async () => {
        if (chunkCount > 0) {
          emit({
            type: 'final',
            transcript: 'Hello, I would like some help.',
            confidence: 0.9,
            timestamp: Date.now(),
            isFinal: true,
            speakerId: options.participantId,
          });
        }
      },
    };
  }
}
