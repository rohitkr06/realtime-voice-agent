import { Module } from '@nestjs/common';
import { OrchestrationModule } from '../orchestration/orchestration.module';
import { AgentsController } from './agents.controller';
import { AgentsService } from './agents.service';
import { AgentToolResolverService } from './agent-tool-resolver.service';
import { AgentSeederService } from './agent-seeder.service';

@Module({
  imports: [OrchestrationModule],
  controllers: [AgentsController],
  providers: [AgentsService, AgentToolResolverService, AgentSeederService],
  exports: [AgentsService, AgentToolResolverService],
})
export class AgentsModule {}
