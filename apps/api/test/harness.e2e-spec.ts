import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { PG_POOL } from '../src/database/database.module.js';
import type { Database, Transaction } from '../src/database/database.types.js';
import { createTestApp, useTestApp } from './support/test-app.js';
import { TestDatabase } from './support/test-database.js';

@Injectable()
class ProbeWriter {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async write(label: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`insert into harness_probe (label) values (${label})`);
    });
  }

  async writeThenFail(label: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`insert into harness_probe (label) values (${label})`);
      throw new Error('probe failure');
    });
  }
}

const createProbeTable = sql`create table harness_probe (label text not null)`;

describe('Test harness (e2e)', () => {
  describe('useTestApp', () => {
    const ctx = useTestApp({ providers: [ProbeWriter] });

    it('points the app and the test transaction at the scratch database', async () => {
      const appPool = ctx.app.get<pg.Pool>(PG_POOL);
      const fromApp = await appPool.query<{ name: string }>('select current_database() as name');
      const fromTest = await ctx.db.execute<{ name: string }>(
        sql`select current_database() as name`,
      );

      expect(fromApp.rows[0]?.name).toMatch(/_test$/);
      expect(fromTest.rows[0]?.name).toBe(fromApp.rows[0]?.name);
    });

    it('gives injected providers the test transaction and turns their transactions into savepoints', async () => {
      await ctx.db.execute(createProbeTable);
      const writer = ctx.app.get(ProbeWriter);

      await writer.write('kept');
      await expect(writer.writeThenFail('undone')).rejects.toThrow('probe failure');

      const { rows } = await ctx.db.execute(sql`select label from harness_probe`);
      expect(rows).toEqual([{ label: 'kept' }]);
    });
  });

  describe('TestDatabase', () => {
    const database = new TestDatabase();

    async function backendPid(tx: Transaction): Promise<number | undefined> {
      const { rows } = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      return rows[0]?.pid;
    }

    async function backendState(pid: number | undefined): Promise<string | undefined> {
      const { rows } = await database.pool.query<{ state: string | null }>(
        'select state from pg_stat_activity where pid = $1',
        [pid],
      );
      return rows[0]?.state ?? undefined;
    }

    afterAll(async () => {
      await database.close();
    });

    it('leaves nothing behind once the test transaction is rolled back', async () => {
      const tx = await database.begin();
      const pid = await backendPid(tx);
      const app = await createTestApp(tx, { providers: [ProbeWriter] });
      try {
        await tx.execute(createProbeTable);
        await app.get(ProbeWriter).write('written during the test');
        const during = await tx.execute(sql`select count(*)::int as count from harness_probe`);
        expect(during.rows).toEqual([{ count: 1 }]);
        expect(await backendState(pid)).toMatch(/^idle in transaction/);
      } finally {
        await app.close();
        await database.rollback();
      }

      expect(await backendState(pid)).not.toMatch(/^idle in transaction/);
      expect(database.pool.totalCount).toBeGreaterThan(0);
      expect(database.pool.idleCount).toBe(database.pool.totalCount);
      const after = await database.pool.query(
        `select to_regclass('public.harness_probe') as probe`,
      );
      expect(after.rows).toEqual([{ probe: null }]);
    });
  });
});
