import { ConfigService } from '@nestjs/config';
import { TtsService } from './tts.service';
import { CartesiaTtsProvider } from './providers/cartesia-tts.provider';
import { ElevenLabsTtsProvider } from './providers/elevenlabs-tts.provider';
import { OpenAiTtsProvider } from './providers/openai-tts.provider';
import { PyaiTtsProvider } from './providers/pyai-tts.provider';
import { RumikTtsProvider } from './providers/rumik-tts.provider';
import { SarvamTtsProvider } from './providers/sarvam-tts.provider';
import { TTS_CATALOG } from './voice-catalog';

describe('TtsService and the voice catalog', () => {
  const config = new ConfigService({});
  const service = new TtsService(
    config,
    new ElevenLabsTtsProvider(config),
    new OpenAiTtsProvider(config),
    new CartesiaTtsProvider(config),
    new PyaiTtsProvider(config),
    new RumikTtsProvider(config),
    new SarvamTtsProvider(config),
  );

  /**
   * The catalog is what the API validates against and what the UI renders, so
   * a provider that exists in one and not the other is invisible or unusable.
   * This fails when someone registers a provider and forgets the catalog entry.
   */
  it('lists exactly the providers TtsService can actually run', () => {
    expect(TTS_CATALOG.map((p) => p.id).sort()).toEqual(
      service.getAvailableProviders().sort(),
    );
  });
});
