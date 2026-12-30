import type pg from 'pg';
import { createDatabase, createPool } from '../../src/database/database.module.js';
import type { Database } from '../../src/database/database.types.js';
import { assertTestDatabaseUrl } from './database-url.js';

export interface RealDatabase {
  readonly db: Database;
  readonly pool: pg.Pool;
}

export type CleanUp = (db: Database) => Promise<void>;

// Statements commit for real, so cleanUp deletes what the file wrote, before and after it runs.
export function useRealDatabase(cleanUp: CleanUp): RealDatabase {
  let pool: pg.Pool | undefined;
  let db: Database | undefined;

  beforeAll(async () => {
    pool = createPool(assertTestDatabaseUrl(process.env.DATABASE_URL));
    db = createDatabase(pool);
    await cleanUp(db);
  });

  afterAll(async () => {
    try {
      if (db) await cleanUp(db);
    } finally {
      await pool?.end();
    }
  });

  return {
    get db() {
      if (!db) throw new Error('The real database is only available inside a test');
      return db;
    },
    get pool() {
      if (!pool) throw new Error('The real pool is only available inside a test');
      return pool;
    },
  };
}

// Holds every caller until `parties` of them wait, or rejects them all `timeoutMs` after the first.
export function barrier(parties: number, timeoutMs = 2000): () => Promise<void> {
  let waiting = 0;
  let timer: NodeJS.Timeout | undefined;
  let release = (): void => undefined;
  let fail = (_error: Error): void => undefined;
  const open = new Promise<void>((resolve, reject) => {
    release = resolve;
    fail = reject;
  });
  return () => {
    waiting += 1;
    if (waiting >= parties) {
      clearTimeout(timer);
      release();
    } else if (waiting === 1) {
      timer = setTimeout(() => {
        fail(new Error(`barrier: ${waiting} of ${parties} arrived within ${timeoutMs} ms`));
      }, timeoutMs);
    }
    return open;
  };
}
