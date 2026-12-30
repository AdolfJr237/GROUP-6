import { createHash } from 'node:crypto';
import { PasswordHasher } from '@nestjs/authentication';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import {
  ERROR_DESCRIPTIONS,
  ERROR_MESSAGES,
  ERROR_STATUS,
  type ErrorCode,
  type ErrorDetail,
} from '../src/common/errors/index.js';
import { businesses, refreshTokens, units, users } from '../src/database/schema/index.js';
import {
  bearer,
  FAST_PASSWORD_HASHER,
  login,
  refreshCookieOf,
  registerInput,
  registerOwner,
  signAccessToken,
  TEST_PASSWORD,
} from './support/auth.js';
import type { Env } from '../src/config/env.js';
import { useTestApp } from './support/test-app.js';

const UNKNOWN_ID = '0190f1a2-7b3c-7d4e-8f50-123456789abc';

function errorBody(code: ErrorCode, details: ErrorDetail[] = []) {
  return { statusCode: ERROR_STATUS[code], code, message: ERROR_MESSAGES[code], details };
}

interface DocumentedOperation {
  responses: Record<string, { description: string } | undefined>;
}
type DocumentedPaths = Record<string, Record<string, DocumentedOperation | undefined> | undefined>;

const UNAUTHENTICATED = errorBody('E_UNAUTHENTICATED');
const FORBIDDEN = errorBody('E_FORBIDDEN');
const TIME_ZONE_MESSAGE = 'Must be a current IANA time zone name, such as Africa/Lagos';
const DEFAULT_UNITS_BY_NAME = [
  { name: 'Carton', abbreviation: 'ctn', isActive: true },
  { name: 'Gram', abbreviation: 'g', isActive: true },
  { name: 'Kilogram', abbreviation: 'kg', isActive: true },
  { name: 'Litre', abbreviation: 'L', isActive: true },
  { name: 'Millilitre', abbreviation: 'ml', isActive: true },
  { name: 'Pack', abbreviation: 'pk', isActive: true },
  { name: 'Piece', abbreviation: 'pc', isActive: true },
];

const tokenOf = (cookie: string): string => cookie.slice(cookie.indexOf('=') + 1);

function attributesOf(setCookie: string): string[] {
  return setCookie
    .split(';')
    .slice(1)
    .map((part) => part.trim())
    .sort();
}

function expectClearedCookie(res: { headers: Record<string, unknown> }): void {
  const cookies = res.headers['set-cookie'] as string[];
  expect(cookies).toHaveLength(1);
  expect(cookies[0]).toMatch(/^__Host-refresh_token=;/);
  expect(attributesOf(cookies[0] ?? '')).toEqual([
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    'Secure',
  ]);
}

function checkViolated(error: unknown): string | undefined {
  for (let current = error; current instanceof Error; current = current.cause) {
    if ('code' in current && current.code === '23514' && 'constraint' in current) {
      return String(current.constraint);
    }
  }
  return undefined;
}
const hashOf = (token: string): string => createHash('sha256').update(token).digest('base64url');

describe('Auth (e2e)', () => {
  const ctx = useTestApp({ overrides: [FAST_PASSWORD_HASHER] });
  const http = () => request(ctx.app.getHttpServer());
  const hasher = FAST_PASSWORD_HASHER.useValue as PasswordHasher;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const me = (accessToken: string) =>
    http().get('/api/auth/me').set('Authorization', bearer(accessToken));
  const refresh = (cookie?: string) => {
    const req = http().post('/api/auth/refresh');
    return cookie === undefined ? req : req.set('Cookie', cookie);
  };
  const logout = (cookie?: string) => {
    const req = http().post('/api/auth/logout');
    return cookie === undefined ? req : req.set('Cookie', cookie);
  };
  const unitsOf = (businessId: string) =>
    ctx.db
      .select({ name: units.name, abbreviation: units.abbreviation, isActive: units.isActive })
      .from(units)
      .where(eq(units.businessId, businessId))
      .orderBy(units.name);

  describe('POST /api/auth/register', () => {
    it('creates the business and its owner, signs the owner in and stores only hashes', async () => {
      const input = registerInput({
        email: '  Ada.Obi@Example.COM ',
        businessName: ' Corner Shop ',
      });
      const res = await http().post('/api/auth/register').send(input).expect(201);

      expect(res.body).toEqual({
        accessToken: expect.any(String),
        expiresIn: 900,
        user: {
          id: expect.any(String),
          email: 'ada.obi@example.com',
          fullName: 'Ada Obi',
          role: 'owner',
          passwordChangeRequired: false,
        },
        business: {
          id: expect.any(String),
          name: 'Corner Shop',
          currency: 'NGN',
          currencyDigits: 2,
          timezone: 'Africa/Lagos',
        },
      });
      expect(JSON.stringify(res.body)).not.toContain(TEST_PASSWORD);

      const [user] = await ctx.db.select().from(users).where(eq(users.id, res.body.user.id));
      const [business] = await ctx.db
        .select()
        .from(businesses)
        .where(eq(businesses.id, res.body.business.id));
      expect(business).toMatchObject({ name: 'Corner Shop', currency: 'NGN' });
      expect(user).toMatchObject({
        businessId: business?.id,
        email: 'ada.obi@example.com',
        role: 'owner',
        isActive: true,
      });
      expect(user?.passwordHash).toMatch(/^\$scrypt\$/);
      expect(user?.passwordHash).not.toContain(TEST_PASSWORD);

      const refreshToken = tokenOf(refreshCookieOf(res));
      const stored = await ctx.db
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.userId, res.body.user.id));
      expect(stored).toHaveLength(1);
      expect(stored[0]?.id).toBe(hashOf(refreshToken));
      expect(stored[0]?.claims).toEqual({
        businessId: res.body.business.id,
        credentialsVersion: 0,
      });
      expect(user?.credentialsVersion).toBe(0);
    });

    it('sets __Host-refresh_token httpOnly, Secure, SameSite=Lax on Path=/ with no Domain, even outside production', async () => {
      const res = await http().post('/api/auth/register').send(registerInput()).expect(201);
      const cookies = res.headers['set-cookie'] as unknown as string[];
      expect(cookies).toHaveLength(1);
      const attributes = attributesOf(cookies[0] ?? '');

      expect(cookies[0]).toMatch(/^__Host-refresh_token=[A-Za-z0-9_-]{43};/);
      expect(attributes.filter((part) => !part.startsWith('Expires='))).toEqual([
        'HttpOnly',
        'Max-Age=604800',
        'Path=/',
        'SameSite=Lax',
        'Secure',
      ]);
      expect(attributes.filter((part) => part.startsWith('Expires='))).toHaveLength(1);
      expect(res.body).not.toHaveProperty('refreshToken');
    });

    it('answers 409 for an email that is taken, whatever its case or surrounding spaces', async () => {
      await registerOwner(ctx.app, { email: 'taken@example.com' });

      for (const email of ['taken@example.com', '  TAKEN@Example.com  ']) {
        const res = await http()
          .post('/api/auth/register')
          .send(registerInput({ email, businessName: 'Another Shop' }))
          .expect(409);
        expect(res.body).toEqual(errorBody('E_EMAIL_TAKEN'));
      }

      const owners = await ctx.db.select().from(users).where(eq(users.email, 'taken@example.com'));
      const shops = await ctx.db
        .select()
        .from(businesses)
        .where(eq(businesses.name, 'Another Shop'));
      expect(owners).toHaveLength(1);
      expect(shops).toEqual([]);
    });

    it('starts every new business with its own seven default units, all active', async () => {
      const first = await registerOwner(ctx.app);
      const second = await registerOwner(ctx.app);

      expect(await unitsOf(first.business.id)).toEqual(DEFAULT_UNITS_BY_NAME);
      expect(await unitsOf(second.business.id)).toEqual(DEFAULT_UNITS_BY_NAME);
    });

    it('leaves no business and no units behind when the owner cannot be created', async () => {
      const taken = await registerOwner(ctx.app);
      const unitsBefore = await ctx.db.$count(units);

      const res = await http()
        .post('/api/auth/register')
        .send(registerInput({ email: taken.email, businessName: 'Rolled Back Shop' }))
        .expect(409);
      expect(res.body).toEqual(errorBody('E_EMAIL_TAKEN'));

      expect(await ctx.db.$count(units)).toBe(unitsBefore);
      expect(await ctx.db.$count(businesses, eq(businesses.name, 'Rolled Back Shop'))).toBe(0);
    });

    it('starts the business with a 30 day expiry warning, and the database keeps it within 1 to 365', async () => {
      const owner = await registerOwner(ctx.app);
      const setWarning = (expiryWarningDays: number) =>
        ctx.db.transaction((tx) =>
          tx
            .update(businesses)
            .set({ expiryWarningDays })
            .where(eq(businesses.id, owner.business.id)),
        );

      const [stored] = await ctx.db
        .select({ expiryWarningDays: businesses.expiryWarningDays })
        .from(businesses)
        .where(eq(businesses.id, owner.business.id));
      expect(stored).toEqual({ expiryWarningDays: 30 });

      for (const days of [-1, 0, 366]) {
        await expect(setWarning(days)).rejects.toSatisfy(
          (error) => checkViolated(error) === 'businesses_expiry_warning_days_range',
        );
      }
      for (const days of [1, 365]) {
        await setWarning(days);
      }
    });

    it.each([
      ['a bad email', { email: 'not-an-email' }, 'email', 'Must be an email address'],
      [
        'a short password',
        { password: 'x'.repeat(11) },
        'password',
        'Must be at least 12 characters',
      ],
      [
        'a 129 character password',
        { password: 'x'.repeat(129) },
        'password',
        'Must be at most 128 characters',
      ],
      [
        'a password with a null character',
        { password: `${TEST_PASSWORD}\u0000` },
        'password',
        'Must not contain a null character',
      ],
      [
        '128 characters that NFKC makes longer than 4096 bytes',
        { password: '\uFDFA'.repeat(128) },
        'password',
        'Must be at most 128 characters',
      ],
      [
        'a currency ISO 4217 has withdrawn',
        { currency: 'HRK' },
        'currency',
        'Must be an ISO 4217 currency code, such as USD',
      ],
      [
        'an unknown currency',
        { currency: 'ABC' },
        'currency',
        'Must be an ISO 4217 currency code, such as USD',
      ],
      [
        'a currency in lower case',
        { currency: 'ngn' },
        'currency',
        'Must be an ISO 4217 currency code, such as USD',
      ],
      ['an unknown timezone', { timezone: 'Mars/Olympus' }, 'timezone', TIME_ZONE_MESSAGE],
      ['a timezone abbreviation', { timezone: 'EST' }, 'timezone', TIME_ZONE_MESSAGE],
      ['a UTC offset as the timezone', { timezone: '+01:00' }, 'timezone', TIME_ZONE_MESSAGE],
      ['a timezone in lower case', { timezone: 'asia/kolkata' }, 'timezone', TIME_ZONE_MESSAGE],
      ['a legacy timezone link', { timezone: 'US/Eastern' }, 'timezone', TIME_ZONE_MESSAGE],
      [
        'a timezone in another spelling',
        { timezone: 'America/New_york' },
        'timezone',
        TIME_ZONE_MESSAGE,
      ],
      [
        'a currency with no minor unit',
        { currency: 'XDR' },
        'currency',
        'Must be an ISO 4217 currency code, such as USD',
      ],
      [
        'a password with a lone surrogate',
        { password: `${TEST_PASSWORD}\uD800` },
        'password',
        'Must be valid text',
      ],
      ['a blank business name', { businessName: '   ' }, 'businessName', 'Must not be blank'],
      ['a blank full name', { fullName: '' }, 'fullName', 'Must not be blank'],
      [
        'a business name that is too long',
        { businessName: 'x'.repeat(121) },
        'businessName',
        'Must be at most 120 characters',
      ],
    ])('answers 422 for %s', async (_label, overrides, field, message) => {
      const res = await http()
        .post('/api/auth/register')
        .send(registerInput(overrides))
        .expect(422);
      expect(res.body).toEqual(errorBody('E_VALIDATION', [{ field, message }]));
    });

    it('answers 422 for an unknown key and for missing fields', async () => {
      const extra = await http()
        .post('/api/auth/register')
        .send({ ...registerInput(), role: 'owner' })
        .expect(422);
      expect(extra.body).toEqual(
        errorBody('E_VALIDATION', [{ field: 'role', message: 'Unknown field' }]),
      );

      const empty = await http().post('/api/auth/register').send({}).expect(422);
      expect(empty.body.details.map(({ field }: ErrorDetail) => field)).toEqual([
        'businessName',
        'currency',
        'timezone',
        'fullName',
        'email',
        'password',
      ]);
      expect(new Set(empty.body.details.map(({ message }: ErrorDetail) => message))).toEqual(
        new Set(['Required']),
      );
    });

    it.each(['Asia/Kolkata', 'Europe/Kyiv'])(
      'accepts the current name %s and stores it as sent',
      async (timezone) => {
        const owner = await registerOwner(ctx.app, { timezone });
        expect(owner.business.timezone).toBe(timezone);

        const [stored] = await ctx.db
          .select({ timezone: businesses.timezone })
          .from(businesses)
          .where(eq(businesses.id, owner.business.id));
        expect(stored).toEqual({ timezone });
      },
    );

    it('has the database refuse an email that is not trimmed and lowercased', async () => {
      const owner = await registerOwner(ctx.app);
      const insert = ctx.db.transaction((tx) =>
        tx.insert(users).values({
          businessId: owner.business.id,
          email: 'Mixed.Case@Example.com',
          fullName: 'Not Normalized',
          passwordHash: 'unused',
          role: 'staff',
        }),
      );

      await expect(insert).rejects.toSatisfy(
        (error) => checkViolated(error) === 'users_email_normalized',
      );

      const padded = ctx.db.transaction((tx) =>
        tx.insert(users).values({
          businessId: owner.business.id,
          email: ' padded@example.com ',
          fullName: 'Not Normalized',
          passwordHash: 'unused',
          role: 'staff',
        }),
      );
      await expect(padded).rejects.toSatisfy(
        (error) => checkViolated(error) === 'users_email_normalized',
      );
    });

    it('accepts UTC as a timezone and keeps spaces inside the password', async () => {
      const owner = await registerOwner(ctx.app, {
        timezone: 'UTC',
        password: '  spaces count here  ',
      });
      expect(owner.business.timezone).toBe('UTC');

      await login(ctx.app, owner.email, '  spaces count here  ');
      await http()
        .post('/api/auth/login')
        .send({ email: owner.email, password: 'spaces count here' })
        .expect(401);
    });
  });

  describe('the sign in cycle', () => {
    it('registers, reads me, refreshes, logs out, refuses the old cookie and logs in again', async () => {
      const owner = await registerOwner(ctx.app);

      const first = await me(owner.accessToken).expect(200);
      expect(first.body).toEqual({ user: owner.user, business: owner.business });

      const refreshed = await refresh(owner.refreshCookie).expect(200);
      expect(refreshed.body).toEqual({ accessToken: expect.any(String), expiresIn: 900 });
      const rotatedCookie = refreshCookieOf(refreshed);
      expect(rotatedCookie).not.toBe(owner.refreshCookie);
      await me(refreshed.body.accessToken).expect(200);

      const out = await logout(rotatedCookie).expect(204);
      expect(out.text).toBe('');
      expectClearedCookie(out);

      const afterLogout = await refresh(rotatedCookie).expect(401);
      expect(afterLogout.body).toEqual(UNAUTHENTICATED);

      const again = await login(ctx.app, owner.email);
      expect(again.user).toEqual(owner.user);
      expect(again.business).toEqual(owner.business);
      await me(again.accessToken).expect(200);
      await refresh(again.refreshCookie).expect(200);
    });

    it('logs in with the email in another case and with surrounding spaces', async () => {
      const owner = await registerOwner(ctx.app, { email: 'mixed@example.com' });
      const res = await http()
        .post('/api/auth/login')
        .send({ email: '  MIXED@Example.com ', password: TEST_PASSWORD })
        .expect(200);
      expect(res.body.user).toEqual(owner.user);
    });

    it('revokes the whole family when a used refresh token comes back, and logs a warning', async () => {
      const warn = vi.spyOn(Logger.prototype, 'warn');
      const owner = await registerOwner(ctx.app);
      const next = refreshCookieOf(await refresh(owner.refreshCookie).expect(200));

      const reused = await refresh(owner.refreshCookie).expect(401);
      expect(reused.body).toEqual(UNAUTHENTICATED);
      const successor = await refresh(next).expect(401);
      expect(successor.body).toEqual(UNAUTHENTICATED);

      const family = await ctx.db
        .select({ familyId: refreshTokens.familyId, revoked: refreshTokens.revoked })
        .from(refreshTokens)
        .where(eq(refreshTokens.userId, owner.user.id));
      expect(family).toHaveLength(2);
      expect(family.every(({ revoked }) => revoked)).toBe(true);

      const reuseWarnings = warn.mock.calls.filter(([message]) =>
        String(message).startsWith('Refresh token reused'),
      );
      expect(reuseWarnings).toEqual([
        [
          `Refresh token reused, family revoked: userId=${owner.user.id} tokenFamilyId=${family[0]?.familyId}`,
        ],
      ]);
    });

    it('leaves another sign in of the same user alone when one family is revoked', async () => {
      const owner = await registerOwner(ctx.app);
      const other = await login(ctx.app, owner.email);

      await logout(owner.refreshCookie).expect(204);

      await refresh(owner.refreshCookie).expect(401);
      await refresh(other.refreshCookie).expect(200);
    });

    it.each([
      ['no cookie', undefined],
      ['an empty cookie', '__Host-refresh_token='],
      ['a malformed token', '__Host-refresh_token=not-a-token'],
      ['an unknown token', `__Host-refresh_token=${'A'.repeat(43)}`],
      ['only other cookies', 'theme=dark; session=abc'],
    ])('answers 401 to a refresh with %s', async (_label, cookie) => {
      const res = await refresh(cookie).expect(401);
      expect(res.body).toEqual(UNAUTHENTICATED);
      expect(res.headers).not.toHaveProperty('set-cookie');
    });

    it('answers 401 to a refresh token that has expired', async () => {
      const owner = await registerOwner(ctx.app);
      await ctx.db
        .update(refreshTokens)
        .set({ expiresAt: new Date(Date.now() - 1_000) })
        .where(eq(refreshTokens.userId, owner.user.id));

      const res = await refresh(owner.refreshCookie).expect(401);
      expect(res.body).toEqual(UNAUTHENTICATED);
    });

    it.each([
      ['no cookie', undefined],
      ['a malformed token', '__Host-refresh_token=nope'],
      ['an unknown token', `__Host-refresh_token=${'B'.repeat(43)}`],
    ])('answers 204 to a logout with %s and still clears the cookie', async (_label, cookie) => {
      expectClearedCookie(await logout(cookie).expect(204));
    });

    it('treats the cookie sent twice as no cookie, so a planted twin cannot steer a refresh', async () => {
      const owner = await registerOwner(ctx.app);
      const planted = `__Host-refresh_token=${'C'.repeat(43)}`;

      for (const cookie of [
        `${planted}; ${owner.refreshCookie}`,
        `${owner.refreshCookie}; ${planted}`,
        `${owner.refreshCookie}; ${owner.refreshCookie}`,
      ]) {
        const res = await refresh(cookie).expect(401);
        expect(res.body).toEqual(UNAUTHENTICATED);
        expect(res.headers).not.toHaveProperty('set-cookie');
        expectClearedCookie(await logout(cookie).expect(204));
      }

      await refresh(owner.refreshCookie).expect(200);
    });

    it('ignores a token sent under the old refresh_token name', async () => {
      const owner = await registerOwner(ctx.app);
      const res = await refresh(`refresh_token=${tokenOf(owner.refreshCookie)}`).expect(401);
      expect(res.body).toEqual(UNAUTHENTICATED);
    });

    it('answers 401 once the sign in is older than the 30 day limit, however recent the token', async () => {
      const owner = await registerOwner(ctx.app);
      await ctx.db
        .update(refreshTokens)
        .set({ familyExpiresAt: new Date(Date.now() - 1_000) })
        .where(eq(refreshTokens.userId, owner.user.id));

      const res = await refresh(owner.refreshCookie).expect(401);
      expect(res.body).toEqual(UNAUTHENTICATED);
    });

    it('answers 401 to a refresh cookie issued before tokens carried a credentials version', async () => {
      const owner = await registerOwner(ctx.app);
      await ctx.db
        .update(refreshTokens)
        .set({ claims: { businessId: owner.business.id } })
        .where(eq(refreshTokens.userId, owner.user.id));

      const res = await refresh(owner.refreshCookie).expect(401);
      expect(res.body).toEqual(UNAUTHENTICATED);
      const [token] = await ctx.db
        .select({ usedAt: refreshTokens.usedAt })
        .from(refreshTokens)
        .where(eq(refreshTokens.id, hashOf(tokenOf(owner.refreshCookie))));
      expect(token).toEqual({ usedAt: null });
    });

    it('answers 204 to a second logout with the same cookie', async () => {
      const owner = await registerOwner(ctx.app);
      await logout(owner.refreshCookie).expect(204);
      await logout(owner.refreshCookie).expect(204);
    });
  });

  describe('wrong credentials and deactivated users', () => {
    it('answers a wrong password and an unknown email with the identical 401', async () => {
      const owner = await registerOwner(ctx.app);
      const verify = vi.spyOn(hasher, 'verify');

      const wrongPassword = await http()
        .post('/api/auth/login')
        .send({ email: owner.email, password: 'not the right password' })
        .expect(401);
      expect(verify.mock.calls).toEqual([
        ['not the right password', expect.stringMatching(/^\$scrypt\$/)],
      ]);

      verify.mockClear();
      const unknownEmail = await http()
        .post('/api/auth/login')
        .send({ email: 'nobody@example.com', password: TEST_PASSWORD })
        .expect(401);
      expect(verify.mock.calls[0]).toEqual([TEST_PASSWORD, undefined]);
      expect(verify.mock.calls.filter(([, hash]) => hash === undefined)).toHaveLength(1);

      expect(wrongPassword.body).toEqual(errorBody('E_INVALID_CREDENTIALS'));
      expect(unknownEmail.body).toEqual(wrongPassword.body);
      expect(wrongPassword.headers).not.toHaveProperty('set-cookie');
    });

    it('rehashes a password stored with other parameters only once its owner signs in', async () => {
      const owner = await registerOwner(ctx.app);
      const older = await new PasswordHasher({ logN: 11 }).hash(TEST_PASSWORD);
      await ctx.db.update(users).set({ passwordHash: older }).where(eq(users.id, owner.user.id));
      const storedHash = async () => {
        const [row] = await ctx.db
          .select({ passwordHash: users.passwordHash })
          .from(users)
          .where(eq(users.id, owner.user.id));
        return row?.passwordHash;
      };

      await http()
        .post('/api/auth/login')
        .send({ email: owner.email, password: 'not the right password' })
        .expect(401);
      expect(await storedHash()).toBe(older);

      await ctx.db.update(users).set({ isActive: false }).where(eq(users.id, owner.user.id));
      await http()
        .post('/api/auth/login')
        .send({ email: owner.email, password: TEST_PASSWORD })
        .expect(403);
      expect(await storedHash()).toBe(older);

      await ctx.db.update(users).set({ isActive: true }).where(eq(users.id, owner.user.id));
      await login(ctx.app, owner.email);
      const upgraded = await storedHash();
      expect(upgraded).toMatch(/^\$scrypt\$ln=10,r=8,p=1\$/);
      expect(hasher.needsRehash(upgraded ?? '')).toBe(false);
      await login(ctx.app, owner.email);
    });

    it('keeps a password changed while a login was rehashing the old one', async () => {
      const owner = await registerOwner(ctx.app);
      const older = await new PasswordHasher({ logN: 11 }).hash(TEST_PASSWORD);
      const changed = await new PasswordHasher({ logN: 10 }).hash('a brand new passphrase');
      await ctx.db.update(users).set({ passwordHash: older }).where(eq(users.id, owner.user.id));
      const realHash = hasher.hash.bind(hasher);
      vi.spyOn(hasher, 'hash').mockImplementationOnce(async (password) => {
        await ctx.db
          .update(users)
          .set({ passwordHash: changed })
          .where(eq(users.id, owner.user.id));
        return realHash(password);
      });

      await login(ctx.app, owner.email);

      const [row] = await ctx.db
        .select({ passwordHash: users.passwordHash })
        .from(users)
        .where(eq(users.id, owner.user.id));
      expect(row?.passwordHash).toBe(changed);
    });

    it('signs in but refuses the session when a reset lands while the password is verified', async () => {
      const owner = await registerOwner(ctx.app);
      const realVerify = hasher.verify.bind(hasher);
      vi.spyOn(hasher, 'verify').mockImplementationOnce(async (password, hash) => {
        await ctx.db
          .update(users)
          .set({ credentialsVersion: sql`${users.credentialsVersion} + 1` })
          .where(eq(users.id, owner.user.id));
        return realVerify(password, hash);
      });

      const session = await login(ctx.app, owner.email);

      expect((await me(session.accessToken).expect(401)).body).toEqual(UNAUTHENTICATED);
      expect((await refresh(session.refreshCookie).expect(401)).body).toEqual(UNAUTHENTICATED);
      await me((await login(ctx.app, owner.email)).accessToken).expect(200);
    });

    it('refuses a deactivated user, and their access token and refresh cookie stop working', async () => {
      const owner = await registerOwner(ctx.app);
      await me(owner.accessToken).expect(200);
      await ctx.db.update(users).set({ isActive: false }).where(eq(users.id, owner.user.id));

      const meRes = await me(owner.accessToken).expect(401);
      expect(meRes.body).toEqual(UNAUTHENTICATED);
      const refreshRes = await refresh(owner.refreshCookie).expect(401);
      expect(refreshRes.body).toEqual(UNAUTHENTICATED);
      const [token] = await ctx.db
        .select({ usedAt: refreshTokens.usedAt, revoked: refreshTokens.revoked })
        .from(refreshTokens)
        .where(eq(refreshTokens.id, hashOf(tokenOf(owner.refreshCookie))));
      expect(token).toEqual({ usedAt: null, revoked: false });

      const rightPassword = await http()
        .post('/api/auth/login')
        .send({ email: owner.email, password: TEST_PASSWORD })
        .expect(403);
      expect(rightPassword.body).toEqual(errorBody('E_ACCOUNT_DEACTIVATED'));
      expect(rightPassword.body.message).toBe(
        'This account is deactivated. Contact your business owner.',
      );
      expect(rightPassword.headers).not.toHaveProperty('set-cookie');

      const wrongPassword = await http()
        .post('/api/auth/login')
        .send({ email: owner.email, password: 'not the right password' })
        .expect(401);
      expect(wrongPassword.body).toEqual(errorBody('E_INVALID_CREDENTIALS'));
    });

    it('answers 422 for a login body that is not valid', async () => {
      const res = await http()
        .post('/api/auth/login')
        .send({ email: 'nope', password: '', remember: true })
        .expect(422);
      expect(res.body).toEqual(
        errorBody('E_VALIDATION', [
          { field: 'email', message: 'Must be an email address' },
          { field: 'password', message: 'Must not be blank' },
          { field: 'remember', message: 'Unknown field' },
        ]),
      );
    });
  });

  describe('GET /api/auth/me', () => {
    it('answers 401 to every token it did not issue or that no longer holds', async () => {
      const owner = await registerOwner(ctx.app);
      await ctx.db.update(users).set({ credentialsVersion: 2 }).where(eq(users.id, owner.user.id));
      const claims = { sub: owner.user.id, businessId: owner.business.id, credentialsVersion: 2 };
      const withVersion = (credentialsVersion: unknown) =>
        bearer(signAccessToken({ ...claims, credentialsVersion }));
      const [header, payload, signature] = owner.accessToken.split('.');
      const forged = Buffer.from(
        JSON.stringify({
          ...JSON.parse(Buffer.from(payload ?? '', 'base64url').toString()),
          sub: UNKNOWN_ID,
        }),
      ).toString('base64url');

      const cases: Array<[string, string | undefined]> = [
        ['no token', undefined],
        ['a scheme other than Bearer', `Basic ${owner.accessToken}`],
        ['a token that is not a JWT', bearer('not.a.jwt')],
        ['a tampered payload', bearer(`${header}.${forged}.${signature}`)],
        [
          'an expired token',
          bearer(signAccessToken({ ...claims, iat: 1_700_000_000, exp: 1_700_000_900 })),
        ],
        ['a token signed with another secret', bearer(signAccessToken(claims, 'x'.repeat(48)))],
        ['a token for another audience', bearer(signAccessToken({ ...claims, aud: 'other-app' }))],
        ['a token for an unknown user', bearer(signAccessToken({ ...claims, sub: UNKNOWN_ID }))],
        [
          'a token naming a business that does not exist',
          bearer(signAccessToken({ ...claims, businessId: UNKNOWN_ID })),
        ],
        [
          'a token without a business',
          bearer(signAccessToken({ sub: owner.user.id, credentialsVersion: 2 })),
        ],
        ['a token whose subject is not a UUID', bearer(signAccessToken({ ...claims, sub: 'x' }))],
        [
          'a token without a credentials version',
          bearer(signAccessToken({ sub: owner.user.id, businessId: owner.business.id })),
        ],
        ['a credentials version that is text', withVersion('2')],
        ['a credentials version that is null', withVersion(null)],
        ['a negative credentials version', withVersion(-1)],
        ['a credentials version that is not whole', withVersion(2.5)],
        ['a credentials version past the integer column', withVersion(2_147_483_648)],
        ['an older credentials version', withVersion(1)],
        ['a newer credentials version', withVersion(3)],
        ['the token issued at sign up, before the version moved on', bearer(owner.accessToken)],
      ];
      for (const [label, authorization] of cases) {
        const req = http().get('/api/auth/me');
        const res = await (authorization ? req.set('Authorization', authorization) : req);
        expect({ label, status: res.status, body: res.body }).toEqual({
          label,
          status: 401,
          body: UNAUTHENTICATED,
        });
      }

      await me(signAccessToken(claims)).expect(200);
    });

    it('shows each user only their own business', async () => {
      const first = await registerOwner(ctx.app, { businessName: 'First Shop', currency: 'USD' });
      const second = await registerOwner(ctx.app, {
        businessName: 'Second Shop',
        currency: 'EUR',
        timezone: 'Europe/Berlin',
      });

      const firstMe = await me(first.accessToken).expect(200);
      const secondMe = await me(second.accessToken).expect(200);

      expect(firstMe.body).toEqual({ user: first.user, business: first.business });
      expect(secondMe.body).toEqual({ user: second.user, business: second.business });
      expect(firstMe.body.business).toMatchObject({ name: 'First Shop', currency: 'USD' });
      expect(secondMe.body.business).toMatchObject({ name: 'Second Shop', currency: 'EUR' });
      expect(first.business.id).not.toBe(second.business.id);

      for (const [user, business] of [
        [first, second],
        [second, first],
      ] as const) {
        const crossed = signAccessToken({
          sub: user.user.id,
          businessId: business.business.id,
          credentialsVersion: 0,
        });
        const res = await me(crossed).expect(401);
        expect(res.body).toEqual(UNAUTHENTICATED);
      }
    });

    it('reads the role from the database, not from the token', async () => {
      const owner = await registerOwner(ctx.app);
      await ctx.db.update(users).set({ role: 'staff' }).where(eq(users.id, owner.user.id));

      const res = await me(owner.accessToken).expect(200);
      expect(res.body.user.role).toBe('staff');
    });
  });

  describe('the documented 401', () => {
    it('describes the cookie on refresh and the bearer token on me, and documents none on logout', async () => {
      const res = await http().get('/api/docs-json').expect(200);
      const { paths } = res.body as { paths: DocumentedPaths };
      const unauthorized = (path: string, method: string) =>
        paths[path]?.[method]?.responses['401'];

      expect(unauthorized('/api/auth/refresh', 'post')?.description).toBe(
        'The __Host-refresh_token cookie is missing, sent twice, invalid, expired, revoked or already used, or its user was deactivated or had their password changed or reset after it was issued.',
      );
      expect(unauthorized('/api/auth/me', 'get')?.description).toBe(
        ERROR_DESCRIPTIONS.E_UNAUTHENTICATED,
      );
      expect(unauthorized('/api/auth/logout', 'post')).toBeUndefined();
    });
  });

  describe('rate limits', () => {
    it('answers the 6th login in a minute with 429 and Retry-After', async () => {
      for (let attempt = 1; attempt <= 5; attempt++) {
        await http()
          .post('/api/auth/login')
          .send({ email: 'nobody@example.com', password: TEST_PASSWORD })
          .expect(401);
      }

      const res = await http()
        .post('/api/auth/login')
        .send({ email: 'nobody@example.com', password: TEST_PASSWORD })
        .expect(429);
      expect(res.body).toEqual(errorBody('E_RATE_LIMITED'));
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      expect(Number(res.headers['retry-after'])).toBeLessThanOrEqual(60);
    });

    it('answers the 6th register in an hour with 429 and Retry-After, counting refused bodies', async () => {
      await registerOwner(ctx.app);
      for (let attempt = 2; attempt <= 5; attempt++) {
        await http().post('/api/auth/register').send({}).expect(422);
      }

      const res = await http().post('/api/auth/register').send(registerInput()).expect(429);
      expect(res.body).toEqual(errorBody('E_RATE_LIMITED'));
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(60);
      expect(Number(res.headers['retry-after'])).toBeLessThanOrEqual(3_600);
    });

    it('ignores a forged X-Forwarded-For while TRUST_PROXY_HOPS is 0', async () => {
      const config = ctx.app.get<ConfigService<Env, true>>(ConfigService);
      expect(config.get('TRUST_PROXY_HOPS', { infer: true })).toBe(0);

      for (let attempt = 1; attempt <= 5; attempt++) {
        await http()
          .post('/api/auth/login')
          .set('X-Forwarded-For', `203.0.113.${attempt}`)
          .send({ email: 'nobody@example.com', password: TEST_PASSWORD })
          .expect(401);
      }
      const res = await http()
        .post('/api/auth/login')
        .set('X-Forwarded-For', '198.51.100.77')
        .send({ email: 'nobody@example.com', password: TEST_PASSWORD })
        .expect(429);
      expect(res.body).toEqual(errorBody('E_RATE_LIMITED'));
    });

    it('counts login and register apart, and leaves refresh, logout and me unthrottled', async () => {
      for (let attempt = 1; attempt <= 5; attempt++) {
        await http().post('/api/auth/login').send({}).expect(422);
      }
      const owner = await registerOwner(ctx.app);

      for (let attempt = 1; attempt <= 8; attempt++) {
        await refresh().expect(401);
        await logout().expect(204);
        await me(owner.accessToken).expect(200);
      }
    });
  });

  describe('cross origin requests', () => {
    const TRUSTED_ORIGIN = 'http://localhost:3000';

    it('trusts exactly the origin vitest.config.e2e.ts pins', () => {
      const config = ctx.app.get<ConfigService<Env, true>>(ConfigService);
      expect(config.get('CORS_ORIGIN', { infer: true })).toEqual([TRUSTED_ORIGIN]);
    });

    it.each(['refresh', 'logout'])(
      'answers 403 to a cross origin %s and leaves the token alone',
      async (route) => {
        const owner = await registerOwner(ctx.app);

        const res = await http()
          .post(`/api/auth/${route}`)
          .set('Cookie', owner.refreshCookie)
          .set('Sec-Fetch-Site', 'cross-site')
          .set('Origin', 'https://evil.example')
          .expect(403);
        expect(res.body).toEqual(FORBIDDEN);
        expect(res.headers).not.toHaveProperty('set-cookie');

        await refresh(owner.refreshCookie).expect(200);
      },
    );

    it.each(['register', 'login'])('answers 403 to a cross origin %s', async (route) => {
      const res = await http()
        .post(`/api/auth/${route}`)
        .set('Sec-Fetch-Site', 'cross-site')
        .send(registerInput())
        .expect(403);
      expect(res.body).toEqual(FORBIDDEN);
    });

    it('answers 403 to an Origin that is neither this host nor trusted, without Sec-Fetch-Site', async () => {
      const owner = await registerOwner(ctx.app);
      const res = await logout(owner.refreshCookie)
        .set('Origin', 'https://evil.example')
        .expect(403);
      expect(res.body).toEqual(FORBIDDEN);
    });

    it('answers 403 to a sibling origin on the same site, and the cookie still refreshes after', async () => {
      const owner = await registerOwner(ctx.app);
      const res = await refresh(owner.refreshCookie)
        .set('Sec-Fetch-Site', 'same-site')
        .set('Origin', 'https://evil.localhost:3000')
        .expect(403);
      expect(res.body).toEqual(FORBIDDEN);

      await refresh(owner.refreshCookie).expect(200);
    });

    it('answers 403 to Origin: null, as a sandboxed page or a redirect sends', async () => {
      const owner = await registerOwner(ctx.app);
      const res = await refresh(owner.refreshCookie).set('Origin', 'null').expect(403);
      expect(res.body).toEqual(FORBIDDEN);
    });

    it('lets the web app through from a trusted origin, same site or cross site', async () => {
      const owner = await registerOwner(ctx.app);

      const refreshed = await refresh(owner.refreshCookie)
        .set('Sec-Fetch-Site', 'same-site')
        .set('Origin', TRUSTED_ORIGIN)
        .expect(200);
      expect(refreshed.headers['access-control-allow-origin']).toBe(TRUSTED_ORIGIN);
      expect(refreshed.headers['access-control-allow-credentials']).toBe('true');
      await logout(refreshCookieOf(refreshed))
        .set('Sec-Fetch-Site', 'cross-site')
        .set('Origin', TRUSTED_ORIGIN)
        .expect(204);
    });

    it('answers a preflight from the trusted origin with credentials allowed', async () => {
      const res = await http()
        .options('/api/auth/refresh')
        .set('Origin', TRUSTED_ORIGIN)
        .set('Access-Control-Request-Method', 'POST')
        .expect(204);
      expect(res.headers['access-control-allow-origin']).toBe(TRUSTED_ORIGIN);
      expect(res.headers['access-control-allow-credentials']).toBe('true');
      expect(res.headers['access-control-allow-methods']).toContain('POST');
    });

    it('gives a foreign origin no Access-Control-Allow-Origin, on a preflight or a read', async () => {
      const preflight = await http()
        .options('/api/auth/refresh')
        .set('Origin', 'https://evil.example')
        .set('Access-Control-Request-Method', 'POST');
      expect(preflight.headers).not.toHaveProperty('access-control-allow-origin');

      const read = await http().get('/api/health/live').set('Origin', 'https://evil.example');
      expect(read.status).toBe(200);
      expect(read.headers).not.toHaveProperty('access-control-allow-origin');
    });

    it('lets same origin pages such as Swagger UI through', async () => {
      const owner = await registerOwner(ctx.app);
      const refreshed = await refresh(owner.refreshCookie)
        .set('Sec-Fetch-Site', 'same-origin')
        .expect(200);
      await logout(refreshCookieOf(refreshed)).set('Sec-Fetch-Site', 'same-origin').expect(204);
    });

    it('lets clients that send neither Origin nor Sec-Fetch-Site through, as curl and servers do', async () => {
      const owner = await registerOwner(ctx.app);
      const refreshed = await refresh(owner.refreshCookie).expect(200);
      await logout(refreshCookieOf(refreshed)).expect(204);
    });

    it('never blocks reads, even cross origin', async () => {
      const owner = await registerOwner(ctx.app);
      await me(owner.accessToken).set('Sec-Fetch-Site', 'cross-site').expect(200);
    });
  });
});
