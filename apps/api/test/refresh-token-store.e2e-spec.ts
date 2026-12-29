import { AuthenticationStorage, type RefreshTokenRecord } from '@nestjs/authentication';
import { authenticationStoreContract } from '@nestjs/authentication/testing';
import { asc } from 'drizzle-orm';
import { DrizzleRefreshTokenStore } from '../src/auth/drizzle-refresh-token.store.js';
import type { Database } from '../src/database/database.types.js';
import { refreshTokens } from '../src/database/schema/index.js';
import { useTestApp } from './support/test-app.js';

const DAY = 86_400_000;

function tokenRecord(id: string, userId: string, createdAt: number, familyExpiresAt: number) {
  return {
    id,
    familyId: `family-${id}`,
    userId,
    createdAt: new Date(createdAt),
    expiresAt: new Date(Math.min(createdAt + 7 * DAY, familyExpiresAt)),
    familyExpiresAt: new Date(familyExpiresAt),
  } satisfies RefreshTokenRecord;
}

// Not the concurrent cases: they need several connections, and the test has one rolled back transaction.
describe('DrizzleRefreshTokenStore (e2e)', () => {
  const ctx = useTestApp();

  const cases = authenticationStoreContract(
    () => ({
      refreshTokens: new DrizzleRefreshTokenStore(
        ctx.db as unknown as Database,
        new AuthenticationStorage(),
      ),
    }),
    { contracts: ['refreshTokens'] },
  );

  it('has cases to run', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  for (const contractCase of cases) {
    it(contractCase.name, () => contractCase.run());
  }

  it('deletes families past their 30 day end when it saves a token, whoever they belong to', async () => {
    const store = new DrizzleRefreshTokenStore(
      ctx.db as unknown as Database,
      new AuthenticationStorage(),
    );
    const now = Date.now();
    const storedIds = async () =>
      (
        await ctx.db
          .select({ id: refreshTokens.id })
          .from(refreshTokens)
          .orderBy(asc(refreshTokens.id))
      ).map(({ id }) => id);

    await store.saveRefreshToken(tokenRecord('live', 'user-b', now - DAY, now + 29 * DAY));
    await store.saveRefreshToken(tokenRecord('old', 'user-a', now - 40 * DAY, now - 10 * DAY));
    expect(await storedIds()).toEqual(['live', 'old']);

    await store.saveRefreshToken(tokenRecord('new', 'user-c', now, now + 30 * DAY));

    expect(await storedIds()).toEqual(['live', 'new']);
  });
});
