import { Module } from '@nestjs/common';
import { AccountModule } from '../account/account.module';
import { isMongoPersistence } from '../persistence/persistence.config';
import { KnowledgeController } from './knowledge.controller';
import { KnowledgeService } from './knowledge.service';

@Module({
  // BYOK OpenAI keys (for embeddings) only exist in Mongo accounts mode.
  imports: [...(isMongoPersistence() ? [AccountModule] : [])],
  controllers: [KnowledgeController],
  providers: [KnowledgeService],
  exports: [KnowledgeService],
})
export class KnowledgeModule {}
