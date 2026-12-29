import { PasswordHasher } from '@nestjs/authentication';
import type { ConfigService } from '@nestjs/config';
import { type Env, validateEnv } from '../config/env.js';
import { authenticationOptions, PASSWORD_HASHING } from './auth.options.js';

const DAY = 86_400_000;

function configOf(env: Env): ConfigService<Env, true> {
  return { get: (key: keyof Env) => env[key] } as unknown as ConfigService<Env, true>;
}

const env = validateEnv({
  DATABASE_URL: 'postgres://user:pass@localhost:5432/inventory',
  JWT_SECRET: 's'.repeat(32),
});

describe('authenticationOptions', () => {
  it('hashes passwords with scrypt N=2^15, r=8, p=3', () => {
    expect(PASSWORD_HASHING).toEqual({ logN: 15, r: 8, p: 3 });
    expect(authenticationOptions(configOf(env)).password).toEqual({ logN: 15, r: 8, p: 3 });
  });

  it('writes hashes that carry those parameters', async () => {
    const hasher = new PasswordHasher(authenticationOptions(configOf(env)).password);
    const hash = await hasher.hash('correct horse battery staple');

    expect(hash).toMatch(/^\$scrypt\$ln=15,r=8,p=3\$/);
    expect(await hasher.verify('correct horse battery staple', hash)).toBe(true);
    expect(hasher.needsRehash(hash)).toBe(false);
  });

  it('asks for a rehash of a hash made with the package defaults, so login upgrades it', () => {
    const hasher = new PasswordHasher(PASSWORD_HASHING);
    const packageDefault = `$scrypt$ln=17,r=8,p=1$${'A'.repeat(22)}$${'B'.repeat(43)}`;
    const current = `$scrypt$ln=15,r=8,p=3$${'A'.repeat(22)}$${'B'.repeat(43)}`;

    expect(hasher.needsRehash(packageDefault)).toBe(true);
    expect(hasher.needsRehash(current)).toBe(false);
  });

  it('ends every session 30 days after sign in, however often it refreshes', () => {
    expect(authenticationOptions(configOf(env)).refreshToken).toEqual({
      ttl: 7 * DAY,
      absoluteTtl: 30 * DAY,
    });
  });

  it('signs access tokens for this API with the configured secret and lifetime', () => {
    expect(authenticationOptions(configOf(env)).accessToken).toEqual({
      key: 's'.repeat(32),
      issuer: 'inventory-api',
      audience: 'inventory-api',
      ttl: 15 * 60_000,
    });
  });
});
