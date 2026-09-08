import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module';
import { RecordingModule } from '../recording/recording.module';
import { CallLogsController } from './call-logs.controller';
import { CallLogsService } from './call-logs.service';
import { PostCallAnalysisService } from './post-call-analysis.service';
import { AnalyticsService } from './analytics.service';

@Module({
  imports: [LlmModule, RecordingModule],
  controllers: [CallLogsController],
  providers: [CallLogsService, PostCallAnalysisService, AnalyticsService],
  exports: [CallLogsService, PostCallAnalysisService, AnalyticsService],
})
export class CallLogsModule {}
