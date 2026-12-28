import { Test } from '@nestjs/testing';
import type { Response } from 'express';
import { PG_POOL } from '../database/database.module.js';
import { HealthController } from './health.controller.js';

describe('HealthController', () => {
  const query = vi.fn();
  const status = vi.fn();
  const res = { status } as unknown as Response;
  let controller: HealthController;

  beforeEach(async () => {
    query.mockReset();
    status.mockReset();
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: PG_POOL, useValue: { query } }],
    }).compile();
    controller = moduleRef.get(HealthController);
  });

  it('reports liveness without touching the database', () => {
    expect(controller.live()).toEqual({ status: 'ok' });
    expect(query).not.toHaveBeenCalled();
  });

  it('reports the database as up when the ping succeeds', async () => {
    query.mockResolvedValue({ rows: [{ '?column?': 1 }] });
    await expect(controller.ready(res)).resolves.toEqual({ status: 'ok', database: 'up' });
    expect(status).not.toHaveBeenCalled();
  });

  it('answers 503 with the health body when the database is unreachable', async () => {
    query.mockRejectedValue(new Error('connection refused'));
    await expect(controller.ready(res)).resolves.toEqual({ status: 'error', database: 'down' });
    expect(status).toHaveBeenCalledWith(503);
  });
});
