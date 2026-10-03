export type SttEventType =
  | 'raw'
  | 'interim'
  | 'final'
  | 'speech_start'
  | 'speech_end'
  /**
   * Health of the transcription stream itself, not speech. Emitted when the
   * provider drops and starts reconnecting, and again once it recovers —
   * audio spoken during that gap is lost, so the caller has to be able to
   * tell someone rather than leaving the room silently deaf.
   */
  | 'status';

/** Only meaningful on a 'status' event. */
export type SttStreamStatus = 'reconnecting' | 'reconnected';

export interface SttEvent {
  type: SttEventType;
  transcript?: string;
  confidence?: number;
  timestamp: number;
  speakerId?: string;
  isFinal: boolean;
  raw?: unknown;
  status?: SttStreamStatus;
  /** Operator-facing explanation for a 'status' event. */
  message?: string;
  /**
   * On 'speech_end': wall-clock estimate of when the caller actually stopped
   * talking, derived from the provider's audio timestamps. The event itself
   * arrives later — after the provider's endpointing silence plus processing
   * — and that gap is the real STT latency. Unset when the provider reports
   * no word timings.
   */
  speechEndedAtMs?: number;
}

export interface SttStreamOptions {
  callId: string;
  roomName: string;
  participantId: string;
  language?: string;
  /** Provider model id (Deepgram: nova-2 / nova-3). Providers with one model ignore it. */
  model?: string;
  /** End-of-speech silence the provider waits for (Deepgram); unset = its default. */
  endpointingMs?: number;
  sampleRate?: number;
  /** Terms to boost (brand names, product words). Providers without support ignore them. */
  keywords?: string[];
}

export interface SttStreamHandle {
  writeAudio(chunk: Buffer): void;
  end(): Promise<void>;
  onEvent(callback: (event: SttEvent) => void): void;
  onFatalError?(callback: (err: Error) => void): void;
}
