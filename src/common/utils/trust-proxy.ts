import type { INestApplication } from '@nestjs/common';
import type { Express } from 'express';

/**
 * Makes `req.ip`, which every rate limit is keyed on, the visitor's address.
 *
 * All dashboard traffic reaches the API through the web server, so without
 * this the whole site shares one bucket: five signups an hour for everybody.
 * X-Forwarded-For is believed only when the connection comes from this host or
 * a private network (the web and Caddy containers). A client that reaches the
 * API directly from the internet can't pick its own address.
 */
export function trustPrivateProxies(app: INestApplication): void {
  (app.getHttpAdapter().getInstance() as Express).set('trust proxy', [
    'loopback',
    'linklocal',
    'uniquelocal',
  ]);
}
