import { Injectable, Logger, Inject } from '@nestjs/common';
import { LlmService } from '../llm/llm.service';
import type { AnalysisField } from '../common/types/call-log.types';
import {
  CALL_LOGS_REPOSITORY,
  type CallLogsRepository,
} from './interfaces/call-logs-repository.interface';
import type { ConversationStateRepository } from '../orchestration/interfaces/conversation-state-repository.interface';
import { CONVERSATION_STATE_REPOSITORY } from '../orchestration/interfaces/conversation-state-repository.interface';
import { analysisPrompt, parseAnalysis } from './analysis-fields';

@Injectable()
export class PostCallAnalysisService {
  private readonly logger = new Logger(PostCallAnalysisService.name);

  constructor(
    private readonly llmService: LlmService,
    @Inject(CALL_LOGS_REPOSITORY)
    private readonly callRepo: CallLogsRepository,
    @Inject(CONVERSATION_STATE_REPOSITORY)
    private readonly convRepo: ConversationStateRepository,
  ) {}

  /**
   * Fire-and-forget — call from VoiceAgentService.stopSession without awaiting.
   * Reads the transcript from conversation state and writes analysis back to
   * the call record: summary, sentiment and the agent's custom `fields`.
   */
  async analyze(callId: string, fields: AnalysisField[] = []): Promise<void> {
    try {
      const state = await this.convRepo.findByCallId(callId);
      if (!state?.transcriptHistory?.length) {
        this.logger.debug(`[${callId}] No transcript — skipping analysis`);
        return;
      }

      const turns = state.transcriptHistory
        .filter((e) => e.text?.trim())
        .map((e) => `${e.role === 'user' ? 'User' : 'Agent'}: ${e.text.trim()}`)
        .join('\n');

      if (!turns) return;

      const prompt = analysisPrompt(turns, fields);

      let llmText = '';
      try {
        const result = await this.llmService.generateResponse({
          conversationHistory: [],
          userUtterance: prompt,
          messages: [{ role: 'user', content: prompt }],
        });
        llmText = result.text ?? '';
      } catch (err) {
        this.logger.warn(
          `[${callId}] LLM call failed during post-call analysis: ${(err as Error).message}`,
        );
        return;
      }

      const analysis = parseAnalysis(llmText, fields);
      if (!analysis) {
        this.logger.warn(
          `[${callId}] Could not parse LLM analysis response: "${llmText.slice(0, 100)}"`,
        );
        return;
      }

      await this.callRepo.writeAnalysis(callId, {
        ...analysis,
        analyzedAt: Date.now(),
      });

      this.logger.log(
        `[${callId}] Post-call analysis written: sentiment=${analysis.sentiment} fields=${fields.length}`,
      );
    } catch (err) {
      this.logger.warn(
        `[${callId}] Post-call analysis error: ${(err as Error).message}`,
      );
    }
  }
}
