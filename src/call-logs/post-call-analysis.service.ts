import { Injectable, Logger, Inject } from '@nestjs/common';
import { LlmService } from '../llm/llm.service';
import type { AnalysisField, CallAnalysis } from '../common/types/call-log.types';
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
   * Resolves with what was written (and the transcript it came from) for the
   * call.analyzed webhook, or null when there was nothing to analyze.
   */
  async analyze(callId: string, fields: AnalysisField[] = []): Promise<AnalyzedCall | null> {
    try {
      const state = await this.convRepo.findByCallId(callId);
      if (!state?.transcriptHistory?.length) {
        this.logger.debug(`[${callId}] No transcript — skipping analysis`);
        return null;
      }

      const turns = state.transcriptHistory
        .filter((e) => e.text?.trim())
        .map((e) => `${e.role === 'user' ? 'User' : 'Agent'}: ${e.text.trim()}`)
        .join('\n');

      if (!turns) return null;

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
        return null;
      }

      const analysis = parseAnalysis(llmText, fields);
      if (!analysis) {
        this.logger.warn(
          `[${callId}] Could not parse LLM analysis response: "${llmText.slice(0, 100)}"`,
        );
        return null;
      }

      const written: CallAnalysis = { ...analysis, analyzedAt: Date.now() };
      await this.callRepo.writeAnalysis(callId, written);

      this.logger.log(
        `[${callId}] Post-call analysis written: sentiment=${analysis.sentiment} fields=${fields.length}`,
      );
      return {
        analysis: written,
        transcript: state.transcriptHistory
          .filter((e) => e.text?.trim())
          .map((e) => ({ role: e.role, text: e.text.trim(), timestamp: e.timestamp })),
      };
    } catch (err) {
      this.logger.warn(
        `[${callId}] Post-call analysis error: ${(err as Error).message}`,
      );
      return null;
    }
  }
}

export interface AnalyzedCall {
  analysis: CallAnalysis;
  transcript: { role: string; text: string; timestamp: number }[];
}
