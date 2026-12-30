import { randomUUID } from 'node:crypto';
import type { PasswordHasher, TokenService } from '@nestjs/authentication';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import type pg from 'pg';
import { AppException } from '../src/common/errors/index.js';
import { createDatabase } from '../src/database/database.module.js';
import type { Database, Transaction } from '../src/database/database.types.js';
import { businesses, users } from '../src/database/schema/index.js';
import { UserAccessService } from '../src/users/user-access.service.js';
import { UsersService } from '../src/users/users.service.js';
import { FAST_PASSWORD_HASHER } from './support/auth.js';
import { barrier, useRealDatabase } from './support/real-pool.js';

const RACE_EMAILS = 'race-%@example.com';
const ROUNDS = 5;
const STEP_TIMEOUT_MS = 1500;
const TEST_TIMEOUT_MS = 20_000;

type Change = (db: Database, businessId: string, userId: string) => Promise<unknown>;

// Both transactions are open before either checks, so without the lock both checks would pass.
function gated(db: Database, arrive: () => Promise<void>): Database {
  return new Proxy(db, {
    get(target, key, receiver) {
      if (key !== 'transaction') return Reflect.get(target, key, receiver);
      return <T>(run: (tx: Transaction) => Promise<T>) =>
        target.transaction(async (tx) => {
          await arrive();
          return run(tx);
        });
    },
  });
}

type BeforeStatement = (text: string, pid: number) => Promise<void>;

function boundTo<T extends object>(target: T, key: string | symbol): unknown {
  const value: unknown = Reflect.get(target, key, target);
  return typeof value === 'function' ? value.bind(target) : value;
}

async function backendPid(client: pg.PoolClient): Promise<number> {
  try {
    const { rows } = await client.query<{ pid: number }>('select pg_backend_pid() as pid');
    return rows[0]?.pid ?? 0;
  } catch (error) {
    client.release(true);
    throw error;
  }
}

// A database on this pool whose transactions call `before` ahead of each statement they send.
function intercepted(pool: pg.Pool, before: BeforeStatement): Database {
  const connect = async (): Promise<pg.PoolClient> => {
    const client = await pool.connect();
    const pid = await backendPid(client);
    const query = async (config: pg.QueryConfig, values?: unknown[]) => {
      await before(config.text, pid);
      return client.query(config, values);
    };
    return new Proxy(client, {
      get: (target, key) => (key === 'query' ? query : boundTo(target, key)),
    });
  };
  return createDatabase(
    new Proxy(pool, { get: (target, key) => (key === 'connect' ? connect : boundTo(target, key)) }),
  );
}

function settle<T>(promise: Promise<T>): Promise<PromiseSettledResult<T>> {
  return Promise.allSettled([promise]).then(([result]) => result);
}

// Drizzle wraps the driver's error, whose message says what went wrong, such as a deadlock.
function reasonOf(error: unknown): string {
  if (error instanceof Error && error.cause instanceof Error) return error.cause.message;
  return String(error);
}

describe('The last Owner rule under concurrency (e2e)', () => {
  const real = useRealDatabase((db) =>
    db.transaction(async (tx) => {
      const owned = await tx
        .selectDistinct({ id: users.businessId })
        .from(users)
        .where(like(users.email, RACE_EMAILS));
      await tx.delete(users).where(like(users.email, RACE_EMAILS));
      if (owned.length > 0) {
        await tx.delete(businesses).where(
          inArray(
            businesses.id,
            owned.map(({ id }) => id),
          ),
        );
      }
    }),
  );

  const hasher = FAST_PASSWORD_HASHER.useValue as PasswordHasher;
  const revokeAll = vi.fn<TokenService['revokeAll']>();
  const tokens = { revokeAll } as unknown as TokenService;

  beforeEach(() => {
    revokeAll.mockReset().mockResolvedValue(undefined);
  });

  // The services the routes call, each on its own pooled connection.
  const deactivate: Change = (db, businessId, userId) =>
    new UserAccessService(db, hasher, tokens).deactivate(businessId, userId);
  const demote: Change = (db, businessId, userId) =>
    new UsersService(db, hasher).update(businessId, userId, { role: 'manager' });
  const activate: Change = (db, businessId, userId) =>
    new UserAccessService(db, hasher, tokens).activate(businessId, userId);

  // Read only lock views: how many backends block this one, and how many it blocks.
  async function blockersOf(pid: number): Promise<number> {
    const { rows } = await real.db.execute<{ count: number }>(
      sql`select cardinality(pg_blocking_pids(${pid}))::int as count`,
    );
    return rows[0]?.count ?? 0;
  }

  async function blockedBy(pid: number): Promise<number> {
    const { rows } = await real.db.execute<{ count: number }>(
      sql`select count(*)::int as count from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid))`,
    );
    return rows[0]?.count ?? 0;
  }

  const until = (step: string, check: () => Promise<boolean>) =>
    vi.waitFor(
      async () => {
        expect(await check(), step).toBe(true);
      },
      { timeout: STEP_TIMEOUT_MS, interval: 5 },
    );

  async function businessWithTwoOwners(): Promise<{ businessId: string; x: string; y: string }> {
    return real.db.transaction(async (tx) => {
      const [business] = await tx
        .insert(businesses)
        .values({ name: 'Race Shop', currency: 'NGN', timezone: 'Africa/Lagos' })
        .returning({ id: businesses.id });
      if (!business) throw new Error('Inserting the business returned no row');
      const [x, y] = await tx
        .insert(users)
        .values(
          ['X', 'Y'].map((name) => ({
            businessId: business.id,
            email: `race-${randomUUID()}@example.com`,
            fullName: `Owner ${name}`,
            passwordHash: 'unused',
            role: 'owner' as const,
          })),
        )
        .returning({ id: users.id });
      if (!x || !y) throw new Error('Inserting the owners returned no rows');
      return { businessId: business.id, x: x.id, y: y.id };
    });
  }

  const activeOwners = (businessId: string) =>
    real.db
      .select({ id: users.id })
      .from(users)
      .where(
        and(eq(users.businessId, businessId), eq(users.role, 'owner'), eq(users.isActive, true)),
      );

  it.each([
    ['deactivate each other', deactivate, deactivate],
    ['demote each other', demote, demote],
    ['demote and deactivate each other', demote, deactivate],
  ])('two Owners who %s at once leave exactly one active Owner', async (_label, onX, onY) => {
    for (let round = 0; round < ROUNDS; round++) {
      const { businessId, x, y } = await businessWithTwoOwners();
      const db = gated(real.db, barrier(2));

      const results = await Promise.allSettled([onX(db, businessId, x), onY(db, businessId, y)]);

      const won = results.filter((result) => result.status === 'fulfilled');
      const lost = results.filter((result) => result.status === 'rejected');
      expect(won).toHaveLength(1);
      expect(lost).toHaveLength(1);
      expect(lost[0]?.reason).toBeInstanceOf(AppException);
      expect(lost[0]?.reason).toMatchObject({ code: 'E_LAST_OWNER' });

      const remaining = await activeOwners(businessId);
      expect(remaining).toHaveLength(1);
      const changed = remaining[0]?.id === x ? y : x;
      const changedBy = changed === x ? onX : onY;
      // Only a deactivation that committed signs its user out.
      expect(revokeAll.mock.calls).toEqual(changedBy === deactivate ? [[changed]] : []);
      revokeAll.mockClear();
    }
  });

  it(
    'a deactivate repeated while the user is activated answers every request',
    async () => {
      const owners = await businessWithTwoOwners();
      const [target, other] = [owners.x, owners.y].sort();
      await deactivate(real.db, owners.businessId, target);
      revokeAll.mockClear();

      // The first deactivate checks while the target is inactive, the activate lands, and the
      // second deactivate checks before the first one writes. Each step waits for the one before.
      const held = barrier(2, STEP_TIMEOUT_MS);
      // Its clock runs through both waits below, so it outlasts them and a stalled one reports.
      const go = barrier(2, 3 * STEP_TIMEOUT_MS);
      let firstPid = 0;
      let secondPid = 0;
      const firstDb = intercepted(real.pool, async (text, pid) => {
        if (!text.startsWith('update')) return;
        firstPid = pid;
        await held();
        await go();
      });
      const secondDb = intercepted(real.pool, async (_text, pid) => {
        secondPid = pid;
      });

      const first = settle(deactivate(firstDb, owners.businessId, target));
      await held();
      let activated = false;
      const activating = settle(activate(real.db, owners.businessId, target)).finally(() => {
        activated = true;
      });
      await until(
        'activate has committed, or waits on the first deactivate',
        async () => activated || (await blockedBy(firstPid)) > 0,
      );
      const second = settle(deactivate(secondDb, owners.businessId, target));
      await until(
        'the second deactivate waits on a lock',
        async () => secondPid !== 0 && (await blockersOf(secondPid)) > 0,
      );
      await go();

      const results = [await first, await activating, await second];

      const failures = results.flatMap((result) =>
        result.status === 'rejected' ? [reasonOf(result.reason)] : [],
      );
      expect(failures).toEqual([]);
      expect(await activeOwners(owners.businessId)).toContainEqual({ id: other });
      expect(revokeAll.mock.calls).toEqual([[target], [target]]);
    },
    TEST_TIMEOUT_MS,
  );
});
