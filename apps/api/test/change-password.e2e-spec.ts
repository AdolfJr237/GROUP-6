import { randomUUID } from 'node:crypto';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { Logger } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import {
  ERROR_MESSAGES,
  ERROR_STATUS,
  type ErrorCode,
  type ErrorDetail,
} from '../src/common/errors/index.js';
import { refreshTokens, users } from '../src/database/schema/index.js';
import {
  bearer,
  FAST_PASSWORD_HASHER,
  login,
  refreshCookieOf,
  registerOwner,
  TEST_PASSWORD,
} from './support/auth.js';
import { useTestApp } from './support/test-app.js';
import { addUser } from './support/users.js';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const NEW_PASSWORD = 'a whole new passphrase';
const PATH = '/api/auth/change-password';
const email = () => `change-password-${randomUUID()}@example.com`;

function errorBody(code: ErrorCode, details: ErrorDetail[] = []) {
  return { statusCode: ERROR_STATUS[code], code, message: ERROR_MESSAGES[code], details };
}

describe('POST /api/auth/change-password (e2e)', () => {
  const ctx = useTestApp({ overrides: [FAST_PASSWORD_HASHER] });
  const http = () => request(ctx.app.getHttpServer());
  const hasher = FAST_PASSWORD_HASHER.useValue as PasswordHasher;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const changePassword = (accessToken: string, body: Record<string, unknown>) =>
    http().post(PATH).set('Authorization', bearer(accessToken)).send(body);
  const refresh = (cookie: string) => http().post('/api/auth/refresh').set('Cookie', cookie);
  const me = (accessToken: string) =>
    http().get('/api/auth/me').set('Authorization', bearer(accessToken));
  const storedUser = async (id: string) => {
    const [user] = await ctx.db
      .select({
        passwordHash: users.passwordHash,
        passwordChangeRequired: users.passwordChangeRequired,
        credentialsVersion: users.credentialsVersion,
      })
      .from(users)
      .where(eq(users.id, id));
    return user;
  };

  it('changes the password, signs out every session and starts a fresh one', async () => {
    const owner = await registerOwner(ctx.app, { email: email() });
    const otherSession = await login(ctx.app, owner.email);
    const before = await storedUser(owner.user.id);

    const res = await changePassword(owner.accessToken, {
      currentPassword: TEST_PASSWORD,
      newPassword: NEW_PASSWORD,
    }).expect(200);

    expect(res.body).toEqual({ accessToken: expect.any(String), expiresIn: 900 });
    const newCookie = refreshCookieOf(res);
    expect(newCookie).not.toBe(owner.refreshCookie);
    expect(JSON.stringify(res.body)).not.toContain(NEW_PASSWORD);

    const after = await storedUser(owner.user.id);
    expect(after?.passwordHash).not.toBe(before?.passwordHash);
    expect(after?.passwordHash).not.toContain(NEW_PASSWORD);
    await expect(hasher.verify(NEW_PASSWORD, after?.passwordHash)).resolves.toBe(true);
    expect(after?.passwordChangeRequired).toBe(false);
    expect(after?.credentialsVersion).toBe((before?.credentialsVersion ?? 0) + 1);

    expect((await me(owner.accessToken).expect(401)).body).toEqual(errorBody('E_UNAUTHENTICATED'));
    await me(otherSession.accessToken).expect(401);
    await me(res.body.accessToken as string).expect(200);

    expect((await refresh(owner.refreshCookie).expect(401)).body).toEqual(
      errorBody('E_UNAUTHENTICATED'),
    );
    await refresh(otherSession.refreshCookie).expect(401);
    await refresh(newCookie).expect(200);

    const oldPassword = await http()
      .post('/api/auth/login')
      .send({ email: owner.email, password: TEST_PASSWORD })
      .expect(401);
    expect(oldPassword.body).toEqual(errorBody('E_INVALID_CREDENTIALS'));
    await login(ctx.app, owner.email, NEW_PASSWORD);
  });

  it('clears passwordChangeRequired, which login and me return until then', async () => {
    const owner = await registerOwner(ctx.app, { email: email() });
    expect(owner.user.passwordChangeRequired).toBe(false);
    const staff = await addUser(ctx.app, owner.business.id, {
      role: 'staff',
      email: email(),
      passwordChangeRequired: true,
    });

    const session = await login(ctx.app, staff.email);
    expect(session.user.passwordChangeRequired).toBe(true);
    expect((await me(session.accessToken).expect(200)).body.user.passwordChangeRequired).toBe(true);

    const res = await changePassword(session.accessToken, {
      currentPassword: staff.password,
      newPassword: NEW_PASSWORD,
    }).expect(200);

    expect((await storedUser(staff.id))?.passwordChangeRequired).toBe(false);
    const meAfter = await me(res.body.accessToken as string).expect(200);
    expect(meAfter.body.user).toEqual({
      id: staff.id,
      email: staff.email,
      fullName: 'Test User',
      role: 'staff',
      passwordChangeRequired: false,
    });
    const again = await login(ctx.app, staff.email, NEW_PASSWORD);
    expect(again.user.passwordChangeRequired).toBe(false);
  });

  it('answers 422 on currentPassword when it is wrong, and changes nothing', async () => {
    const owner = await registerOwner(ctx.app, { email: email() });
    const manager = await addUser(ctx.app, owner.business.id, {
      role: 'manager',
      email: email(),
      passwordChangeRequired: true,
    });
    const session = await login(ctx.app, manager.email);
    const before = await storedUser(manager.id);

    const res = await changePassword(session.accessToken, {
      currentPassword: 'not the right password',
      newPassword: NEW_PASSWORD,
    }).expect(422);

    expect(res.body).toEqual(
      errorBody('E_VALIDATION', [{ field: 'currentPassword', message: 'Is incorrect' }]),
    );
    expect(res.headers).not.toHaveProperty('set-cookie');
    expect(await storedUser(manager.id)).toEqual(before);
    await refresh(session.refreshCookie).expect(200);
  });

  it.each([
    ['the same text', TEST_PASSWORD],
    // A fullwidth "a" is the same password once the hasher applies NFKC.
    ['text that NFKC makes the same', 'correct horse bａttery staple'],
  ])('answers 422 on newPassword when it is %s as the current one', async (_case, newPassword) => {
    const owner = await registerOwner(ctx.app, { email: email() });
    const before = await storedUser(owner.user.id);

    const res = await changePassword(owner.accessToken, {
      currentPassword: TEST_PASSWORD,
      newPassword,
    }).expect(422);

    expect(res.body).toEqual(
      errorBody('E_VALIDATION', [
        { field: 'newPassword', message: 'Must differ from the current password' },
      ]),
    );
    expect(await storedUser(owner.user.id)).toEqual(before);
  });

  it.each<[string, Record<string, unknown>, ErrorDetail[]]>([
    [
      'missing fields',
      {},
      [
        { field: 'currentPassword', message: 'Required' },
        { field: 'newPassword', message: 'Required' },
      ],
    ],
    [
      'a blank current password',
      { currentPassword: '', newPassword: NEW_PASSWORD },
      [{ field: 'currentPassword', message: 'Must not be blank' }],
    ],
    [
      'a current password over the cap',
      { currentPassword: 'x'.repeat(129), newPassword: NEW_PASSWORD },
      [{ field: 'currentPassword', message: 'Must be at most 128 characters' }],
    ],
    [
      'a short new password',
      { currentPassword: TEST_PASSWORD, newPassword: 'short' },
      [{ field: 'newPassword', message: 'Must be at least 12 characters' }],
    ],
    [
      'values that are not text',
      { currentPassword: 12, newPassword: true },
      [
        { field: 'currentPassword', message: 'Must be text' },
        { field: 'newPassword', message: 'Must be text' },
      ],
    ],
    [
      'an unknown field',
      { currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD, userId: randomUUID() },
      [{ field: 'userId', message: 'Unknown field' }],
    ],
  ])('answers 422 for %s', async (_case, body, details) => {
    const owner = await registerOwner(ctx.app, { email: email() });

    const res = await changePassword(owner.accessToken, body).expect(422);

    expect(res.body).toEqual(errorBody('E_VALIDATION', details));
  });

  it('answers 401 without a token, and to a user deactivated since the token was issued', async () => {
    const body = { currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD };
    expect((await http().post(PATH).send(body).expect(401)).body).toEqual(
      errorBody('E_UNAUTHENTICATED'),
    );

    const owner = await registerOwner(ctx.app, { email: email() });
    const staff = await addUser(ctx.app, owner.business.id, { role: 'staff', email: email() });
    const session = await login(ctx.app, staff.email);
    await ctx.db.update(users).set({ isActive: false }).where(eq(users.id, staff.id));

    const res = await changePassword(session.accessToken, body).expect(401);
    expect(res.body).toEqual(errorBody('E_UNAUTHENTICATED'));
  });

  it("keeps an Owner's reset that lands while the new password is hashed, and answers 422", async () => {
    const owner = await registerOwner(ctx.app, { email: email() });
    const staff = await addUser(ctx.app, owner.business.id, { role: 'staff', email: email() });
    const session = await login(ctx.app, staff.email);
    const before = await storedUser(staff.id);
    const resetHash = await hasher.hash('a reset by the owner');
    const revokeAll = vi.spyOn(ctx.app.get(TokenService), 'revokeAll');
    const realHash = hasher.hash.bind(hasher);
    vi.spyOn(hasher, 'hash').mockImplementationOnce(async (password) => {
      await ctx.db
        .update(users)
        .set({
          passwordHash: resetHash,
          passwordChangeRequired: true,
          credentialsVersion: sql`${users.credentialsVersion} + 1`,
        })
        .where(eq(users.id, staff.id));
      return realHash(password);
    });

    const res = await changePassword(session.accessToken, {
      currentPassword: staff.password,
      newPassword: NEW_PASSWORD,
    }).expect(422);

    expect(res.body).toEqual(
      errorBody('E_VALIDATION', [{ field: 'currentPassword', message: 'Is incorrect' }]),
    );
    expect(res.headers).not.toHaveProperty('set-cookie');
    expect(await storedUser(staff.id)).toEqual({
      passwordHash: resetHash,
      passwordChangeRequired: true,
      credentialsVersion: (before?.credentialsVersion ?? 0) + 1,
    });
    expect(revokeAll).not.toHaveBeenCalled();
  });

  it('refuses the tokens it returns when the version moves on before they are issued', async () => {
    const owner = await registerOwner(ctx.app, { email: email() });
    const tokens = ctx.app.get(TokenService);
    const realRevokeAll = tokens.revokeAll.bind(tokens);
    vi.spyOn(tokens, 'revokeAll').mockImplementationOnce(async (userId) => {
      await ctx.db
        .update(users)
        .set({ credentialsVersion: sql`${users.credentialsVersion} + 1` })
        .where(eq(users.id, userId));
      return realRevokeAll(userId);
    });

    const res = await changePassword(owner.accessToken, {
      currentPassword: TEST_PASSWORD,
      newPassword: NEW_PASSWORD,
    }).expect(200);

    expect((await me(res.body.accessToken as string).expect(401)).body).toEqual(
      errorBody('E_UNAUTHENTICATED'),
    );
    await refresh(refreshCookieOf(res)).expect(401);
  });

  it('keeps the new password when signing out the old sessions fails, and answers 500', async () => {
    const owner = await registerOwner(ctx.app, { email: email() });
    const before = await storedUser(owner.user.id);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(ctx.app.get(TokenService), 'revokeAll').mockRejectedValueOnce(new Error('store down'));

    const res = await changePassword(owner.accessToken, {
      currentPassword: TEST_PASSWORD,
      newPassword: NEW_PASSWORD,
    }).expect(500);

    expect(res.body).toEqual(errorBody('E_INTERNAL'));
    expect(res.headers).not.toHaveProperty('set-cookie');
    const after = await storedUser(owner.user.id);
    await expect(hasher.verify(NEW_PASSWORD, after?.passwordHash)).resolves.toBe(true);
    expect(after?.credentialsVersion).toBe((before?.credentialsVersion ?? 0) + 1);
    const tokens = await ctx.db
      .select({ revoked: refreshTokens.revoked })
      .from(refreshTokens)
      .where(eq(refreshTokens.userId, owner.user.id));
    expect(tokens).toEqual([{ revoked: false }]);

    expect((await me(owner.accessToken).expect(401)).body).toEqual(errorBody('E_UNAUTHENTICATED'));
    expect((await refresh(owner.refreshCookie).expect(401)).body).toEqual(
      errorBody('E_UNAUTHENTICATED'),
    );
  });

  it('allows 5 attempts a minute per IP, then answers 429 with Retry-After', async () => {
    const owner = await registerOwner(ctx.app, { email: email() });
    const wrong = { currentPassword: 'not the right password', newPassword: NEW_PASSWORD };
    for (let attempt = 0; attempt < 5; attempt++) {
      await changePassword(owner.accessToken, wrong).expect(422);
    }

    const res = await changePassword(owner.accessToken, wrong).expect(429);

    expect(res.body).toEqual(errorBody('E_RATE_LIMITED'));
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('is documented with an example per status and the bearer scheme', async () => {
    const res = await http().get('/api/docs-json').expect(200);
    const operation = (res.body as { paths: Record<string, Record<string, Record<string, Json>>> })
      .paths[PATH]?.post as Record<string, Json>;
    const responses = operation.responses as Record<string, Record<string, Json>>;
    const exampleOf = (status: string) => {
      const content = responses[status]?.content as Record<string, { example: Json }> | undefined;
      return content?.['application/json']?.example;
    };

    expect(operation.summary).toEqual(expect.any(String));
    expect(operation.description).toEqual(expect.any(String));
    expect(operation.security).toEqual([{ bearer: [] }]);
    expect(Object.keys(responses).sort()).toEqual(['200', '401', '422', '429', '500']);
    expect(exampleOf('200')).toEqual({ accessToken: expect.any(String), expiresIn: 900 });
    expect(responses['200']).toMatchObject({ headers: { 'Set-Cookie': expect.any(Object) } });
    expect(exampleOf('401')).toMatchObject({ code: 'E_UNAUTHENTICATED' });
    expect(exampleOf('422')).toMatchObject({
      code: 'E_VALIDATION',
      details: [{ field: 'currentPassword', message: 'Is incorrect' }],
    });
    expect(exampleOf('429')).toMatchObject({ code: 'E_RATE_LIMITED' });
  });
});
