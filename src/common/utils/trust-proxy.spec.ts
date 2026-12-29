import { Controller, INestApplication, Post } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import type { Server } from 'http';
import request from 'supertest';
import { trustPrivateProxies } from './trust-proxy';

@Controller()
class SignupStub {
  @Post('signup')
  signup() {
    return { ok: true };
  }
}

describe('trustPrivateProxies', () => {
  let app: INestApplication<Server>;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 2 }])],
      controllers: [SignupStub],
      providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
    }).compile();
    app = module.createNestApplication();
    trustPrivateProxies(app);
    await app.init();
  });

  afterEach(() => app.close());

  const signup = async (forwardedFor: string) =>
    (
      await request(app.getHttpServer())
        .post('/signup')
        .set('X-Forwarded-For', forwardedFor)
    ).status;

  it('limits each visitor separately', async () => {
    expect(await signup('203.0.113.1')).toBe(201);
    expect(await signup('203.0.113.1')).toBe(201);
    expect(await signup('203.0.113.1')).toBe(429);
    expect(await signup('203.0.113.2')).toBe(201);
  });

  it('sees through the private hops between the visitor and the API', async () => {
    expect(await signup('203.0.113.1, 172.18.0.4')).toBe(201);
    expect(await signup('203.0.113.1, 172.18.0.5')).toBe(201);
    expect(await signup('203.0.113.1')).toBe(429);
  });

  it('ignores an address the visitor put in the header themselves', async () => {
    expect(await signup('198.51.100.1, 203.0.113.1')).toBe(201);
    expect(await signup('198.51.100.2, 203.0.113.1')).toBe(201);
    expect(await signup('198.51.100.3, 203.0.113.1')).toBe(429);
  });
});
