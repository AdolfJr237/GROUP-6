import request from 'supertest';

// AppModule reads the environment on first import, so the stub must come first.
vi.stubEnv('SWAGGER_ENABLED', 'false');
const { useTestApp } = await import('./support/test-app.js');

afterAll(() => {
  vi.unstubAllEnvs();
});

describe('Swagger disabled (e2e)', () => {
  const ctx = useTestApp();

  it.each(['/api/docs', '/api/docs-json'])(
    'answers %s with 404 in the error shape',
    async (path) => {
      const res = await request(ctx.app.getHttpServer()).get(path).expect(404);
      expect(res.body).toMatchObject({ statusCode: 404, code: 'E_NOT_FOUND', details: [] });
    },
  );

  it('keeps the health endpoints', async () => {
    await request(ctx.app.getHttpServer()).get('/api/health/live').expect(200);
  });
});
