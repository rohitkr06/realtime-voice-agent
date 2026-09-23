import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';

/**
 * End-to-end smoke + security regression suite.
 *
 * It replaces a test that POSTed /voice-agent/start and asserted 200 — that
 * needed real LiveKit credentials, so it returned 500 in any clean checkout
 * and had been failing silently ever since the suite itself stopped running.
 *
 * What is worth asserting here instead is everything that needs the whole
 * module graph wired up and cannot be covered by a unit test:
 *   - the app boots at all (catches DI/module-wiring regressions)
 *   - routes that must never make an outbound request to a private address
 *     still refuse to, through the real controller + pipe + service stack
 *   - global validation is actually applied
 *
 * Runs in memory persistence, so no Mongo, no LiveKit, no network.
 */
describe('Voice Agent Platform (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    // Mode is pinned in test/setup-e2e.ts — it has to be set before AppModule
    // is imported, which is already too late by the time this runs.
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    // Without this, ConversationCleanupService's interval outlives the tests
    // and Jest hangs — the same hook production needs to drain cleanly.
    app.enableShutdownHooks();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('boots and serves the voice catalog', async () => {
    const response = await request(app.getHttpServer())
      .get('/voice-catalog')
      .expect(200);

    expect(response.body.tts.length).toBeGreaterThan(0);
    expect(response.body.defaults.tts).toBeTruthy();
    // Every TTS provider the runtime can use must be in the catalog.
    for (const provider of response.body.tts) {
      expect(provider.models.length).toBeGreaterThan(0);
    }
  });

  it('rejects a custom tool aimed at cloud metadata', async () => {
    const response = await request(app.getHttpServer())
      .post('/agents/tools/custom/test')
      .send({
        definition: {
          name: 'probe',
          description: 'probe',
          method: 'GET',
          url: 'http://169.254.169.254/latest/meta-data/iam/security-credentials/',
          inputSchema: { type: 'object', properties: {} },
        },
        args: {},
      })
      .expect(201);

    expect(response.body.success).toBe(false);
    expect(response.body.error).toMatch(/not allowed|private or reserved/);
  });

  it('rejects the IPv4-mapped IPv6 form of the same address', async () => {
    const response = await request(app.getHttpServer())
      .post('/agents/tools/custom/test')
      .send({
        definition: {
          name: 'probe',
          description: 'probe',
          method: 'GET',
          url: 'http://[::ffff:169.254.169.254]/latest/meta-data/',
          inputSchema: { type: 'object', properties: {} },
        },
        args: {},
      })
      .expect(201);

    expect(response.body.success).toBe(false);
    expect(response.body.error).toMatch(/not allowed|private or reserved/);
  });

  it('applies global validation to unknown fields', async () => {
    await request(app.getHttpServer())
      .post('/session/start')
      .send({ notARealField: true })
      .expect(400);
  });

  it('rate-limits the outbound-request preview route', async () => {
    const send = () =>
      request(app.getHttpServer())
        .post('/agents/tools/custom/test')
        .send({
          definition: {
            name: 'probe',
            description: 'probe',
            method: 'GET',
            url: 'http://127.0.0.1/blocked-anyway',
            inputSchema: { type: 'object', properties: {} },
          },
          args: {},
        });

    // Limit is 20/min; the 21st must be refused rather than allowed to keep
    // probing. Sequential so the counter is deterministic.
    let sawTooMany = false;
    for (let i = 0; i < 25; i += 1) {
      const res = await send();
      if (res.status === 429) {
        sawTooMany = true;
        break;
      }
    }
    expect(sawTooMany).toBe(true);
  });

  it('serves unauthenticated liveness and readiness probes', async () => {
    await request(app.getHttpServer()).get('/health').expect(200, { status: 'ok' });
    // Memory mode has no database, so it is ready as soon as it is up.
    await request(app.getHttpServer())
      .get('/health/ready')
      .expect(200, { status: 'ready' });
  });

  it('fails /session/start up front when a provider key is missing', async () => {
    // Used to return 201 with a token for a room the agent never joined —
    // the failure only reached the server log.
    const response = await request(app.getHttpServer())
      .post('/session/start')
      .send({})
      .expect(400);

    expect(response.body.message).toMatch(/Connect your \w+ API key/);
  });

  it('404s an unknown route rather than leaking a stack trace', async () => {
    const response = await request(app.getHttpServer())
      .get('/definitely-not-a-route')
      .expect(404);

    expect(JSON.stringify(response.body)).not.toMatch(/at \w+ \(/);
  });
});
