import type { AuthenticationModuleOptions, PasswordHasherOptions } from '@nestjs/authentication';
import type { ConfigService } from '@nestjs/config';
import { type Env, SESSION_ABSOLUTE_TTL } from '../config/env.js';

const TOKEN_ISSUER = 'inventory-api';

// OWASP's lower memory scrypt choice: 32 MiB a hash instead of the package's 128 MiB.
export const PASSWORD_HASHING: Readonly<PasswordHasherOptions> = { logN: 15, r: 8, p: 3 };

export function authenticationOptions(
  config: ConfigService<Env, true>,
): AuthenticationModuleOptions {
  return {
    accessToken: {
      key: config.get('JWT_SECRET', { infer: true }),
      issuer: TOKEN_ISSUER,
      audience: TOKEN_ISSUER,
      ttl: config.get('ACCESS_TOKEN_TTL', { infer: true }),
    },
    refreshToken: {
      ttl: config.get('REFRESH_TOKEN_TTL', { infer: true }),
      absoluteTtl: SESSION_ABSOLUTE_TTL,
    },
    password: { ...PASSWORD_HASHING },
  };
}
