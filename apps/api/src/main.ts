import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import type { Env } from './config/env.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  configureApp(app);
  app.enableCors({
    origin: config.get('CORS_ORIGIN', { infer: true }).split(','),
    credentials: true,
  });
  // Lets Docker's SIGTERM close the HTTP server and the DB pool cleanly.
  app.enableShutdownHooks();

  // Bind to all interfaces so the port is reachable from outside the container.
  await app.listen(config.get('PORT', { infer: true }), '0.0.0.0');
}
await bootstrap();
