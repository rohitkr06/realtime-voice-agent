// Load .env into process.env before ANY other import — several modules
// (voice-agent.module.ts's conditional AccountModule import, among others)
// call isMongoPersistence() directly inside their own `@Module({ imports })`
// array, which Node evaluates as soon as that file is require()'d. Those
// requires happen while this file's own imports below are being resolved —
// well before ConfigModule.forRoot() would otherwise load dotenv from
// inside AppModule's decorator — so without this, isMongoPersistence()
// reads an empty process.env everywhere except the one array
// (AppModule's own) that happens to list ConfigModule.forRoot() before it.
import 'dotenv/config';
import { Agent, setGlobalDispatcher } from 'undici';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { AppModule } from './app.module';
import { isMongoPersistence } from './persistence/persistence.config';
import { trustPrivateProxies } from './common/utils/trust-proxy';

/**
 * Memory persistence has no accounts, so AppModule does not load AuthModule —
 * which means no global guard and every route public (see app.module.ts).
 * That is fine for local dev and catastrophic anywhere else, and nothing used
 * to stop the shipped defaults (`PERSISTENCE_PROVIDER` unset → memory) from
 * being deployed exactly as-is. Refuse to start instead.
 */
function assertSafePersistenceMode(logger: Logger): void {
  if (isMongoPersistence()) return;

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'Refusing to start: PERSISTENCE_PROVIDER is "memory", which disables ' +
        'authentication entirely, but NODE_ENV=production. Set ' +
        'PERSISTENCE_PROVIDER=mongodb (with JWT_SECRET and ENCRYPTION_KEY), ' +
        'or set ALLOW_UNAUTHENTICATED_MEMORY_MODE=true if this really is a ' +
        'throwaway environment.',
    );
  }

  logger.warn(
    '⚠  PERSISTENCE_PROVIDER=memory — authentication is DISABLED and every ' +
      'API route is public. Local development only.',
  );
}

/**
 * fetch() (every LLM and HTTP TTS request) drops an idle connection after
 * 4 s by default. A caller's turn is usually longer than that, so each turn
 * paid a fresh TCP + TLS handshake to the LLM (measured ~30–120 ms).
 * 30 s spans a turn; a server closing the socket first is covered by
 * fetchWithRetry's one retry on a network error.
 */
setGlobalDispatcher(new Agent({ keepAliveTimeout: 30_000 }));

async function bootstrap() {
  const logger = new Logger('Bootstrap');

  if (process.env.ALLOW_UNAUTHENTICATED_MEMORY_MODE !== 'true') {
    assertSafePersistenceMode(logger);
  }

  const app = await NestFactory.create(AppModule, {
    rawBody: true,
  });
  trustPrivateProxies(app);

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  // Let in-flight calls finish instead of being severed on deploy.
  app.enableShutdownHooks();

  const port = process.env.PORT ?? 3000;
  await app.listen(port);
  logger.log(`Voice agent platform listening on port ${port}`);
}

void bootstrap().catch((err: Error) => {
  // Without this the process exits 0 on a failed boot and orchestrators
  // treat a refusal-to-start as a successful deploy.
  new Logger('Bootstrap').error(err.message);
  process.exit(1);
});
