import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { errorResponses } from './api-responses.js';

export const SWAGGER_PATH = 'docs';
export const BEARER_AUTH = 'bearer';

const DESCRIPTION = [
  'REST API of the inventory restocking system. Every route is under /api and JSON keys are camelCase.',
  'Every error has the same shape: statusCode, code, message and details. Branch on code, which comes from a closed list of E_ values; details lists field errors for E_VALIDATION and is an empty array otherwise.',
  'Lists take page and limit and answer data and meta.',
  'The health endpoints are the one exception to the error shape: their 503 keeps the health body.',
  'Signed in routes take the short lived access token as Authorization: Bearer <token>. The refresh token is never in a body: it lives in the httpOnly __Host-refresh_token cookie, which only refresh and logout read. A browser write (POST, PUT, PATCH or DELETE) from an origin the API does not trust answers 403 E_FORBIDDEN, whatever the route.',
].join('\n\n');

export function createSwaggerConfig(version: string): Omit<OpenAPIObject, 'paths'> {
  return new DocumentBuilder()
    .setTitle('Inventory API')
    .setDescription(DESCRIPTION)
    .setVersion(version)
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Short lived access token, sent as Authorization: Bearer <token>.',
      },
      BEARER_AUTH,
    )
    .addGlobalResponse(...errorResponses('E_INTERNAL'))
    .build();
}

export function setupSwagger(app: INestApplication, version: string): void {
  const config = createSwaggerConfig(version);
  SwaggerModule.setup(SWAGGER_PATH, app, () => SwaggerModule.createDocument(app, config), {
    useGlobalPrefix: true,
    raw: ['json'],
    customSiteTitle: 'Inventory API docs',
  });
}
