import { AuthenticationStorage } from '@nestjs/authentication';
import {
  authenticationStoreContract,
  type AuthenticationStoreFactory,
} from '@nestjs/authentication/testing';
import { like } from 'drizzle-orm';
import { DrizzleRefreshTokenStore } from '../src/auth/drizzle-refresh-token.store.js';
import { refreshTokens } from '../src/database/schema/index.js';
import { useRealDatabase } from './support/real-pool.js';

// The contract names every user it creates user-<uuid>.
const CONTRACT_USERS = 'user-%';

describe('DrizzleRefreshTokenStore under concurrency (e2e)', () => {
  const real = useRealDatabase(async (db) => {
    await db.delete(refreshTokens).where(like(refreshTokens.userId, CONTRACT_USERS));
  });

  const create: AuthenticationStoreFactory = () => ({
    refreshTokens: new DrizzleRefreshTokenStore(real.db, new AuthenticationStorage()),
  });

  // The serial cases already run inside the rolled back test transaction.
  const serial = new Set(
    authenticationStoreContract(create, { contracts: ['refreshTokens'] }).map(({ name }) => name),
  );
  const cases = authenticationStoreContract(create, {
    contracts: ['refreshTokens'],
    concurrent: true,
  }).filter(({ name }) => !serial.has(name));

  it('has the concurrent cases to run', () => {
    expect(cases.map(({ name }) => name)).toEqual([
      'refreshTokens: markRefreshTokenUsed() succeeds once under concurrency',
      'refreshTokens: concurrent refreshes of one token revoke the family (TokenService)',
    ]);
  });

  for (const contractCase of cases) {
    it(contractCase.name, () => contractCase.run());
  }
});
