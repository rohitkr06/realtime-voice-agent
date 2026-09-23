import { buildFallbackChain, runWithFallback } from './tts-fallback';

describe('buildFallbackChain', () => {
  it('puts the configured provider first, then the platform default', () => {
    expect(
      buildFallbackChain('elevenlabs', 'openai', ['openai', 'cartesia', 'elevenlabs', 'pyai']),
    ).toEqual(['elevenlabs', 'openai', 'cartesia']);
  });

  it('never repeats a provider', () => {
    const chain = buildFallbackChain('openai', 'openai', ['openai', 'cartesia']);
    expect(chain).toEqual(['openai', 'cartesia']);
    expect(new Set(chain).size).toBe(chain.length);
  });

  it('falls back to the platform default when no provider is configured', () => {
    expect(buildFallbackChain(undefined, 'cartesia', ['openai', 'cartesia'])[0]).toBe('cartesia');
  });

  it('caps attempts so one turn cannot stall behind every vendor timing out', () => {
    const chain = buildFallbackChain('a', 'b', ['c', 'd', 'e', 'f']);
    expect(chain).toHaveLength(3);
  });
});

describe('runWithFallback', () => {
  const ok = (value: string) => Promise.resolve(value);
  const fail = (message: string) => Promise.reject(new Error(message));

  it('returns the primary result without touching fallbacks', async () => {
    const tried: string[] = [];
    const result = await runWithFallback(['a', 'b'], {
      attempt: ({ provider }) => {
        tried.push(provider);
        return ok('primary');
      },
    });

    expect(result).toBe('primary');
    expect(tried).toEqual(['a']);
  });

  it('moves to the next provider when one fails before emitting audio', async () => {
    const tried: string[] = [];
    const result = await runWithFallback(['a', 'b', 'c'], {
      attempt: ({ provider }) => {
        tried.push(provider);
        return provider === 'a' ? fail('503 upstream') : ok(provider);
      },
    });

    expect(result).toBe('b');
    expect(tried).toEqual(['a', 'b']);
  });

  it('reports each fallback so the UI and logs can say what happened', async () => {
    const events: string[] = [];
    await runWithFallback(['a', 'b'], {
      attempt: ({ provider }) => (provider === 'a' ? fail('boom') : ok('b')),
      onFallback: (failed, next, error) => events.push(`${failed}->${next}:${error.message}`),
    });

    expect(events).toEqual(['a->b:boom']);
  });

  // The two guards that stop fallback making things worse.

  it('does NOT retry once audio has been emitted', async () => {
    const tried: string[] = [];
    await expect(
      runWithFallback(['a', 'b'], {
        attempt: ({ provider, markStreamed }) => {
          tried.push(provider);
          markStreamed(); // first chunk reached the room / the caller's buffer
          return fail('died mid-stream');
        },
      }),
    ).rejects.toThrow('died mid-stream');

    // Retrying would splice two takes together.
    expect(tried).toEqual(['a']);
  });

  it('does NOT retry an abort — the caller interrupted', async () => {
    const tried: string[] = [];
    const abortError = new Error('Aborted');
    abortError.name = 'AbortError';

    await expect(
      runWithFallback(['a', 'b'], {
        attempt: ({ provider }) => {
          tried.push(provider);
          return Promise.reject(abortError);
        },
      }),
    ).rejects.toThrow('Aborted');

    expect(tried).toEqual(['a']);
  });

  it('does NOT retry when the turn was cancelled even if the error looks ordinary', async () => {
    const tried: string[] = [];
    await expect(
      runWithFallback(['a', 'b'], {
        isAborted: () => true, // barge-in landed during the request
        attempt: ({ provider }) => {
          tried.push(provider);
          return fail('connection reset');
        },
      }),
    ).rejects.toThrow('connection reset');

    expect(tried).toEqual(['a']);
  });

  it('surfaces the last error when every provider fails', async () => {
    await expect(
      runWithFallback(['a', 'b'], {
        attempt: ({ provider }) => fail(`${provider} down`),
      }),
    ).rejects.toThrow('b down');
  });

  it('throws rather than hanging when the chain is empty', async () => {
    await expect(
      runWithFallback([], { attempt: () => ok('never') }),
    ).rejects.toThrow(/no provider available/);
  });
});
