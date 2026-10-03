import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import {
  assertUrlAllowed,
  parseAllowedHosts,
  ssrfDispatcher,
} from '../orchestration/tools/custom/custom-tool.util';
import {
  EVENT_HEADER,
  SIGNATURE_HEADER,
  signatureHeader,
} from './webhook-signing';

export type WebhookEventType = 'call.started' | 'call.ended' | 'call.analyzed';

export interface WebhookTarget {
  url: string;
  secret: string;
}

/** Delays before the 2nd and 3rd attempts. */
const RETRY_DELAYS_MS = [2_000, 10_000];
const ATTEMPT_TIMEOUT_MS = 5_000;

/**
 * Posts call lifecycle events to an agent's webhook URL, signed
 * (webhook-signing.ts). Fire-and-forget: never throws into the call path.
 *
 * The URL is customer input, so it is SSRF-checked on every attempt with the
 * custom-tool rules (CUSTOM_TOOL_ALLOWED_HOSTS, else the private-range
 * denylist), and redirects are not followed — a webhook endpoint has no
 * business redirecting, and following one would bypass the check.
 *
 * ponytail: retries live in this process (3 attempts over ~12 s); a restart
 * mid-retry drops the event. Durable delivery (a deliveries collection +
 * worker) when customers depend on every event.
 */
@Injectable()
export class WebhookService {
  private readonly logger = new Logger(WebhookService.name);

  constructor(private readonly configService: ConfigService) {}

  send(
    target: WebhookTarget,
    type: WebhookEventType,
    data: Record<string, unknown>,
  ): void {
    const body = JSON.stringify({
      id: randomUUID(),
      type,
      createdAt: Date.now(),
      data,
    });
    void this.deliver(target, type, body, 0);
  }

  private async deliver(
    target: WebhookTarget,
    type: WebhookEventType,
    body: string,
    attempt: number,
  ): Promise<void> {
    const label = `${type} → ${safeOrigin(target.url)} (attempt ${attempt + 1})`;
    try {
      const allowedHosts = parseAllowedHosts(
        this.configService.get<string>('customTools.allowedHosts'),
      );
      assertUrlAllowed(target.url, allowedHosts);
      const response = await fetch(target.url, {
        method: 'POST',
        redirect: 'manual',
        dispatcher: ssrfDispatcher(allowedHosts),
        signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Yumi-Webhooks/1',
          [EVENT_HEADER]: type,
          [SIGNATURE_HEADER]: signatureHeader(
            target.secret,
            body,
            Math.floor(Date.now() / 1000),
          ),
        },
        body,
      } as RequestInit);
      if (response.ok) {
        this.logger.log(`Webhook delivered: ${label}`);
        return;
      }
      // 4xx other than 408/429 is the receiver rejecting this event; retrying won't help.
      const retryable =
        response.status >= 500 ||
        response.status === 408 ||
        response.status === 429;
      this.logger.warn(`Webhook ${label} got HTTP ${response.status}`);
      if (!retryable) return;
    } catch (err) {
      const message = (err as Error).message;
      // A URL the SSRF rules reject never becomes acceptable on retry.
      if (/not allowed|allowed-host|Invalid URL|Only http/.test(message)) {
        this.logger.warn(`Webhook ${label} refused: ${message}`);
        return;
      }
      this.logger.warn(`Webhook ${label} failed: ${message}`);
    }
    const delay = RETRY_DELAYS_MS[attempt];
    if (delay === undefined) {
      this.logger.warn(
        `Webhook ${type} → ${safeOrigin(target.url)} gave up after ${attempt + 1} attempts`,
      );
      return;
    }
    setTimeout(
      () => void this.deliver(target, type, body, attempt + 1),
      delay,
    ).unref?.();
  }
}

/** Log the destination without its path or query, which may carry tokens. */
function safeOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '(invalid URL)';
  }
}
