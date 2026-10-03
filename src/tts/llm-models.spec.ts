import { LLM_PROVIDERS, llmModelFor } from './voice-catalog';

describe('LLM model per agent', () => {
  it('runs the saved model when the provider lists it, else the provider default', () => {
    expect(llmModelFor('openai', 'gpt-4.1-mini')).toBe('gpt-4.1-mini');
    expect(llmModelFor('openai', undefined)).toBe('gpt-4.1-nano');
    expect(llmModelFor('openai', 'gpt-9-turbo')).toBe('gpt-4.1-nano');
    // A model of another provider is not a model of this one.
    expect(llmModelFor('openai', 'claude-sonnet-4-5')).toBe('gpt-4.1-nano');
  });

  it('leaves single-model providers to their own default (OpenRouter reads OPENROUTER_MODEL)', () => {
    expect(llmModelFor('openrouter', 'anything')).toBeUndefined();
    expect(llmModelFor('unknown-provider', 'x')).toBeUndefined();
  });

  it('prices every selectable model, and keeps the default model fundable', () => {
    for (const provider of LLM_PROVIDERS) {
      expect(provider.models[0].ownKeyOnly).toBeFalsy();
      for (const model of provider.models) {
        expect(model.pricePerMin).not.toBeNull();
      }
    }
  });
});
