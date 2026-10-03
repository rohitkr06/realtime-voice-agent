import {
  newWebhookSecret,
  signatureHeader,
  verifySignature,
} from './webhook-signing';

describe('webhook signatures', () => {
  const secret = 'whsec_test';
  const body = '{"type":"call.ended","data":{"callId":"c1"}}';

  it('verifies a header made with the same secret and body', () => {
    const header = signatureHeader(secret, body, 1_700_000_000);
    expect(header).toMatch(/^t=1700000000,v1=[0-9a-f]{64}$/);
    expect(verifySignature(secret, body, header, 1_700_000_010)).toBe(true);
  });

  it('rejects a tampered body, a wrong secret, or an old timestamp', () => {
    const header = signatureHeader(secret, body, 1_700_000_000);
    expect(
      verifySignature(secret, body.replace('c1', 'c2'), header, 1_700_000_000),
    ).toBe(false);
    expect(verifySignature('whsec_other', body, header, 1_700_000_000)).toBe(
      false,
    );
    expect(verifySignature(secret, body, header, 1_700_000_000 + 301)).toBe(
      false,
    );
  });

  it('generates distinct, prefixed secrets', () => {
    const a = newWebhookSecret();
    expect(a).toMatch(/^whsec_[0-9a-f]{48}$/);
    expect(newWebhookSecret()).not.toBe(a);
  });
});
