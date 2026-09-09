import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import configuration from './config/configuration';
import { isMongoPersistence } from './persistence/persistence.config';
import { PersistenceModule } from './persistence/persistence.module';
import { LivekitModule } from './livekit/livekit.module';
import { VoiceAgentModule } from './voice-agent/voice-agent.module';
import { SessionModule } from './session/session.module';
import { CallLogsModule } from './call-logs/call-logs.module';
import { PerformanceModule } from './performance/performance.module';
import { SttModule } from './stt/stt.module';
import { LlmModule } from './llm/llm.module';
import { TtsModule } from './tts/tts.module';
import { AgentsModule } from './agents/agents.module';
import { TwilioModule } from './twilio/twilio.module';
import { SuggestionsModule } from './suggestions/suggestions.module';
import { AuthModule } from './auth/auth.module';
import { AccountModule } from './account/account.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
    }),
    PersistenceModule.forRoot(),
    PerformanceModule,
    SttModule,
    LlmModule,
    TtsModule,
    CallLogsModule,
    AgentsModule,
    VoiceAgentModule,
    LivekitModule,
    SessionModule,
    TwilioModule,
    // Auth (accounts, per-user scoping, BYOK provider keys) stores everything
    // in MongoDB; there is no in-memory equivalent, so it's only wired up —
    // and the app is only guarded — when PERSISTENCE_PROVIDER=mongodb. In
    // memory mode the app stays fully open, single-tenant, local dev only.
    ...(isMongoPersistence() ? [AuthModule, AccountModule] : []),
    // Suggestions store post-call review feedback in MongoDB; there is no
    // in-memory equivalent, so this feature is only wired up when
    // PERSISTENCE_PROVIDER=mongodb.
    ...(isMongoPersistence() ? [SuggestionsModule] : []),
  ],
})
export class AppModule {}
