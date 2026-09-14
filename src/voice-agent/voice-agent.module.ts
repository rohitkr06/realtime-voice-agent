import { Module } from '@nestjs/common';
import { VoiceAgentController } from './voice-agent.controller';
import { VoiceAgentService } from './voice-agent.service';
import { TurnDetectionService } from './turn-detection.service';
import { SessionConcurrencyService } from './session-concurrency.service';
import { AudioGateService } from './audio-gate.service';
import { SttModule } from '../stt/stt.module';
import { TtsModule } from '../tts/tts.module';
import { CallLogsModule } from '../call-logs/call-logs.module';
import { PerformanceModule } from '../performance/performance.module';
import { CostModule } from '../cost/cost.module';
import { LivekitRtcModule } from '../livekit/livekit-rtc.module';
import { OrchestrationModule } from '../orchestration/orchestration.module';
import { AgentsModule } from '../agents/agents.module';
import { RecordingModule } from '../recording/recording.module';
import { isMongoPersistence } from '../persistence/persistence.config';
import { AccountModule } from '../account/account.module';

@Module({
  imports: [
    SttModule,
    TtsModule,
    CallLogsModule,
    PerformanceModule,
    CostModule,
    LivekitRtcModule,
    OrchestrationModule,
    AgentsModule,
    RecordingModule,
    // BYOK account keys only exist in Mongo-backed accounts mode (see AccountModule).
    ...(isMongoPersistence() ? [AccountModule] : []),
  ],
  controllers: [VoiceAgentController],
  providers: [
    VoiceAgentService,
    TurnDetectionService,
    SessionConcurrencyService,
    AudioGateService,
  ],
  exports: [VoiceAgentService],
})
export class VoiceAgentModule {}
