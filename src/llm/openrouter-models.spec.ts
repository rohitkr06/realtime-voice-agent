import { isOpenRouterModelId, pickFreeModels } from './openrouter-models';

const model = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: id,
  pricing: { prompt: '0', completion: '0' },
  architecture: { output_modalities: ['text'] },
  supported_parameters: ['tools', 'temperature'],
  ...over,
});

describe('pickFreeModels', () => {
  it('keeps free, tool-capable text models in API order, by price not suffix', () => {
    const picked = pickFreeModels([
      model('stealth/space-bunny-alpha'), // free, no :free suffix
      model('openai/gpt-4o', { pricing: { prompt: '0.0000025', completion: '0.00001' } }),
      model('a/no-tools:free', { supported_parameters: ['temperature'] }),
      model('a/image-gen:free', { architecture: { output_modalities: ['image'] } }),
      model('nvidia/nemotron-3-ultra-550b-a55b:free'),
    ]);
    expect(picked.map((m) => m.id)).toEqual([
      'stealth/space-bunny-alpha',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
    ]);
  });
});

describe('isOpenRouterModelId', () => {
  it('accepts author/slug ids and rejects anything else', () => {
    expect(isOpenRouterModelId('qwen/qwen3.8-27b:free')).toBe(true);
    expect(isOpenRouterModelId('gpt-4o')).toBe(false);
    expect(isOpenRouterModelId('a/b c')).toBe(false);
    expect(isOpenRouterModelId(undefined)).toBe(false);
  });
});
