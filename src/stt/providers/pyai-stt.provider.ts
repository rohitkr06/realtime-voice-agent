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
 * PyAI "Hear" streaming STT — a standalone product, distinct from PyAI's
 * bundled Omni speech+LLM engine. Only Hear (STT) and Speak (TTS) are wired
 * up here, deliberately — this app stays provider-agnostic per pipeline
 * stage rather than adopting Omni's all-in-one speech+LLM bundle.
 * Protocol: https://docs.pyai.com/guides/streaming-stt
 */
@Injectable()
export class PyaiSttProvider implements SttProvider {
  readonly name = 'pyai';
  private readonly logger = new Logger(PyaiSttProvider.name);

  constructor(private readonly configService: ConfigService) {}

  transcribeStream(options: SttStreamOptions, apiKey?: string): SttStreamHandle {
    const key = apiKey ?? this.configService.get<string>('pyai.apiKey');
    if (!key) {
      this.logger.warn('PYAI_API_KEY not set — falling back to simulated STT');
      return this.createSimulatedStream(options);
    }
    return this.createPyaiStream(options, key);
  }

  private createPyaiStream(
    options: SttStreamOptions,
    apiKey: string,
  ): SttStreamHandle {
    let callback: ((event: SttEvent) => void) | null = null;
    let fatalCallback: ((err: Error) => void) | null = null;
    let ws: WebSocket | null = null;
    let speechActive = false;
    let closedByUs = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectAttempts = 0;
    /** Last socket-level error, so a close can report the cause and not just a code. */
    let lastErrorMessage: string | null = null;

    const emit = (event: SttEvent) => {
      this.logger.debug(
        `[${options.callId}] STT ${event.type}: ${event.transcript ?? ''}`,
      );
      callback?.(event);
    };

    const clearReconnect = () => {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const connect = () => {
      const sampleRate = options.sampleRate ?? 16000;
      const params = new URLSearchParams({
        protocol: 'pyai-hear-v1',
        model: 'pyai-hear',
        // Default 'en', not PyAI's own 'auto' default — auto-detect
        // mis-fired on real English speech (transcribed phonetically into
        // Devanagari/Hindi instead), and the agent config UI's "Default
        // (English)" label already promises English unless a language is
        // explicitly chosen. Matches DeepgramSttProvider's own 'en' default.
        language: options.language ?? 'en',
        sample_rate: String(sampleRate),
        encoding: 'pcm16',
        interim_results: 'true',
        // 800ms (their doc default) let too many brief noise blips finalize
        // as their own separate utterance segment in practice — 1000ms cuts
        // that down without reintroducing the stacked-timer lag the fast-
        // endpointing turn-detection change fixed elsewhere. This doesn't
        // touch actual VAD sensitivity (PyAI's docs expose no such knob) —
        // it only raises how long a pause has to be before a segment is
        // considered finished, so it can't fix noise being heard as speech
        // in the first place, only how eagerly it gets chopped into turns.
        endpointing_ms: '1000',
        numerals: 'true',
        smart_format: 'true',
        // Server-side auth per PyAI's docs — the subprotocol form is for
        // browser clients that can't set custom headers/query secrets.
        api_key: apiKey,
      });

      ws = new WebSocket(
        `wss://api.pyai.com/v1/audio/transcriptions/stream?${params.toString()}`,
      );

      ws.on('open', () => {
        this.logger.log(`PyAI Hear stream opened for call ${options.callId}`);
        // Only announce recovery if someone was told it broke.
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
      });

      ws.on('message', (data) => {
        try {
          const message = JSON.parse(data.toString()) as {
            type?: string;
            text?: string;
            utterance_id?: string;
            code?: string;
            message?: string;
          };

          switch (message.type) {
            case 'partial':
            case 'partial_stable': {
              if (!speechActive) {
                speechActive = true;
                emit({
                  type: 'speech_start',
                  timestamp: Date.now(),
                  isFinal: false,
                  speakerId: options.participantId,
                  raw: message,
                });
              }
              if (message.text) {
                emit({
                  type: 'interim',
                  transcript: message.text,
                  timestamp: Date.now(),
                  isFinal: false,
                  speakerId: options.participantId,
                  raw: message,
                });
              }
              return;
            }

            // `speech_final` is PyAI's confident endpoint (their equivalent
            // of Deepgram's speech_final) — it both finalizes the transcript
            // AND ends the utterance, so it emits both 'final' and
            // 'speech_end' the same turn TurnDetectionService's fast-confirm
            // path expects. `final` is a later full-context correction of
            // the same utterance and does not re-fire speech_end.
            case 'speech_final':
            case 'final': {
              speechActive = false;
              emit({
                type: 'final',
                transcript: message.text ?? '',
                timestamp: Date.now(),
                isFinal: true,
                speakerId: options.participantId,
                raw: message,
              });
              if (message.type === 'speech_final') {
                emit({
                  type: 'speech_end',
                  timestamp: Date.now(),
                  isFinal: false,
                  speakerId: options.participantId,
                  raw: message,
                });
              }
              return;
            }

            case 'error':
              this.logger.warn(
                `[${options.callId}] PyAI Hear error: ${message.code ?? ''} ${message.message ?? ''}`,
              );
              return;

            // config_ack / usage — nothing for the pipeline to act on.
            default:
              return;
          }
        } catch (error) {
          this.logger.warn(
            `Failed to parse PyAI Hear message: ${(error as Error).message}`,
          );
        }
      });

      ws.on('error', (error) => {
        this.logger.error(
          `[${options.callId}] PyAI Hear WebSocket error: ${error.message}`,
        );
        // Kept for the 'close' handler: close reports a code, not a cause.
        lastErrorMessage = error.message;
      });

      ws.on('close', (code, reason) => {
        this.logger.log(
          `PyAI Hear stream closed for call ${options.callId} (code=${code} reason=${reason?.toString() || 'n/a'} closedByUs=${closedByUs})`,
        );

        if (closedByUs) return;

        // 1008 (auth/policy) will never succeed on retry — fail fast rather
        // than burn through reconnect attempts on a bad key.
        if (code === 1008) {
          fatalCallback?.(new Error('PyAI Hear rejected the connection (auth/policy)'));
          return;
        }

        if (reconnectAttempts >= 5) {
          const message = `PyAI Hear reconnect gave up after ${reconnectAttempts} attempts${
            lastErrorMessage ? ` (${lastErrorMessage})` : ''
          }`;
          this.logger.error(`[${options.callId}] ${message}`);
          fatalCallback?.(new Error(message));
          return;
        }

        const delayMs = Math.min(1000 * 2 ** reconnectAttempts, 8000);
        reconnectAttempts += 1;
        this.logger.warn(
          `[${options.callId}] PyAI Hear reconnecting in ${delayMs}ms (attempt ${reconnectAttempts})`,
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
        // ponytail: dropped (not buffered) while reconnecting, same tradeoff
        // as the Deepgram provider — see its writeAudio comment.
        if (ws?.readyState === WebSocket.OPEN) {
          ws.send(chunk);
        }
      },

      end: async () => {
        closedByUs = true;
        clearReconnect();
        if (ws?.readyState === WebSocket.OPEN) {
          ws.close(1000);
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
