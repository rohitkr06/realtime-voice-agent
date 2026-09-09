import { TtsRequest, TtsResult } from '../../common/types/tts.types';

export const TTS_PROVIDER = Symbol('TTS_PROVIDER');

export interface TtsProvider {
  readonly name: string;
  /**
   * `onChunk`, when provided, is called with each PCM chunk as it's
   * produced/received — the full `TtsResult` (with the complete
   * concatenated buffer) is still returned at the end either way, so
   * non-streaming callers pass nothing and see no behavior change.
   */
  synthesizeSpeech(
    request: TtsRequest,
    apiKey?: string,
    signal?: AbortSignal,
    onChunk?: (chunk: Buffer) => void,
  ): Promise<TtsResult>;
}

export interface TtsProviderFactory {
  getProvider(name: string): TtsProvider;
  getAvailableProviders(): string[];
}
