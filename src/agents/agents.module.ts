import { Module } from '@nestjs/common';
import { OrchestrationModule } from '../orchestration/orchestration.module';
import { TtsModule } from '../tts/tts.module';
import { AccountModule } from '../account/account.module';
import { isMongoPersistence } from '../persistence/persistence.config';
import { AgentsController } from './agents.controller';
import { AgentsService } from './agents.service';
import { AgentToolResolverService } from './agent-tool-resolver.service';
import { AgentSeederService } from './agent-seeder.service';

@Module({
  imports: [
    OrchestrationModule,
    // Voice preview synthesises through the same providers as live calls.
    TtsModule,
    // BYOK keys (for listing Cartesia voices) only exist in Mongo accounts mode.
    ...(isMongoPersistence() ? [AccountModule] : []),
  ],
  controllers: [AgentsController],
  providers: [AgentsService, AgentToolResolverService, AgentSeederService],
  exports: [AgentsService, AgentToolResolverService],
})
export class AgentsModule {}
