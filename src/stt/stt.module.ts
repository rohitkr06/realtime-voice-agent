import { Module } from '@nestjs/common';
import { DeepgramSttProvider } from './providers/deepgram-stt.provider';
import { SttService } from './stt.service';

@Module({
  providers: [DeepgramSttProvider, SttService],
  exports: [SttService],
})
export class SttModule {}
