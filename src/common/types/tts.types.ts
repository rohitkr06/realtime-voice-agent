export type TtsAudioFormat = 'pcm' | 'mp3' | 'wav' | 'opus';

export interface TtsRequest {
  text: string;
  voiceId?: string;
  format?: TtsAudioFormat;
  sampleRate?: number;
  /** Playback speed multiplier (1.0 = normal). Providers clamp to their own supported range. */
  speed?: number;
}

export interface TtsResult {
  audio: Buffer;
  format: TtsAudioFormat;
  durationMs?: number;
  sampleRate?: number;
}
