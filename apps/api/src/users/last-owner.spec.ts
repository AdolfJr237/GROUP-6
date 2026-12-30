import type pg from 'pg';
import { AppException } from '../common/errors/index.js';
import { createDatabase } from '../database/database.module.js';
import { assertOtherActiveOwner } from './last-owner.js';

const BUSINESS = '0190f1a2-7b3c-7d4e-8f50-123456789abd';
const OWNER = '0190f1a2-7b3c-7d4e-8f50-123456789ab1';
const OTHER_OWNER = '0190f1a2-7b3c-7d4e-8f50-123456789ab2';
const STAFF = '0190f1a2-7b3c-7d4e-8f50-123456789ab3';

type Row = [id: string, role: string, isActive: boolean];

const owner = (id: string, isActive = true): Row => [id, 'owner', isActive];
const staff = (id: string): Row => [id, 'staff', true];

interface Query {
  text: string;
}

// A client that answers the locking select with these rows, so the real SQL can be checked.
function databaseWithRows(rows: Row[]) {
  const query = vi.fn((config: Query, _params?: unknown[]) =>
    Promise.resolve({ rows: config.text.startsWith('select') ? rows : [] }),
  );
  return { db: createDatabase({ query } as unknown as pg.Pool), query };
}

function check(rows: Row[], userId: string): Promise<void> {
  const { db } = databaseWithRows(rows);
  return db.transaction((tx) => assertOtherActiveOwner(tx, BUSINESS, userId));
}

describe('assertOtherActiveOwner', () => {
  it('locks the active Owners and the target of the business in one statement, in id order', async () => {
    const { db, query } = databaseWithRows([owner(OWNER), staff(STAFF)]);

    await db.transaction((tx) => assertOtherActiveOwner(tx, BUSINESS, STAFF));

    const selects = query.mock.calls.filter(([config]) => config.text.startsWith('select'));
    expect(selects).toHaveLength(1);
    expect(selects[0]?.[0].text).toBe(
      'select "id", "role", "is_active" from "users" where ("users"."business_id" = $1 and (("users"."role" = $2 and "users"."is_active" = $3) or "users"."id" = $4)) order by "users"."id" asc for no key update',
    );
    expect(selects[0]?.[1]).toEqual([BUSINESS, 'owner', true, STAFF]);
  });

  it.each([
    ['another active Owner remains', [owner(OWNER), owner(OTHER_OWNER)], OWNER],
    ['the user is not an Owner', [owner(OWNER), staff(STAFF)], STAFF],
    ['the user is a deactivated Owner', [owner(OWNER, false), owner(OTHER_OWNER)], OWNER],
    ['the user is not in the business', [owner(OWNER)], STAFF],
    ['nothing matches at all', [], OWNER],
  ])('passes when %s', async (_label, rows, userId) => {
    await expect(check(rows, userId)).resolves.toBeUndefined();
  });

  it.each([
    ['the user is the only active Owner', [owner(OWNER)], OWNER],
    ['no other row is an active Owner', [owner(OWNER, false)], OWNER],
  ])('throws E_LAST_OWNER when %s', async (_label, rows, userId) => {
    const error: unknown = await check(rows, userId).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AppException);
    expect(error).toMatchObject({ code: 'E_LAST_OWNER', status: 409 });
  });
});
