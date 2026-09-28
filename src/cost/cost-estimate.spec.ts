import { llmPricing, sttPricePerMin, ttsPricePerMin } from './cost-estimate';

describe('per-minute cost estimate', () => {
  it('prices TTS for the agent speaking half the call', () => {
    // 450 chars/min: $40/1M → $0.018, $100/1M → $0.045.
    expect(ttsPricePerMin('cartesia')).toBe(0.018);
    expect(ttsPricePerMin('elevenlabs')).toBe(0.045);
    expect(ttsPricePerMin('rumik')).toBeNull(); // no published rate
  });

  it('prices STT by model and code-switching', () => {
    expect(sttPricePerMin('deepgram:nova-2')).toBe(0.0043);
    expect(sttPricePerMin('deepgram:nova-3:multi')).toBe(0.0092);
    expect(sttPricePerMin('nobody')).toBeNull();
  });

  it('splits the LLM cost into a base and a per-prompt-token part', () => {
    const nano = llmPricing('gpt-4.1-nano')!;
    // 4 turns × 337.5 history tokens × $0.1/1M + 112.5 output × $0.4/1M
    expect(nano.pricePerMin).toBeCloseTo(0.00018, 6);
    // 4 turns × 1,000 prompt tokens × $0.1/1M
    expect(nano.promptPricePerMinPer1kTokens).toBeCloseTo(0.0004, 6);

    const haiku = llmPricing('claude-haiku-4-5-20251001')!;
    expect(haiku.promptPricePerMinPer1kTokens).toBeCloseTo(0.004, 6);

    expect(llmPricing('nvidia/nemotron-3-ultra-550b-a55b:free')).toEqual({
      pricePerMin: 0,
      promptPricePerMinPer1kTokens: 0,
    });
    expect(llmPricing('some/unknown-model')).toBeNull();
  });
});
