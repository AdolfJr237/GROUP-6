import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import {
  ERROR_MESSAGES,
  ERROR_STATUS,
  type ErrorCode,
  type ErrorDetail,
} from '../src/common/errors/index.js';
import { refreshTokens, users } from '../src/database/schema/index.js';
import { bearer, FAST_PASSWORD_HASHER, login, registerOwner } from './support/auth.js';
import { useTestApp } from './support/test-app.js';
import { addUser } from './support/users.js';

const TEMPORARY_PASSWORD = 'temporary horse battery staple';

const idCaseEmail = (): string => `idcase-${randomUUID()}@example.com`;

function errorBody(code: ErrorCode, details: ErrorDetail[] = []) {
  return { statusCode: ERROR_STATUS[code], code, message: ERROR_MESSAGES[code], details };
}

// Postgres matches a uuid in any case, so every id below reaches the right row.
function upper(id: string): string {
  const shouted = id.toUpperCase();
  expect(shouted).not.toBe(id);
  return shouted;
}

describe('Ids in uppercase (e2e)', () => {
  const ctx = useTestApp({ overrides: [FAST_PASSWORD_HASHER] });
  const http = () => request(ctx.app.getHttpServer());

  const signUpOwner = () => registerOwner(ctx.app, { email: idCaseEmail() });
  const addStaff = (businessId: string) =>
    addUser(ctx.app, businessId, { role: 'staff', email: idCaseEmail() });

  async function stored(id: string) {
    const [row] = await ctx.db
      .select({
        passwordHash: users.passwordHash,
        passwordChangeRequired: users.passwordChangeRequired,
        credentialsVersion: users.credentialsVersion,
        isActive: users.isActive,
        role: users.role,
      })
      .from(users)
      .where(eq(users.id, id));
    if (!row) throw new Error(`No user ${id}`);
    return row;
  }

  it('refuses an Owner resetting their own password by their uppercase id, and changes nothing', async () => {
    const owner = await signUpOwner();
    const before = await stored(owner.user.id);

    const res = await http()
      .post(`/api/users/${upper(owner.user.id)}/reset-password`)
      .set('Authorization', bearer(owner.accessToken))
      .send({ password: TEMPORARY_PASSWORD })
      .expect(422);

    expect(res.body).toEqual(
      errorBody('E_VALIDATION', [
        { field: 'id', message: 'Must not be your own account. Use change password instead' },
      ]),
    );
    const after = await stored(owner.user.id);
    expect(after.passwordHash).toBe(before.passwordHash);
    expect(after.passwordChangeRequired).toBe(before.passwordChangeRequired);
    expect(after.credentialsVersion).toBe(before.credentialsVersion);
    await login(ctx.app, owner.email, owner.password);
  });

  it('answers 409 E_LAST_OWNER when the only Owner deactivates their uppercase id', async () => {
    const owner = await signUpOwner();

    const res = await http()
      .post(`/api/users/${upper(owner.user.id)}/deactivate`)
      .set('Authorization', bearer(owner.accessToken))
      .expect(409);

    expect(res.body).toEqual(errorBody('E_LAST_OWNER'));
    expect((await stored(owner.user.id)).isActive).toBe(true);
  });

  it('answers 409 E_LAST_OWNER when the only Owner demotes their uppercase id', async () => {
    const owner = await signUpOwner();

    const res = await http()
      .patch(`/api/users/${upper(owner.user.id)}`)
      .set('Authorization', bearer(owner.accessToken))
      .send({ role: 'staff' })
      .expect(409);

    expect(res.body).toEqual(errorBody('E_LAST_OWNER'));
    expect((await stored(owner.user.id)).role).toBe('owner');
  });

  it('signs a staff user out everywhere when the Owner resets them by their uppercase id', async () => {
    const owner = await signUpOwner();
    const staff = await addStaff(owner.business.id);
    const session = await login(ctx.app, staff.email, staff.password);

    await http()
      .post(`/api/users/${upper(staff.id)}/reset-password`)
      .set('Authorization', bearer(owner.accessToken))
      .send({ password: TEMPORARY_PASSWORD })
      .expect(204);

    const tokens = await ctx.db
      .select({ revoked: refreshTokens.revoked })
      .from(refreshTokens)
      .where(eq(refreshTokens.userId, staff.id));
    expect(tokens.length).toBeGreaterThan(0);
    expect(tokens.every(({ revoked }) => revoked)).toBe(true);
    const stale = await http()
      .get('/api/auth/me')
      .set('Authorization', bearer(session.accessToken))
      .expect(401);
    expect(stale.body).toEqual(errorBody('E_UNAUTHENTICATED'));
    const refused = await http()
      .post('/api/auth/refresh')
      .set('Cookie', session.refreshCookie)
      .expect(401);
    expect(refused.body).toEqual(errorBody('E_UNAUTHENTICATED'));
  });

  it('revokes every refresh token of a staff user deactivated by their uppercase id', async () => {
    const owner = await signUpOwner();
    const staff = await addStaff(owner.business.id);
    await login(ctx.app, staff.email, staff.password);

    const res = await http()
      .post(`/api/users/${upper(staff.id)}/deactivate`)
      .set('Authorization', bearer(owner.accessToken))
      .expect(200);

    expect(res.body).toMatchObject({ id: staff.id, isActive: false });
    const tokens = await ctx.db
      .select({ revoked: refreshTokens.revoked })
      .from(refreshTokens)
      .where(eq(refreshTokens.userId, staff.id));
    expect(tokens.length).toBeGreaterThan(0);
    expect(tokens.every(({ revoked }) => revoked)).toBe(true);
  });

  it('answers GET by an uppercase id with the id in lowercase', async () => {
    const owner = await signUpOwner();
    const staff = await addStaff(owner.business.id);

    const res = await http()
      .get(`/api/users/${upper(staff.id)}`)
      .set('Authorization', bearer(owner.accessToken))
      .expect(200);

    expect(res.body).toMatchObject({ id: staff.id, email: staff.email });
  });
});
