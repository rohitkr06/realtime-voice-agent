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
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { AppModule } from './app.module';

async function bootstrap() {
  const logger = new Logger('Bootstrap');

  const app = await NestFactory.create(AppModule, {
    rawBody: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  const port = process.env.PORT ?? 3000;
  await app.listen(port);
  logger.log(`Voice agent platform listening on port ${port}`);
}
bootstrap();
