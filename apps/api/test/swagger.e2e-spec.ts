import { readFileSync } from 'node:fs';
import request from 'supertest';
import { ConventionsProbeModule } from './support/conventions-probe.js';
import { useTestApp } from './support/test-app.js';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

interface OpenApiDocument {
  info: { title: string; version: string };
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
