import { WebhookService } from './webhook.service';
import { verifySignature } from './webhook-signing';

const target = {
  url: 'https://hooks.example.com/yumi?token=abc',
  secret: 'whsec_test',
};

function service(allowedHosts = '') {
  return new WebhookService({ get: () => allowedHosts } as never);
}

describe('WebhookService', () => {
  let fetchMock: jest.Mock;
  beforeEach(() => {
    jest.useFakeTimers();
    fetchMock = jest.fn();
    global.fetch = fetchMock as never;
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('posts a signed event the receiver can verify, without following redirects', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200 });
    service().send(target, 'call.ended', { callId: 'c1' });
    await jest.advanceTimersByTimeAsync(0);

    const [url, init] = fetchMock.mock.calls[0] as [
      string,
      RequestInit & { headers: Record<string, string> },
    ];
    expect(url).toBe(target.url);
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual' });
    expect(JSON.parse(init.body as string)).toMatchObject({
      type: 'call.ended',
      data: { callId: 'c1' },
    });
    expect(init.headers['X-Yumi-Event']).toBe('call.ended');
    const now = Math.floor(Date.now() / 1000);
    expect(
      verifySignature(
        'whsec_test',
        init.body as string,
        init.headers['X-Yumi-Signature'],
        now,
      ),
    ).toBe(true);
  });

  it('retries a server error, then stops once delivered', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: true, status: 200 });
    service().send(target, 'call.started', {});
    await jest.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(2_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(20_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a receiver rejection (4xx)', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 400 });
    service().send(target, 'call.started', {});
    await jest.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never calls a private address, and honours the allowed-host list', async () => {
    service().send(
      { ...target, url: 'http://169.254.169.254/latest/meta-data' },
      'call.ended',
      {},
    );
    service('other.com').send(target, 'call.ended', {});
    await jest.advanceTimersByTimeAsync(30_000);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
