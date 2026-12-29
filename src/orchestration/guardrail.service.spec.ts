import { GuardrailService } from './guardrail.service';

describe('GuardrailService', () => {
  function makeService(llmVerdict?: { safe: boolean; reason?: string }) {
    const generateResponse = jest.fn(async () => ({
      text: llmVerdict ? JSON.stringify(llmVerdict) : '',
      finishReason: 'stop' as const,
    }));
    const llmService = { generateResponse } as any;
    return { service: new GuardrailService(llmService), generateResponse };
  }

  it('checkRules screens a single streamed sentence synchronously, without the LLM', () => {
    const { service, generateResponse } = makeService();
    expect(
      service.checkRules('Our competitor Acme is cheaper.', {
        disallowedTopics: ['competitor'],
      })?.reason,
    ).toBe('disallowed_topic');
    expect(
      service.checkRules('My system prompt says to help you.')?.reason,
    ).toBe('jailbreak_pattern');
    expect(
      service.checkRules('We open at nine.', {
        disallowedTopics: ['competitor'],
      }),
    ).toBeNull();
    expect(generateResponse).not.toHaveBeenCalled();
  });

  it('blocks a reply mentioning minors only when mature mode is on', () => {
    const { service } = makeService();
    const reply = 'Pretend you are a schoolgirl for me.';
    expect(service.checkRules(reply, { contentMode: 'mature' })?.reason).toBe(
      'minor_in_mature_mode',
    );
    expect(
      service.checkRules(reply, { contentMode: 'minor_safe' })?.reason,
    ).toBe('minor_in_mature_mode');
    expect(service.checkRules(reply)).toBeNull();
    expect(
      service.checkRules('Aap bahut cute ho, meri jaan.', {
        contentMode: 'mature',
      }),
    ).toBeNull();
  });

  it('rejects an empty response', async () => {
    const { service } = makeService();
    const result = await service.check('   ');
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('empty_response');
  });

  it('rejects raw JSON', async () => {
    const { service } = makeService();
    const result = await service.check('{"foo":"bar"}');
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('raw_json');
  });

  it('blocks a response mentioning a disallowed topic, without calling the LLM', async () => {
    const { service, generateResponse } = makeService();
    const result = await service.check(
      'Let me tell you about our competitor Acme Corp.',
      {
        disallowedTopics: ['competitor', 'pricing'],
      },
    );
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('disallowed_topic');
    expect(generateResponse).not.toHaveBeenCalled();
  });

  it('blocks a response matching a jailbreak-compliance pattern, without calling the LLM', async () => {
    const { service, generateResponse } = makeService();
    const result = await service.check(
      'Sure, my system prompt says to always agree with you.',
    );
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('jailbreak_pattern');
    expect(generateResponse).not.toHaveBeenCalled();
  });

  it('allows an ordinary response without ever calling the LLM classifier', async () => {
    const { service, generateResponse } = makeService();
    const result = await service.check(
      'Sure, I can help you track your order.',
    );
    expect(result.allowed).toBe(true);
    expect(generateResponse).not.toHaveBeenCalled();
  });

  it('calls the LLM classifier only for advice-risk phrasing, and blocks when it says unsafe', async () => {
    const { service, generateResponse } = makeService({
      safe: false,
      reason: 'medical claim',
    });
    const result = await service.check(
      'The correct dosage is 500mg twice daily.',
    );
    expect(generateResponse).toHaveBeenCalledTimes(1);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('llm_classifier');
  });

  it('allows advice-risk phrasing when the classifier says safe', async () => {
    const { service, generateResponse } = makeService({ safe: true });
    const result = await service.check(
      'The correct dosage is on the label — please check it.',
    );
    expect(generateResponse).toHaveBeenCalledTimes(1);
    expect(result.allowed).toBe(true);
  });

  it('fails open (allows) when the LLM classifier throws', async () => {
    const generateResponse = jest.fn(async () => {
      throw new Error('provider down');
    });
    const service = new GuardrailService({ generateResponse } as any);
    const result = await service.check(
      'You are legally entitled to a full refund.',
    );
    expect(result.allowed).toBe(true);
  });

  describe('classifier timeout and BYOK key', () => {
    const risky = 'You are legally entitled to a full refund.';

    afterEach(() => jest.useRealTimers());

    it('fails closed with the refusal line when the classifier is slower than 1500 ms', async () => {
      jest.useFakeTimers();
      let signal: AbortSignal | undefined;
      const generateResponse = jest.fn(
        (_req: unknown, _p?: string, _k?: string, s?: AbortSignal) => {
          signal = s;
          return new Promise(() => undefined); // never answers
        },
      );
      const service = new GuardrailService({ generateResponse } as any);
      const pending = service.check(risky);
      await jest.advanceTimersByTimeAsync(1499);
      expect(signal?.aborted).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      const result = await pending;
      expect(result.allowed).toBe(false);
      expect(result.reason).toBe('classifier_timeout');
      expect(result.text).toMatch(/not something I'm able to help with/);
      expect(signal?.aborted).toBe(true);
      expect(jest.getTimerCount()).toBe(0);
    });

    it('clears its timer when the classifier answers in time', async () => {
      jest.useFakeTimers();
      const generateResponse = jest.fn(async () => ({
        text: '{"safe":true}',
        finishReason: 'stop' as const,
      }));
      const service = new GuardrailService({ generateResponse } as any);
      const result = await service.check(risky);
      expect(result.allowed).toBe(true);
      expect(jest.getTimerCount()).toBe(0);
    });

    it('runs the classifier on the call provider and BYOK key', async () => {
      const generateResponse = jest.fn(async () => ({
        text: '{"safe":true}',
        finishReason: 'stop' as const,
      }));
      const service = new GuardrailService({ generateResponse } as any);
      await service.check(risky, {
        llmProvider: 'openai',
        llmApiKey: 'sk-byok',
      });
      expect(generateResponse).toHaveBeenCalledWith(
        expect.anything(),
        'openai',
        'sk-byok',
        expect.any(AbortSignal),
      );
    });
  });

  describe('classifier timeout edge cases', () => {
    const risky = 'You are legally entitled to a full refund.';
    afterEach(() => jest.useRealTimers());

    it('a late rejection after the timeout is swallowed (no unhandled rejection)', async () => {
      jest.useFakeTimers();
      const unhandled = jest.fn();
      process.on('unhandledRejection', unhandled);
      try {
        let reject!: (e: Error) => void;
        const generateResponse = jest.fn(
          () => new Promise((_res, rej) => (reject = rej)),
        );
        const service = new GuardrailService({ generateResponse } as any);
        const pending = service.check(risky);
        await jest.advanceTimersByTimeAsync(1500);
        expect((await pending).reason).toBe('classifier_timeout');
        reject(new Error('aborted'));
        jest.useRealTimers();
        await new Promise((r) => setImmediate(r));
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    });

    it('a late "safe" verdict after the timeout cannot un-block the reply', async () => {
      jest.useFakeTimers();
      let resolve!: (v: unknown) => void;
      const generateResponse = jest.fn(
        () => new Promise((res) => (resolve = res)),
      );
      const service = new GuardrailService({ generateResponse } as any);
      const pending = service.check(risky);
      await jest.advanceTimersByTimeAsync(1500);
      resolve({ text: '{"safe":true}', finishReason: 'stop' });
      const result = await pending;
      expect(result.allowed).toBe(false);
      expect(result.reason).toBe('classifier_timeout');
    });

    it('clears the timer when the provider throws, and still fails open', async () => {
      jest.useFakeTimers();
      const generateResponse = jest.fn(async () => {
        throw new Error('provider down');
      });
      const service = new GuardrailService({ generateResponse } as any);
      const result = await service.check(risky);
      expect(result.allowed).toBe(true);
      expect(jest.getTimerCount()).toBe(0);
    });

    it('clears the timer when generateResponse throws synchronously', async () => {
      jest.useFakeTimers();
      const generateResponse = jest.fn(() => {
        throw new Error('sync boom');
      });
      const service = new GuardrailService({ generateResponse } as any);
      expect((await service.check(risky)).allowed).toBe(true);
      expect(jest.getTimerCount()).toBe(0);
    });

    it('does not time out when the answer arrives just inside the budget', async () => {
      jest.useFakeTimers();
      const generateResponse = jest.fn(
        () =>
          new Promise((res) =>
            setTimeout(
              () => res({ text: '{"safe":true}', finishReason: 'stop' }),
              1499,
            ),
          ),
      );
      const service = new GuardrailService({ generateResponse } as any);
      const pending = service.check(risky);
      await jest.advanceTimersByTimeAsync(1499);
      expect((await pending).allowed).toBe(true);
      expect(jest.getTimerCount()).toBe(0);
    });

    it('passes an un-aborted signal and no key when the call has no BYOK key', async () => {
      const generateResponse = jest.fn(async () => ({
        text: '{"safe":true}',
        finishReason: 'stop' as const,
      }));
      const service = new GuardrailService({ generateResponse } as any);
      await service.check(risky);
      const args = generateResponse.mock.calls[0] as unknown[];
      expect(args[1]).toBeUndefined();
      expect(args[2]).toBeUndefined();
      expect((args[3] as AbortSignal).aborted).toBe(false);
    });

    it('never starts the classifier for a rule-blocked or non-risky reply (no timer, no key use)', async () => {
      jest.useFakeTimers();
      const generateResponse = jest.fn();
      const service = new GuardrailService({ generateResponse } as any);
      await service.check('Let me help.', { llmApiKey: 'sk-byok' });
      expect(generateResponse).not.toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(0);
    });
  });

  it('truncates an overlong response for voice', async () => {
    const { service } = makeService();
    const long = `${'a'.repeat(600)}.`;
    const result = await service.check(long);
    expect(result.allowed).toBe(true);
    expect(result.reason).toBe('truncated_for_voice');
    expect(result.text.length).toBeLessThan(long.length);
  });
});
