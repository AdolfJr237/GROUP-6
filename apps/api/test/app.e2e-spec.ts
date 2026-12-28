import request from 'supertest';
import { useTestApp } from './support/test-app.js';

describe('Health (e2e)', () => {
  const ctx = useTestApp();

  it('GET /api/health/live', () => {
    return request(ctx.app.getHttpServer())
      .get('/api/health/live')
      .expect(200)
      .expect({ status: 'ok' });
  });

  it('GET /api/health reports the database as up', () => {
    return request(ctx.app.getHttpServer())
      .get('/api/health')
      .expect(200)
      .expect({ status: 'ok', database: 'up' });
  });
});
