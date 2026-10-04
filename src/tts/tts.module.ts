import { Module } from '@nestjs/common';
import { CartesiaTtsProvider } from './providers/cartesia-tts.provider';
import { ElevenLabsTtsProvider } from './providers/elevenlabs-tts.provider';
import { OpenAiTtsProvider } from './providers/openai-tts.provider';
import { PyaiTtsProvider } from './providers/pyai-tts.provider';
import { RumikTtsProvider } from './providers/rumik-tts.provider';
import { SarvamTtsProvider } from './providers/sarvam-tts.provider';
import { TtsService } from './tts.service';

@Module({
  providers: [
    ElevenLabsTtsProvider,
    OpenAiTtsProvider,
    CartesiaTtsProvider,
    PyaiTtsProvider,
    RumikTtsProvider,
    SarvamTtsProvider,
    TtsService,
  ],
  exports: [TtsService],
})
export class TtsModule {}
