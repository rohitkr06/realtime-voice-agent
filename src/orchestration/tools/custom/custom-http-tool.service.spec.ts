import { CustomHttpToolService } from './custom-http-tool.service';
import { CUSTOM_TOOL_KIND, CustomHttpToolDefinition } from './custom-tool.types';
import type { ToolExecutionContext } from '../../interfaces/tool-execution-context.interface';

/**
 * The redirect loop. Before it existed, `fetch` followed redirects itself and
 * only the FIRST url was ever SSRF-checked — so a public host answering
 * `302 Location: http://169.254.169.254/...` handed cloud instance credentials
 * back to the caller.
 */
describe('CustomHttpToolService redirect handling', () => {
  const configService = { get: () => '' } as never;
  const context: ToolExecutionContext = {
    callId: 'call-1',
    roomName: 'room-1',
    dynamicVariables: {},
    metadata: {},
  };

  const def = (): CustomHttpToolDefinition =>
    ({
      kind: CUSTOM_TOOL_KIND,
      name: 'probe',
      description: 'probe',
      method: 'GET',
      url: 'https://api.example.com/start',
      headers: { Authorization: 'Bearer super-secret' },
      inputSchema: { type: 'object', properties: {} },
      timeoutMs: 5000,
    }) as unknown as CustomHttpToolDefinition;

  let fetchMock: jest.Mock;
  const originalFetch = global.fetch;

  /** Queue of responses; each call shifts one. */
  function queue(responses: Array<{ status: number; location?: string; body?: string }>) {
    fetchMock = jest.fn().mockImplementation(() => {
      const next = responses.shift();
      if (!next) throw new Error('unexpected extra fetch');
      const headers = new Headers();
      if (next.location) headers.set('location', next.location);
      headers.set('content-type', 'application/json');
      return Promise.resolve(
        new Response(next.body ?? '{"ok":true}', { status: next.status, headers }),
      );
    });
    global.fetch = fetchMock as unknown as typeof fetch;
  }

  afterEach(() => {
    global.fetch = originalFetch;
  });

  function service() {
    return new CustomHttpToolService(configService);
  }

  it('refuses a redirect into cloud metadata', async () => {
    queue([{ status: 302, location: 'http://169.254.169.254/latest/meta-data/' }]);

    await expect(service().execute(def(), {}, context)).rejects.toThrow(
      /not allowed|private or reserved/,
    );
    // The hop was never made.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refuses a redirect into an IPv4-mapped IPv6 metadata address', async () => {
    queue([{ status: 307, location: 'http://[::ffff:169.254.169.254]/latest/meta-data/' }]);

    await expect(service().execute(def(), {}, context)).rejects.toThrow(
      /not allowed|private or reserved/,
    );
  });

  it('follows a safe public redirect and returns the final body', async () => {
    queue([
      { status: 302, location: 'https://api.example.com/v2/start' },
      { status: 200, body: '{"value":42}' },
    ]);

    const result = await service().execute(def(), {}, context);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(result)).toContain('42');
  });

  it('never sends redirect: follow — every hop is ours to check', async () => {
    queue([{ status: 200 }]);
    await service().execute(def(), {}, context);

    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ redirect: 'manual' });
  });

  it('drops Authorization when a redirect crosses origins', async () => {
    queue([
      { status: 302, location: 'https://other.example.org/collect' },
      { status: 200 },
    ]);

    await service().execute(def(), {}, context);

    const firstHeaders = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>;
    const secondHeaders = fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>;
    expect(firstHeaders.Authorization).toBe('Bearer super-secret');
    expect(secondHeaders.Authorization).toBeUndefined();
  });

  it('keeps Authorization on a same-origin redirect', async () => {
    queue([
      { status: 302, location: 'https://api.example.com/v2/start' },
      { status: 200 },
    ]);

    await service().execute(def(), {}, context);

    const secondHeaders = fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>;
    expect(secondHeaders.Authorization).toBe('Bearer super-secret');
  });

  it('gives up rather than following a redirect chain forever', async () => {
    queue(
      Array.from({ length: 6 }, (_, i) => ({
        status: 302,
        location: `https://api.example.com/hop-${i}`,
      })),
    );

    await expect(service().execute(def(), {}, context)).rejects.toThrow(/Too many redirects/);
  });
});
