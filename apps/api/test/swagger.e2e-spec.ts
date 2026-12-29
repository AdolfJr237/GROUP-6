import { readFileSync } from 'node:fs';
import request from 'supertest';
import { ConventionsProbeModule } from './support/conventions-probe.js';
import { useTestApp } from './support/test-app.js';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

interface OpenApiDocument {
  info: { title: string; version: string; description: string };
  paths: Record<string, Record<string, Record<string, Json>>>;
  components: { schemas: Record<string, Json>; securitySchemes: Record<string, Json> };
}

const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { version: string };

function nullPaths(value: Json, path = '$'): string[] {
  if (value === null) return [path];
  if (Array.isArray(value))
    return value.flatMap((item, index) => nullPaths(item, `${path}[${index}]`));
  if (typeof value === 'object') {
    return Object.entries(value).flatMap(([key, child]) => nullPaths(child, `${path}.${key}`));
  }
  return [];
}

function exampleOf(response: Json | undefined): Json | undefined {
  const content = (response as { content?: Record<string, { example?: Json }> } | undefined)
    ?.content;
  return content?.['application/json']?.example;
}

describe('Swagger (e2e)', () => {
  describe('with the real AppModule', () => {
    const ctx = useTestApp();

    async function fetchDocument(): Promise<OpenApiDocument> {
      const res = await request(ctx.app.getHttpServer())
        .get('/api/docs-json')
        .expect(200)
        .expect('Content-Type', /application\/json/);
      return res.body as OpenApiDocument;
    }

    it('serves the Swagger UI at /api/docs', async () => {
      const res = await request(ctx.app.getHttpServer()).get('/api/docs').expect(200);
      expect(res.text).toContain('swagger-ui');
    });

    it('generates the whole document with the title, version and bearer scheme', async () => {
      const doc = await fetchDocument();

      expect(doc.info).toMatchObject({ title: 'Inventory API', version });
      expect(doc.info.description).toContain('Authorization: Bearer <token>');
      expect(doc.info.description).toContain('httpOnly __Host-refresh_token cookie');
      expect(doc.info.description).toContain('answers 403 E_FORBIDDEN');
      expect(doc.components.securitySchemes.bearer).toEqual({
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: expect.any(String),
      });
      expect(Object.keys(doc.paths)).toEqual(
        expect.arrayContaining(['/api/health', '/api/health/live']),
      );
    });

    it('contains no null anywhere, examples included', async () => {
      expect(nullPaths((await fetchDocument()) as unknown as Json)).toEqual([]);
    });

    it('documents the health bodies, including the 503 that keeps its own shape', async () => {
      const { paths } = await fetchDocument();
      const ready = paths['/api/health']?.get?.responses as Record<string, Json>;
      const live = paths['/api/health/live']?.get?.responses as Record<string, Json>;

      expect(exampleOf(live['200'])).toEqual({ status: 'ok' });
      expect(exampleOf(ready['200'])).toEqual({ status: 'ok', database: 'up' });
      expect(exampleOf(ready['503'])).toEqual({ status: 'error', database: 'down' });
      expect(paths['/api/health']?.get?.summary).toBe('Readiness check');
    });

    it('documents every auth endpoint with its examples, and the bearer token only on /me', async () => {
      const { paths, components } = await fetchDocument();
      const expected: Array<[string, string, string[]]> = [
        ['/api/auth/register', 'post', ['201', '409', '422', '429', '500']],
        ['/api/auth/login', 'post', ['200', '401', '403', '422', '429', '500']],
        ['/api/auth/refresh', 'post', ['200', '401', '500']],
        ['/api/auth/logout', 'post', ['204', '500']],
        ['/api/auth/me', 'get', ['200', '401', '500']],
      ];

      for (const [path, method, statuses] of expected) {
        const operation = paths[path]?.[method] as Record<string, Json>;
        const responses = operation.responses as Record<string, Json>;
        expect(operation.summary).toEqual(expect.any(String));
        expect(operation.description).toEqual(expect.any(String));
        expect(Object.keys(responses).sort()).toEqual([...statuses].sort());
        for (const status of statuses.filter((code) => code !== '204')) {
          expect({ path, status, example: exampleOf(responses[status]) }).toEqual({
            path,
            status,
            example: expect.any(Object),
          });
        }
        expect(operation.security).toEqual(path === '/api/auth/me' ? [{ bearer: [] }] : undefined);
      }

      const login = paths['/api/auth/login']?.post?.responses as Record<string, Json>;
      expect(exampleOf(login['401'])).toMatchObject({ code: 'E_INVALID_CREDENTIALS' });
      expect(exampleOf(login['403'])).toMatchObject({ code: 'E_ACCOUNT_DEACTIVATED' });
      expect(exampleOf(login['429'])).toMatchObject({ code: 'E_RATE_LIMITED' });
      const register = paths['/api/auth/register']?.post?.responses as Record<string, Json>;
      expect(exampleOf(register['409'])).toMatchObject({ code: 'E_EMAIL_TAKEN' });
      expect(register['201']).toMatchObject({ headers: { 'Set-Cookie': expect.any(Object) } });
      for (const limited of [login, register]) {
        expect(limited['429']).toMatchObject({
          headers: { 'Retry-After': { schema: { type: 'integer', minimum: 1 } } },
        });
      }
      expect(login['401']).not.toHaveProperty('headers');

      expect(components.schemas.RegisterBody).toMatchObject({
        additionalProperties: false,
        example: expect.objectContaining({ email: 'ada@example.com' }),
      });
      expect(components.schemas.LoginBody).toMatchObject({ example: expect.any(Object) });
      expect(Object.keys(components.schemas)).toEqual(
        expect.arrayContaining(['AuthSession', 'AuthUser', 'AuthBusiness', 'AccessToken', 'Me']),
      );
    });

    it('documents 500 in the error shape on every operation', async () => {
      const { paths, components } = await fetchDocument();

      expect(components.schemas.ErrorResponse).toBeDefined();
      for (const operations of Object.values(paths)) {
        for (const operation of Object.values(operations)) {
          const responses = operation.responses as Record<string, Json>;
          expect(exampleOf(responses['500'])).toEqual({
            statusCode: 500,
            code: 'E_INTERNAL',
            message: 'An unexpected error occurred.',
            details: [],
          });
        }
      }
    });
  });

  describe('with the shared building blocks', () => {
    const ctx = useTestApp({ imports: [ConventionsProbeModule] });

    it('expands the pagination query and documents the paginated and error responses', async () => {
      const res = await request(ctx.app.getHttpServer()).get('/api/docs-json').expect(200);
      const doc = res.body as OpenApiDocument;
      const list = doc.paths['/api/probe']?.get as Record<string, Json>;
      const create = doc.paths['/api/probe']?.post as Record<string, Json>;
      const responses = list.responses as Record<string, Json>;

      expect(list.parameters).toEqual([
        expect.objectContaining({
          name: 'page',
          in: 'query',
          required: false,
          schema: expect.objectContaining({ type: 'integer', minimum: 1, maximum: 1_000_000 }),
        }),
        expect.objectContaining({
          name: 'limit',
          in: 'query',
          required: false,
          schema: expect.objectContaining({ type: 'integer', minimum: 1, maximum: 100 }),
        }),
      ]);
      expect(exampleOf(responses['200'])).toEqual({
        data: [{ id: '0190f1a2-7b3c-7d4e-8f50-123456789abc', name: 'Rice 5kg' }],
        meta: { page: 1, limit: 20, total: 1 },
      });
      expect(exampleOf(responses['422'])).toEqual({
        statusCode: 422,
        code: 'E_VALIDATION',
        message: 'The request contains invalid values.',
        details: [{ field: 'limit', message: 'Must be at most 100' }],
      });
      expect(doc.components.schemas).toHaveProperty('PageMeta');
      expect(doc.components.schemas).toHaveProperty('ProbeItem');

      expect(exampleOf((create.responses as Record<string, Json>)['422'])).toEqual({
        statusCode: 422,
        code: 'E_VALIDATION',
        message: 'The request contains invalid values.',
        details: [{ field: 'name', message: 'Must not be blank' }],
      });

      const conflict = (create.responses as Record<string, Json>)['409'] as {
        content: Record<string, { examples: Record<string, { value: { message: string } }> }>;
      };
      const examples = conflict.content['application/json']?.examples ?? {};
      expect(Object.keys(examples)).toEqual(['E_CONFLICT', 'E_CONFLICT_2']);
      expect(examples.E_CONFLICT_2?.value.message).toBe('A probe with this name already exists.');
      expect(nullPaths(doc as unknown as Json)).toEqual([]);
    });
  });
});
