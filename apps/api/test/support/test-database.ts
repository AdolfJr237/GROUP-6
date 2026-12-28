import { TransactionRollbackError } from 'drizzle-orm';
import type pg from 'pg';
import { createDatabase, createPool } from '../../src/database/database.module.js';
import type { Database, Transaction } from '../../src/database/database.types.js';
import { assertTestDatabaseUrl } from './database-url.js';

interface OpenTransaction {
  finish: () => void;
  settled: Promise<void>;
}

export class TestDatabase {
  readonly pool: pg.Pool;
  private readonly db: Database;
  private open: OpenTransaction | undefined;

  constructor(databaseUrl = process.env.DATABASE_URL) {
    this.pool = createPool(assertTestDatabaseUrl(databaseUrl));
    this.db = createDatabase(this.pool);
  }

  // Drizzle commits when the callback returns, so it is held open until rollback().
  async begin(): Promise<Transaction> {
    if (this.open) {
      throw new Error('A test transaction is already open');
    }
    let finish = (): void => undefined;
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let opened = (_tx: Transaction): void => undefined;
    const ready = new Promise<Transaction>((resolve) => {
      opened = resolve;
    });

    const settled = this.db
      .transaction(async (tx) => {
        opened(tx);
        await finished;
        tx.rollback();
      })
      .catch((error: unknown) => {
        if (!(error instanceof TransactionRollbackError)) throw error;
      });

    const tx = await Promise.race([
      ready,
      settled.then(() => {
        throw new Error('The test transaction ended before it opened');
      }),
    ]);
    this.open = { finish, settled };
    return tx;
  }

  async rollback(): Promise<void> {
    const open = this.open;
    if (!open) return;
    this.open = undefined;
    open.finish();
    await open.settled;
  }

  async close(): Promise<void> {
    await this.rollback();
    await this.pool.end();
  }
}
