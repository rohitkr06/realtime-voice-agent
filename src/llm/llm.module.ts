import { Module } from '@nestjs/common';
import { ClaudeLlmProvider } from './providers/claude-llm.provider';
import { OpenAiLlmProvider } from './providers/openai-llm.provider';
import { OpenRouterLlmProvider } from './providers/openrouter-llm.provider';
import { GroqLlmProvider } from './providers/groq-llm.provider';
import { LlmService } from './llm.service';

@Module({
  providers: [
    OpenAiLlmProvider,
    ClaudeLlmProvider,
    OpenRouterLlmProvider,
    GroqLlmProvider,
    LlmService,
  ],
  exports: [LlmService],
})
export class LlmModule {}
