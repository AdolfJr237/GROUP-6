import { createRequire } from 'node:module';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Application } from 'express';
import { ApiExceptionFilter } from './common/errors/index.js';
import { setupSwagger } from './common/swagger/index.js';
import { RequestValidationPipe } from './common/validation/index.js';
import type { Env } from './config/env.js';

const { version } = createRequire(import.meta.url)('../package.json') as { version: string };

export function configureApp(app: INestApplication): void {
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  const express: Application = app.getHttpAdapter().getInstance();

  express.disable('x-powered-by');
  // A hop count, never true: true would take a client's forged X-Forwarded-For as its address.
  express.set('trust proxy', config.get('TRUST_PROXY_HOPS', { infer: true }));
  const trustedOrigins = config.get('CORS_ORIGIN', { infer: true });
  app.enableCsrfProtection({ trustedOrigins });
  app.enableCors({ origin: trustedOrigins, credentials: true });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new RequestValidationPipe());
  app.useGlobalFilters(new ApiExceptionFilter(app.getHttpAdapter()));
  if (config.get('SWAGGER_ENABLED', { infer: true })) {
    setupSwagger(app, version);
  }
}
