import request from 'supertest';
import { PG_POOL } from '../src/database/database.module.js';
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

describe('Health with the database down (e2e)', () => {
  const unreachablePool = {
    query: () => Promise.reject(new Error('connection refused')),
    end: () => Promise.resolve(),
  };
  const ctx = useTestApp({ overrides: [{ provide: PG_POOL, useValue: unreachablePool }] });

  it('GET /api/health answers 503 with the health body, not the error shape', () => {
    return request(ctx.app.getHttpServer())
      .get('/api/health')
      .expect(503)
      .expect({ status: 'error', database: 'down' });
  });

  it('GET /api/health/live still answers 200', () => {
    return request(ctx.app.getHttpServer()).get('/api/health/live').expect(200);
  });
});
