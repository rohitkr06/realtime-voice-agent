import { LlmService } from './llm.service';
import type { LlmResponse } from '../common/types/llm.types';

type Impl = (onToken?: (t: string) => void) => Promise<LlmResponse>;

function service(impls: Record<string, Impl>) {
  const calls: { provider: string; apiKey?: string }[] = [];
  const make = (name: string) => ({
    name,
    generateResponse: (
      _req: unknown,
      apiKey?: string,
      _s?: AbortSignal,
      onToken?: (t: string) => void,
    ) => {
      calls.push({ provider: name, apiKey });
      return impls[name](onToken);
    },
  });
  const svc = new LlmService(
    { get: () => undefined } as any,
    make('openai') as any,
    make('claude') as any,
    make('openrouter') as any,
  );
  return { svc, calls };
}

const request = { conversationHistory: [], userUtterance: 'hi' };
const ok = (text: string): Promise<LlmResponse> =>
  Promise.resolve({ text, finishReason: 'stop' });
const rateLimited = () =>
  Promise.reject(new Error('OpenRouter API error (429): Rate limit exceeded'));

describe('LlmService.generateWithFallback', () => {
  it('moves to the next route, with its own key, when the first fails before any token', async () => {
    const { svc, calls } = service({
      openrouter: rateLimited,
      openai: () => ok('Hello from OpenAI'),
    });
    const notices: string[] = [];

    const result = await svc.generateWithFallback(
      request,
      [
        { provider: 'openrouter', apiKey: 'or-key' },
        { provider: 'openai', apiKey: 'oa-key' },
      ],
      undefined,
      undefined,
      (failed, next) => notices.push(`${failed}->${next}`),
    );

    expect(result.text).toBe('Hello from OpenAI');
    expect(calls).toEqual([
      { provider: 'openrouter', apiKey: 'or-key' },
      { provider: 'openai', apiKey: 'oa-key' },
    ]);
    expect(notices).toEqual(['openrouter->openai']);
  });

  it('does not fall back once a token has been streamed (it may already be spoken)', async () => {
    const { svc, calls } = service({
      openrouter: async (onToken) => {
        onToken?.('Namaste, ');
        throw new Error('connection reset');
      },
      openai: () => ok('never'),
    });

    await expect(
      svc.generateWithFallback(
        request,
        [{ provider: 'openrouter' }, { provider: 'openai' }],
        undefined,
        () => undefined,
      ),
    ).rejects.toThrow('connection reset');
    expect(calls.map((c) => c.provider)).toEqual(['openrouter']);
  });

  it('never retries a cancelled turn', async () => {
    const abort = new AbortController();
    const { svc, calls } = service({
      openrouter: () => {
        abort.abort();
        return Promise.reject(new DOMException('Aborted', 'AbortError'));
      },
      openai: () => ok('never'),
    });

    await expect(
      svc.generateWithFallback(
        request,
        [{ provider: 'openrouter' }, { provider: 'openai' }],
        abort.signal,
      ),
    ).rejects.toThrow('Aborted');
    expect(calls.map((c) => c.provider)).toEqual(['openrouter']);
  });
});
