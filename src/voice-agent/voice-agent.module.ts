import { Module } from '@nestjs/common';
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
import { WebhooksModule } from '../webhooks/webhooks.module';
import { KnowledgeModule } from '../knowledge/knowledge.module';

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
    WebhooksModule,
    KnowledgeModule,
    // BYOK account keys only exist in Mongo-backed accounts mode (see AccountModule).
    ...(isMongoPersistence() ? [AccountModule] : []),
  ],
  providers: [
    VoiceAgentService,
    TurnDetectionService,
    SessionConcurrencyService,
    AudioGateService,
  ],
  exports: [VoiceAgentService],
})
export class VoiceAgentModule {}
