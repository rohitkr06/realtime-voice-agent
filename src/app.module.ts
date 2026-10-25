import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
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
import { KnowledgeModule } from './knowledge/knowledge.module';
import { TwilioModule } from './twilio/twilio.module';
import { SuggestionsModule } from './suggestions/suggestions.module';
import { AuthModule } from './auth/auth.module';
import { AccountModule } from './account/account.module';
import { HealthController } from './health.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
    }),
    /**
     * Baseline per-IP rate limit on every route.
     *
     * There was none at all: /auth/login was an unthrottled brute-force
     * target, and unlimited signup defeated the per-owner concurrency cap
     * (N accounts × 10 sessions), which matters because a tenant without a
     * BYOK key falls back to the OPERATOR's provider keys. Auth routes get a
     * much tighter limit of their own via @Throttle — see AuthController.
     *
     * ponytail: in-memory storage, so limits are per-process. Behind multiple
     * replicas the effective limit multiplies by replica count. Swap in the
     * Redis storage provider when this runs on more than one instance.
     */
    ThrottlerModule.forRoot([
      { name: 'default', ttl: 60_000, limit: 120 },
    ]),
    PersistenceModule.forRoot(),
    PerformanceModule,
    SttModule,
    LlmModule,
    TtsModule,
    CallLogsModule,
    AgentsModule,
    KnowledgeModule,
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
  controllers: [HealthController],
  providers: [
    // Registered here rather than in AuthModule so throttling applies in BOTH
    // persistence modes — memory mode loads no AuthModule, and an unguarded
    // app is exactly the one that should not also be unthrottled.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule {}
