import { Global, Inject, Logger, Module, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import pg from 'pg';
import type { Env } from '../config/env.js';

export const PG_POOL = Symbol('PG_POOL');

export function createPool(connectionString: string, logger = new Logger('Database')): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    // Fail fast instead of hanging on the OS TCP timeout when Postgres is gone.
    connectionTimeoutMillis: 5_000,
    query_timeout: 10_000,
  });
  // Idle clients emit 'error' when Postgres restarts or drops the connection.
  // Without a listener Node treats it as an uncaught exception and the API dies.
  // The pool discards the broken client and opens a new one on the next query.
  pool.on('error', (err) => {
    logger.error(`Idle database client error: ${err.message}`);
  });
  return pool;
}

// A plain pg pool for now. Swap this for an ORM module once the data layer
// decision is recorded in DECISIONS.md.
@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        createPool(config.get('DATABASE_URL', { infer: true })),
    },
  ],
  exports: [PG_POOL],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: pg.Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
