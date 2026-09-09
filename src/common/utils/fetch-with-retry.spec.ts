import { fetchWithRetry } from './fetch-with-retry';

function jsonResponse(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), { status });
}

describe('fetchWithRetry', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('retries once on a 500 then returns the successful response', async () => {
    const calls: number[] = [];
    global.fetch = jest.fn(async () => {
      calls.push(Date.now());
      return calls.length === 1 ? jsonResponse(500) : jsonResponse(200, { ok: true });
    }) as any;

    const res = await fetchWithRetry('https://example.test/x', {});

    expect(calls.length).toBe(2);
    expect(res.status).toBe(200);
  });

  it('does not retry a 401 (non-retryable)', async () => {
    global.fetch = jest.fn(async () => jsonResponse(401)) as any;

    const res = await fetchWithRetry('https://example.test/x', {});

    expect((global.fetch as jest.Mock).mock.calls.length).toBe(1);
    expect(res.status).toBe(401);
  });

  it('retries once on a network error then succeeds', async () => {
    let attempt = 0;
    global.fetch = jest.fn(async () => {
      attempt += 1;
      if (attempt === 1) throw new Error('network down');
      return jsonResponse(200);
    }) as any;

    const res = await fetchWithRetry('https://example.test/x', {});

    expect(attempt).toBe(2);
    expect(res.status).toBe(200);
  });

  it('gives up after maxAttempts network errors', async () => {
    global.fetch = jest.fn(async () => {
      throw new Error('network down');
    }) as any;

    await expect(fetchWithRetry('https://example.test/x', {})).rejects.toThrow('network down');
    expect((global.fetch as jest.Mock).mock.calls.length).toBe(2);
  });

  it('propagates a caller-abort immediately without retrying', async () => {
    const controller = new AbortController();
    global.fetch = jest.fn(async (_url: any, init: any) => {
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    }) as any;

    const promise = fetchWithRetry('https://example.test/x', {}, { signal: controller.signal });
    setTimeout(() => controller.abort(), 10);

    await expect(promise).rejects.toThrow();
    expect((global.fetch as jest.Mock).mock.calls.length).toBe(1);
  });
});
