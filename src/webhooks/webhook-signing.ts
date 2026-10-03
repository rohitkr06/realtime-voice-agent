import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

/**
 * Webhook signatures, Stripe-style: `t=<unix seconds>,v1=<hex HMAC-SHA256>`
 * over `${t}.${rawBody}` with the agent's secret. The timestamp is inside
 * the MAC, so a receiver that rejects old `t` values also defeats replays.
 */

export const SIGNATURE_HEADER = 'X-Yumi-Signature';
export const EVENT_HEADER = 'X-Yumi-Event';

export function newWebhookSecret(): string {
  return `whsec_${randomBytes(24).toString('hex')}`;
}

export function signatureHeader(
  secret: string,
  rawBody: string,
  unixSeconds: number,
): string {
  const mac = createHmac('sha256', secret)
    .update(`${unixSeconds}.${rawBody}`)
    .digest('hex');
  return `t=${unixSeconds},v1=${mac}`;
}

/**
 * Receiver-side check, exported so docs/tests show exactly what to do:
 * recompute over the raw body and compare in constant time, and reject a
 * timestamp outside the tolerance window.
 */
export function verifySignature(
  secret: string,
  rawBody: string,
  header: string,
  nowSeconds: number,
  toleranceSeconds = 300,
): boolean {
  const parts = Object.fromEntries(
    header.split(',').map((p) => p.split('=', 2) as [string, string]),
  );
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(nowSeconds - t) > toleranceSeconds)
    return false;
  const expected = Buffer.from(
    signatureHeader(secret, rawBody, t).split('v1=')[1],
    'hex',
  );
  const given = Buffer.from(parts.v1 ?? '', 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
