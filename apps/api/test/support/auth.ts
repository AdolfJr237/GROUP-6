import { createHmac, randomUUID } from 'node:crypto';
import { PasswordHasher } from '@nestjs/authentication';
import type { INestApplication } from '@nestjs/common';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types.js';
import { type AuthSession, REFRESH_COOKIE } from '../../src/auth/index.js';
import type { ProviderOverride } from './test-app.js';

// scrypt at the production cost takes about 200 ms and 32 MiB a hash; tests only need a real hash.
export const FAST_PASSWORD_HASHER: ProviderOverride = {
  provide: PasswordHasher,
  useValue: new PasswordHasher({ logN: 10 }),
};

export const TEST_PASSWORD = 'correct horse battery staple';

export interface RegisterInput {
  businessName: string;
  currency: string;
  timezone: string;
  fullName: string;
  email: string;
  password: string;
}

export interface SignedIn extends AuthSession {
  email: string;
  password: string;
  refreshCookie: string;
}

export function registerInput(overrides: Partial<RegisterInput> = {}): RegisterInput {
  return {
    businessName: 'Corner Shop',
    currency: 'NGN',
    timezone: 'Africa/Lagos',
    fullName: 'Ada Obi',
    email: `owner-${randomUUID()}@example.com`,
    password: TEST_PASSWORD,
    ...overrides,
  };
}

export function refreshCookieOf(res: Response): string {
  const header = res.headers['set-cookie'] as unknown as string[] | undefined;
  const cookie = header?.find((line) => line.startsWith(`${REFRESH_COOKIE}=`));
  if (!cookie) {
    throw new Error(`The response set no ${REFRESH_COOKIE} cookie`);
  }
  return cookie.split(';')[0] ?? '';
}

export async function registerOwner(
  app: INestApplication<App>,
  overrides: Partial<RegisterInput> = {},
): Promise<SignedIn> {
  const input = registerInput(overrides);
  const res = await request(app.getHttpServer()).post('/api/auth/register').send(input).expect(201);
  return {
    ...(res.body as AuthSession),
    email: input.email,
    password: input.password,
    refreshCookie: refreshCookieOf(res),
  };
}

export async function login(
  app: INestApplication<App>,
  email: string,
  password = TEST_PASSWORD,
): Promise<SignedIn> {
  const res = await request(app.getHttpServer())
    .post('/api/auth/login')
    .send({ email, password })
    .expect(200);
  return { ...(res.body as AuthSession), email, password, refreshCookie: refreshCookieOf(res) };
}

export function bearer(accessToken: string): string {
  return `Bearer ${accessToken}`;
}

const base64url = (value: unknown): string =>
  Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

// An HS256 token shaped like the API's own, for tokens the API would never issue.
export function signAccessToken(
  claims: Record<string, unknown>,
  secret = process.env.JWT_SECRET ?? '',
): string {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: 'inventory-api',
    aud: 'inventory-api',
    jti: randomUUID(),
    iat: now,
    exp: now + 900,
    ...claims,
  };
  const unsigned = `${base64url({ alg: 'HS256', typ: 'JWT' })}.${base64url(payload)}`;
  const signature = createHmac('sha256', secret).update(unsigned).digest('base64url');
  return `${unsigned}.${signature}`;
}
