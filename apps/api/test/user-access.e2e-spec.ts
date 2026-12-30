import { randomUUID } from 'node:crypto';
import { TokenService } from '@nestjs/authentication';
import { Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import {
  ERROR_MESSAGES,
  ERROR_STATUS,
  type ErrorCode,
  type ErrorDetail,
} from '../src/common/errors/index.js';
import { refreshTokens, users } from '../src/database/schema/index.js';
import type { User } from '../src/users/index.js';
import {
  bearer,
  FAST_PASSWORD_HASHER,
  login,
  registerOwner,
  type SignedIn,
} from './support/auth.js';
import { useTestApp } from './support/test-app.js';
import { addUser } from './support/users.js';

const UNKNOWN_ID = '0190f1a2-7b3c-7d4e-8f50-123456789abc';
const TEMPORARY_PASSWORD = 'temporary horse battery staple';
const SHORT_PASSWORD = 'Must be at least 12 characters';
const OWN_ACCOUNT = 'Must not be your own account. Use change password instead';

function errorBody(code: ErrorCode, details: ErrorDetail[] = []) {
  return { statusCode: ERROR_STATUS[code], code, message: ERROR_MESSAGES[code], details };
}

const accessEmail = (): string => `access-${randomUUID()}@example.com`;

type Route = 'deactivate' | 'activate' | 'reset-password';
const ROUTES: Route[] = ['deactivate', 'activate', 'reset-password'];

describe('User access (e2e)', () => {
  const ctx = useTestApp({ overrides: [FAST_PASSWORD_HASHER] });
  const http = () => request(ctx.app.getHttpServer());

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function call(route: Route, id: string, accessToken?: string, body?: object) {
    const req = http().post(`/api/users/${id}/${route}`);
    if (accessToken !== undefined) req.set('Authorization', bearer(accessToken));
    return req.send(body ?? (route === 'reset-password' ? { password: TEMPORARY_PASSWORD } : {}));
  }

  const me = (accessToken: string) =>
    http().get('/api/auth/me').set('Authorization', bearer(accessToken));
  const refresh = (cookie: string) => http().post('/api/auth/refresh').set('Cookie', cookie);
  const tryLogin = (email: string, password: string) =>
    http().post('/api/auth/login').send({ email, password });

  const signUp = () => registerOwner(ctx.app, { email: accessEmail() });
  const add = (owner: SignedIn, options: Omit<Parameters<typeof addUser>[2], 'email'>) =>
    addUser(ctx.app, owner.business.id, { email: accessEmail(), ...options });

  async function stored(id: string) {
    const [row] = await ctx.db.select().from(users).where(eq(users.id, id));
    if (!row) throw new Error(`No user ${id}`);
    return row;
  }

  async function storedUser(id: string): Promise<User> {
    const row = await stored(id);
    return {
      id: row.id,
      email: row.email,
      fullName: row.fullName,
      role: row.role,
      isActive: row.isActive,
      passwordChangeRequired: row.passwordChangeRequired,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async function expectSignedOut(userId: string, session: SignedIn): Promise<void> {
    const tokens = await ctx.db
      .select({ revoked: refreshTokens.revoked })
      .from(refreshTokens)
      .where(eq(refreshTokens.userId, userId));
    expect(tokens.length).toBeGreaterThan(0);
    expect(tokens.every(({ revoked }) => revoked)).toBe(true);
    const res = await refresh(session.refreshCookie).expect(401);
    expect(res.body).toEqual(errorBody('E_UNAUTHENTICATED'));
  }

  describe('POST /api/users/:id/deactivate', () => {
    it('deactivates the user, whose access token, refresh cookie and login stop working at once', async () => {
      const owner = await signUp();
      const staff = await add(owner, { role: 'staff' });
      const session = await login(ctx.app, staff.email, staff.password);
      await me(session.accessToken).expect(200);

      const res = await call('deactivate', staff.id, owner.accessToken).expect(200);

      expect(res.body).toEqual(await storedUser(staff.id));
      expect(res.body).toMatchObject({ id: staff.id, role: 'staff', isActive: false });
      const stale = await me(session.accessToken).expect(401);
      expect(stale.body).toEqual(errorBody('E_UNAUTHENTICATED'));
      await expectSignedOut(staff.id, session);
      const denied = await tryLogin(staff.email, staff.password).expect(403);
      expect(denied.body).toEqual(errorBody('E_ACCOUNT_DEACTIVATED'));
    });

    it('answers 200 with the unchanged user when it is repeated', async () => {
      const owner = await signUp();
      const staff = await add(owner, { role: 'staff' });
      const before = await stored(staff.id);

      const first = await call('deactivate', staff.id, owner.accessToken).expect(200);
      const second = await call('deactivate', staff.id, owner.accessToken).expect(200);

      expect(second.body).toEqual(first.body);
      expect(second.body).toEqual(await storedUser(staff.id));
      expect((await stored(staff.id)).credentialsVersion).toBe(before.credentialsVersion + 1);
    });

    it('refuses to deactivate the last active Owner, who stays signed in', async () => {
      const owner = await signUp();

      const res = await call('deactivate', owner.user.id, owner.accessToken).expect(409);

      expect(res.body).toEqual(errorBody('E_LAST_OWNER'));
      expect(res.body.message).toBe('The business must keep at least one active Owner.');
      expect((await stored(owner.user.id)).isActive).toBe(true);
      await me(owner.accessToken).expect(200);
      await refresh(owner.refreshCookie).expect(200);
    });

    it('counts only active Owners', async () => {
      const owner = await signUp();
      await add(owner, { role: 'owner', isActive: false });

      const res = await call('deactivate', owner.user.id, owner.accessToken).expect(409);

      expect(res.body).toEqual(errorBody('E_LAST_OWNER'));
    });

    it('deactivates an Owner who is not the last, and then keeps the last one', async () => {
      const owner = await signUp();
      const other = await add(owner, { role: 'owner' });

      const res = await call('deactivate', other.id, owner.accessToken).expect(200);
      expect(res.body).toMatchObject({ id: other.id, role: 'owner', isActive: false });

      const last = await call('deactivate', owner.user.id, owner.accessToken).expect(409);
      expect(last.body).toEqual(errorBody('E_LAST_OWNER'));
    });

    it('lets an Owner deactivate themselves while another active Owner remains', async () => {
      const owner = await signUp();
      const other = await add(owner, { role: 'owner' });

      const res = await call('deactivate', owner.user.id, owner.accessToken).expect(200);

      expect(res.body).toMatchObject({ id: owner.user.id, isActive: false });
      await me(owner.accessToken).expect(401);
      expect((await stored(other.id)).isActive).toBe(true);
    });
  });

  describe('POST /api/users/:id/activate', () => {
    it('activates a deactivated user, who can log in again', async () => {
      const owner = await signUp();
      const staff = await add(owner, { role: 'staff', isActive: false });
      await tryLogin(staff.email, staff.password).expect(403);

      const res = await call('activate', staff.id, owner.accessToken).expect(200);

      expect(res.body).toEqual(await storedUser(staff.id));
      expect(res.body).toMatchObject({ id: staff.id, isActive: true });
      const session = await login(ctx.app, staff.email, staff.password);
      await me(session.accessToken).expect(200);
    });

    it('keeps tokens from before the deactivation invalid, while a fresh login works', async () => {
      const owner = await signUp();
      const staff = await add(owner, { role: 'staff' });
      const session = await login(ctx.app, staff.email, staff.password);
      await call('deactivate', staff.id, owner.accessToken).expect(200);

      await call('activate', staff.id, owner.accessToken).expect(200);

      const stale = await me(session.accessToken).expect(401);
      expect(stale.body).toEqual(errorBody('E_UNAUTHENTICATED'));
      const refused = await refresh(session.refreshCookie).expect(401);
      expect(refused.body).toEqual(errorBody('E_UNAUTHENTICATED'));
      const fresh = await login(ctx.app, staff.email, staff.password);
      await me(fresh.accessToken).expect(200);
    });

    it('answers 200 with the unchanged user when the user is already active', async () => {
      const owner = await signUp();
      const staff = await add(owner, { role: 'staff' });
      const before = await storedUser(staff.id);

      const first = await call('activate', staff.id, owner.accessToken).expect(200);
      const second = await call('activate', staff.id, owner.accessToken).expect(200);

      expect(first.body).toEqual(before);
      expect(second.body).toEqual(before);
    });
  });

  describe('POST /api/users/:id/reset-password', () => {
    it('sets the temporary password, asks for a change and signs the user out at once', async () => {
      const owner = await signUp();
      const staff = await add(owner, { role: 'staff', passwordChangeRequired: false });
      const session = await login(ctx.app, staff.email, staff.password);
      await me(session.accessToken).expect(200);

      const res = await call('reset-password', staff.id, owner.accessToken).expect(204);

      expect(res.text).toBe('');
      const row = await stored(staff.id);
      expect(row.passwordChangeRequired).toBe(true);
      expect(row.passwordHash).toMatch(/^\$scrypt\$/);
      expect(row.passwordHash).not.toContain(TEMPORARY_PASSWORD);
      const stale = await me(session.accessToken).expect(401);
      expect(stale.body).toEqual(errorBody('E_UNAUTHENTICATED'));
      await expectSignedOut(staff.id, session);
      const old = await tryLogin(staff.email, staff.password).expect(401);
      expect(old.body).toEqual(errorBody('E_INVALID_CREDENTIALS'));
      const fresh = await login(ctx.app, staff.email, TEMPORARY_PASSWORD);
      expect(fresh.user).toMatchObject({ id: staff.id, passwordChangeRequired: true });
    });

    it('keeps a deactivated user deactivated', async () => {
      const owner = await signUp();
      const staff = await add(owner, { role: 'staff', isActive: false });

      await call('reset-password', staff.id, owner.accessToken).expect(204);

      expect(await stored(staff.id)).toMatchObject({
        isActive: false,
        passwordChangeRequired: true,
      });
      await tryLogin(staff.email, TEMPORARY_PASSWORD).expect(403);
    });

    it("refuses the Owner's own account, and changes and revokes nothing", async () => {
      const owner = await signUp();
      await add(owner, { role: 'owner' });
      const before = await stored(owner.user.id);

      const res = await call('reset-password', owner.user.id, owner.accessToken).expect(422);

      expect(res.body).toEqual(errorBody('E_VALIDATION', [{ field: 'id', message: OWN_ACCOUNT }]));
      expect(await stored(owner.user.id)).toEqual(before);
      await me(owner.accessToken).expect(200);
      await refresh(owner.refreshCookie).expect(200);
      await login(ctx.app, owner.email, owner.password);
      await tryLogin(owner.email, TEMPORARY_PASSWORD).expect(401);
    });

    it.each([
      ['a blank password', { password: '' }, 'password', SHORT_PASSWORD],
      ['a short password', { password: 'too short' }, 'password', SHORT_PASSWORD],
      ['no password', {}, 'password', 'Required'],
      ['an unknown key', { password: TEMPORARY_PASSWORD, role: 'owner' }, 'role', 'Unknown field'],
    ])('answers 422 for %s and changes nothing', async (_label, body, field, message) => {
      const owner = await signUp();
      const staff = await add(owner, { role: 'staff', passwordChangeRequired: false });
      const before = await stored(staff.id);

      const res = await call('reset-password', staff.id, owner.accessToken, body).expect(422);

      expect(res.body).toEqual(errorBody('E_VALIDATION', [{ field, message }]));
      expect(await stored(staff.id)).toEqual(before);
    });
  });

  it.each([
    ['deactivate', { isActive: false }],
    ['reset-password', { passwordChangeRequired: true, isActive: true }],
  ] as const)(
    '%s answers 500 when revoking the tokens fails, keeps the change, and still ends the sessions',
    async (route, saved) => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const revokeAll = vi
        .spyOn(ctx.app.get(TokenService), 'revokeAll')
        .mockRejectedValueOnce(new Error('store down'));
      const owner = await signUp();
      const staff = await add(owner, { role: 'staff', passwordChangeRequired: false });
      const session = await login(ctx.app, staff.email, staff.password);
      const before = await stored(staff.id);

      const res = await call(route, staff.id, owner.accessToken).expect(500);

      expect(res.body).toEqual(errorBody('E_INTERNAL'));
      expect(revokeAll).toHaveBeenCalledWith(staff.id);
      expect(await stored(staff.id)).toMatchObject({
        ...saved,
        credentialsVersion: before.credentialsVersion + 1,
      });
      const tokens = await ctx.db
        .select({ revoked: refreshTokens.revoked })
        .from(refreshTokens)
        .where(eq(refreshTokens.userId, staff.id));
      expect(tokens).toEqual([{ revoked: false }]);
      // Activate revokes nothing and leaves the version alone, so the user is active with a live
      // refresh token, and only the credentials version is left to refuse the old session.
      await call('activate', staff.id, owner.accessToken).expect(200);
      expect(await stored(staff.id)).toMatchObject({
        isActive: true,
        credentialsVersion: before.credentialsVersion + 1,
      });
      const stale = await me(session.accessToken).expect(401);
      expect(stale.body).toEqual(errorBody('E_UNAUTHENTICATED'));
      const refused = await refresh(session.refreshCookie).expect(401);
      expect(refused.body).toEqual(errorBody('E_UNAUTHENTICATED'));
    },
  );

  it.each([
    ['deactivate', ['200', '401', '403', '404', '409', '422', '500']],
    ['activate', ['200', '401', '403', '404', '422', '500']],
    ['reset-password', ['204', '401', '403', '404', '422', '500']],
  ])(
    'documents POST /api/users/{id}/%s with an example for every status',
    async (route, statuses) => {
      const res = await http().get('/api/docs-json').expect(200);
      const operation = res.body.paths[`/api/users/{id}/${route}`].post;

      expect(operation.summary).toEqual(expect.any(String));
      expect(operation.description).toContain('Owner only.');
      expect(operation.security).toEqual([{ bearer: [] }]);
      expect(operation.parameters).toEqual([
        expect.objectContaining({ name: 'id', in: 'path', required: true }),
      ]);
      expect(Object.keys(operation.responses).sort()).toEqual(statuses);
      for (const status of statuses.filter((code) => code !== '204')) {
        const content = operation.responses[status].content['application/json'];
        expect(content.example ?? content.examples).toBeDefined();
      }
      expect(JSON.stringify(operation)).not.toContain('null');
    },
  );

  it('documents both 422 answers of the reset route, the own account one included', async () => {
    const res = await http().get('/api/docs-json').expect(200);
    const content =
      res.body.paths['/api/users/{id}/reset-password'].post.responses['422'].content[
        'application/json'
      ];
    const examples = Object.values(content.examples as Record<string, { value: object }>);

    expect(examples.map(({ value }) => value)).toEqual([
      errorBody('E_VALIDATION', [{ field: 'password', message: SHORT_PASSWORD }]),
      errorBody('E_VALIDATION', [{ field: 'id', message: OWN_ACCOUNT }]),
    ]);
    expect(res.body.paths['/api/users/{id}/reset-password'].post.description).toContain(
      'POST /api/auth/change-password',
    );
  });

  describe.each(ROUTES)('POST /api/users/:id/%s', (route) => {
    // Activate needs a deactivated target to have anything to change.
    const targetOptions = { role: 'staff' as const, isActive: route !== 'activate' };

    it('answers 401 without a token', async () => {
      const owner = await signUp();
      const target = await add(owner, targetOptions);

      const res = await call(route, target.id).expect(401);

      expect(res.body).toEqual(errorBody('E_UNAUTHENTICATED'));
    });

    it('answers 403 to a Manager and to Staff, and changes nothing', async () => {
      const owner = await signUp();
      const target = await add(owner, targetOptions);
      const before = await stored(target.id);

      for (const role of ['manager', 'staff'] as const) {
        const caller = await add(owner, { role });
        const session = await login(ctx.app, caller.email, caller.password);
        const res = await call(route, target.id, session.accessToken).expect(403);
        expect(res.body).toEqual(errorBody('E_FORBIDDEN'));
      }
      expect(await stored(target.id)).toEqual(before);
    });

    it("answers 404 for another business's users and an unknown id, and changes nothing", async () => {
      const owner = await signUp();
      const stranger = await signUp();
      const strangerStaff = await add(stranger, targetOptions);
      const before = [await stored(stranger.user.id), await stored(strangerStaff.id)];

      for (const id of [stranger.user.id, strangerStaff.id, UNKNOWN_ID]) {
        const res = await call(route, id, owner.accessToken).expect(404);
        expect(res.body).toEqual(errorBody('E_NOT_FOUND'));
      }
      expect([await stored(stranger.user.id), await stored(strangerStaff.id)]).toEqual(before);
    });

    it.each(['not-a-uuid', '00000000-0000-0000-0000-000000000000'])(
      'answers 422 for the id %s',
      async (id) => {
        const owner = await signUp();

        const res = await call(route, id, owner.accessToken).expect(422);

        expect(res.body).toEqual(
          errorBody('E_VALIDATION', [{ field: 'id', message: 'Must be a UUID' }]),
        );
      },
    );
  });
});
