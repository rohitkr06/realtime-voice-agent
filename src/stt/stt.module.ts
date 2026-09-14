import { Module } from '@nestjs/common';
import { DeepgramSttProvider } from './providers/deepgram-stt.provider';
import { PyaiSttProvider } from './providers/pyai-stt.provider';
import { SttService } from './stt.service';

@Module({
  providers: [DeepgramSttProvider, PyaiSttProvider, SttService],
  exports: [SttService],
})
export class SttModule {}
