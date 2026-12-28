import { ConfigModule } from '@nestjs/config';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { bigint, pgTable } from 'drizzle-orm/pg-core';
import type pg from 'pg';
import { createDatabase, createPool, DatabaseModule, PG_POOL } from './database.module.js';

const UNREACHABLE_URL = 'postgres://user:pass@127.0.0.1:1/none';

describe('createPool', () => {
  it('logs idle client errors instead of crashing the process', async () => {
    const logger = { error: vi.fn() };
    const pool = createPool(UNREACHABLE_URL, logger as never);

    // An 'error' event with no listener would throw here.
    expect(() => pool.emit('error', new Error('terminating connection'))).not.toThrow();
    expect(logger.error).toHaveBeenCalledWith('Idle database client error: terminating connection');

    await pool.end();
  });

  it('sets connection and query timeouts', async () => {
    const pool = createPool(UNREACHABLE_URL);
    expect(pool.options.connectionTimeoutMillis).toBe(5_000);
    expect((pool.options as { query_timeout?: number }).query_timeout).toBe(10_000);
    await pool.end();
  });
});

describe('createDatabase', () => {
  it('maps camelCase keys to snake_case columns', async () => {
    const pool = createPool(UNREACHABLE_URL);
    const products = pgTable('products', { unitPrice: bigint({ mode: 'number' }) });

    const { sql } = createDatabase(pool).select().from(products).toSQL();

    expect(sql).toBe('select "unit_price" from "products"');
    await pool.end();
  });
});

describe('DatabaseModule', () => {
  async function compile() {
    return Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ DATABASE_URL: UNREACHABLE_URL })],
        }),
        DatabaseModule,
      ],
    }).compile();
  }

  it('builds the Drizzle database on the shared pool instead of opening another', async () => {
    const moduleRef = await compile();
    const pool = moduleRef.get<pg.Pool>(PG_POOL);
    const db = moduleRef.get<{ $client: unknown }>(getDrizzleToken());

    expect(db.$client).toBe(pool);

    await moduleRef.close();
  });

  it('ends the pool exactly once on shutdown', async () => {
    const moduleRef = await compile();
    const pool = moduleRef.get<pg.Pool>(PG_POOL);

    await expect(moduleRef.close()).resolves.toBeUndefined();
    expect(pool.ended).toBe(true);
  });
});
