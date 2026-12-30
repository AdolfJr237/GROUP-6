import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import {
  ERROR_MESSAGES,
  ERROR_STATUS,
  type ErrorCode,
  type ErrorDetail,
} from '../src/common/errors/index.js';
import type { Paginated } from '../src/common/pagination/index.js';
import { users } from '../src/database/schema/index.js';
import type { User } from '../src/users/index.js';
import { bearer, FAST_PASSWORD_HASHER, login, registerOwner } from './support/auth.js';
import { useTestApp } from './support/test-app.js';
import { addUser } from './support/users.js';

const UNKNOWN_ID = '0190f1a2-7b3c-7d4e-8f50-123456789abc';
const TEMPORARY_PASSWORD = 'temporary horse battery staple';
const ROLE_MESSAGE = 'Must be one of owner, manager, staff';
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

// Search terms below use letters past f, so they never match the random UUID in an email.
const emailFor = (label: string): string => `users-${label}-${randomUUID()}@example.com`;

function errorBody(code: ErrorCode, details: ErrorDetail[] = []) {
  return { statusCode: ERROR_STATUS[code], code, message: ERROR_MESSAGES[code], details };
}

const invalid = (field: string, message: string) => errorBody('E_VALIDATION', [{ field, message }]);

describe('Users (e2e)', () => {
  const ctx = useTestApp({ overrides: [FAST_PASSWORD_HASHER] });
  const http = () => request(ctx.app.getHttpServer());

  const signUpOwner = (fullName = 'Ada Owner') =>
    registerOwner(ctx.app, { email: emailFor('owner'), fullName });

  const add = (businessId: string, input: Parameters<typeof addUser>[2]) =>
    addUser(ctx.app, businessId, { email: emailFor(input.role), ...input });

  const signIn = async (user: { email: string; password: string }) =>
    (await login(ctx.app, user.email, user.password)).accessToken;

  const list = (token: string, query: Record<string, string> = {}) =>
    http().get('/api/users').query(query).set('Authorization', bearer(token));
  const getUser = (token: string, id: string) =>
    http().get(`/api/users/${id}`).set('Authorization', bearer(token));
  const createUser = (token: string, body: Record<string, unknown>) =>
    http().post('/api/users').set('Authorization', bearer(token)).send(body);
  const updateUser = (token: string, id: string, body: Record<string, unknown>) =>
    http().patch(`/api/users/${id}`).set('Authorization', bearer(token)).send(body);

  const idsOf = (res: { body: unknown }) => (res.body as Paginated<User>).data.map(({ id }) => id);
  const metaOf = (res: { body: unknown }) => (res.body as Paginated<User>).meta;

  describe('GET /api/users', () => {
    it("answers the business's users ordered by full name, then id, as stored", async () => {
      const owner = await signUpOwner('Ada Owner');
      const chidi = await add(owner.business.id, { role: 'staff', fullName: 'Chidi Eze' });
      const bola = await add(owner.business.id, {
        role: 'manager',
        fullName: 'Bola Ade',
        passwordChangeRequired: true,
      });
      const twins = [
        await add(owner.business.id, { role: 'staff', fullName: 'Dayo Bello' }),
        await add(owner.business.id, { role: 'staff', fullName: 'Dayo Bello' }),
      ].map(({ id }) => id);

      const res = await list(owner.accessToken).expect(200);

      expect(metaOf(res)).toEqual({ page: 1, limit: 20, total: 5 });
      expect(idsOf(res)).toEqual([owner.user.id, bola.id, chidi.id, ...twins.sort()]);
      const stored = await ctx.db
        .select({ createdAt: users.createdAt, updatedAt: users.updatedAt })
        .from(users)
        .where(eq(users.id, bola.id));
      expect((res.body as Paginated<User>).data[1]).toEqual({
        id: bola.id,
        email: bola.email,
        fullName: 'Bola Ade',
        role: 'manager',
        isActive: true,
        passwordChangeRequired: true,
        createdAt: stored[0]?.createdAt.toISOString(),
        updatedAt: stored[0]?.updatedAt.toISOString(),
      });
      expect((res.body as Paginated<User>).data[0]).toMatchObject({
        email: owner.email,
        role: 'owner',
        passwordChangeRequired: false,
        createdAt: expect.stringMatching(ISO_DATE_TIME),
      });
      expect(res.body).not.toHaveProperty('data.0.passwordHash');
    });

    it('sorts a full name typed in lowercase among the capitalised ones, then by id', async () => {
      const owner = await signUpOwner('Ada Owner');
      const chidi = await add(owner.business.id, { role: 'staff', fullName: 'Chidi Eze' });
      const bola = await add(owner.business.id, { role: 'staff', fullName: 'bola ade' });
      const twins = [
        await add(owner.business.id, { role: 'staff', fullName: 'dayo bello' }),
        await add(owner.business.id, { role: 'staff', fullName: 'Dayo Bello' }),
      ].map(({ id }) => id);

      const res = await list(owner.accessToken).expect(200);

      expect(idsOf(res)).toEqual([owner.user.id, bola.id, chidi.id, ...twins.sort()]);
      expect(metaOf(res).total).toBe(5);
    });

    it('pages through the list: the first page, the last page and a page past the end', async () => {
      const owner = await signUpOwner('Ada Owner');
      const added: string[] = [];
      for (const fullName of ['Bola 1', 'Bola 2', 'Bola 3', 'Bola 4']) {
        added.push((await add(owner.business.id, { role: 'staff', fullName })).id);
      }

      const first = await list(owner.accessToken, { page: '1', limit: '2' }).expect(200);
      expect(idsOf(first)).toEqual([owner.user.id, added[0]]);
      expect(metaOf(first)).toEqual({ page: 1, limit: 2, total: 5 });

      const last = await list(owner.accessToken, { page: '3', limit: '2' }).expect(200);
      expect(idsOf(last)).toEqual([added[3]]);
      expect(metaOf(last)).toEqual({ page: 3, limit: 2, total: 5 });

      const past = await list(owner.accessToken, { page: '4', limit: '2' }).expect(200);
      expect(idsOf(past)).toEqual([]);
      expect(metaOf(past)).toEqual({ page: 4, limit: 2, total: 5 });
    });

    it('filters by role', async () => {
      const owner = await signUpOwner();
      const staff = [
        await add(owner.business.id, { role: 'staff', fullName: 'Kemi Staff' }),
        await add(owner.business.id, { role: 'staff', fullName: 'Lola Staff' }),
      ];
      const manager = await add(owner.business.id, { role: 'manager', fullName: 'Musa Manager' });

      const res = await list(owner.accessToken, { role: 'staff' }).expect(200);
      expect(idsOf(res)).toEqual(staff.map(({ id }) => id));
      expect(metaOf(res).total).toBe(2);

      const managers = await list(owner.accessToken, { role: 'manager' }).expect(200);
      expect(idsOf(managers)).toEqual([manager.id]);
      expect(metaOf(managers).total).toBe(1);
    });

    it('filters by isActive', async () => {
      const owner = await signUpOwner('Ada Owner');
      const active = await add(owner.business.id, { role: 'staff', fullName: 'Kemi Active' });
      const inactive = await add(owner.business.id, {
        role: 'staff',
        fullName: 'Lola Gone',
        isActive: false,
      });

      const deactivated = await list(owner.accessToken, { isActive: 'false' }).expect(200);
      expect(idsOf(deactivated)).toEqual([inactive.id]);
      expect(metaOf(deactivated).total).toBe(1);
      expect((deactivated.body as Paginated<User>).data[0]?.isActive).toBe(false);

      const current = await list(owner.accessToken, { isActive: 'true' }).expect(200);
      expect(idsOf(current)).toEqual([owner.user.id, active.id]);
      expect(metaOf(current).total).toBe(2);
    });

    it('searches the full name and the email in any case', async () => {
      const owner = await signUpOwner('Ada Owner');
      const bola = await add(owner.business.id, { role: 'staff', fullName: 'Bola Ade' });
      const tunde = await add(owner.business.id, {
        role: 'staff',
        fullName: 'Tunde Okoro',
        email: emailFor('zulu'),
      });

      const byName = await list(owner.accessToken, { search: '  bOLA ' }).expect(200);
      expect(idsOf(byName)).toEqual([bola.id]);
      expect(metaOf(byName).total).toBe(1);

      const byEmail = await list(owner.accessToken, { search: 'ZULU' }).expect(200);
      expect(idsOf(byEmail)).toEqual([tunde.id]);
      expect(metaOf(byEmail).total).toBe(1);
    });

    it('treats %, _ and \\ in the search as plain characters', async () => {
      const owner = await signUpOwner();
      const { id: percent } = await add(owner.business.id, {
        role: 'staff',
        fullName: 'Sumo 50% Club',
      });
      await add(owner.business.id, { role: 'staff', fullName: 'Sumo 500 Club' });
      const { id: underscore } = await add(owner.business.id, {
        role: 'staff',
        fullName: 'Kim_Lee',
      });
      await add(owner.business.id, { role: 'staff', fullName: 'Kim Lee' });
      const { id: backslash } = await add(owner.business.id, {
        role: 'staff',
        fullName: 'Path\\Name',
      });

      expect(idsOf(await list(owner.accessToken, { search: '50%' }).expect(200))).toEqual([
        percent,
      ]);
      expect(idsOf(await list(owner.accessToken, { search: '_' }).expect(200))).toEqual([
        underscore,
      ]);
      expect(idsOf(await list(owner.accessToken, { search: '\\' }).expect(200))).toEqual([
        backslash,
      ]);
    });

    it('answers 200 with an empty page when nothing matches', async () => {
      const owner = await signUpOwner();

      const res = await list(owner.accessToken, { search: 'nobody' }).expect(200);

      expect(res.body).toEqual({ data: [], meta: { page: 1, limit: 20, total: 0 } });
    });
  });

  describe('POST /api/users', () => {
    it('creates a user who must change the temporary password, and reads it back', async () => {
      const owner = await signUpOwner();
      const email = emailFor('mgr');

      const res = await createUser(owner.accessToken, {
        email: `  ${email.toUpperCase()} `,
        fullName: ' Bola Ade ',
        role: 'manager',
        password: TEMPORARY_PASSWORD,
      }).expect(201);

      const created = res.body as User;
      expect(created).toEqual({
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        email,
        fullName: 'Bola Ade',
        role: 'manager',
        isActive: true,
        passwordChangeRequired: true,
        createdAt: expect.stringMatching(ISO_DATE_TIME),
        updatedAt: created.createdAt,
      });
      expect((await getUser(owner.accessToken, created.id).expect(200)).body).toEqual(created);
      const [stored] = await ctx.db
        .select({ businessId: users.businessId, passwordHash: users.passwordHash })
        .from(users)
        .where(eq(users.id, created.id));
      expect(stored?.businessId).toBe(owner.business.id);
      expect(stored?.passwordHash).not.toContain(TEMPORARY_PASSWORD);

      const session = await login(ctx.app, email, TEMPORARY_PASSWORD);
      expect(session.user).toMatchObject({ id: created.id, passwordChangeRequired: true });
    });

    it('lets the Owner create another owner, who can then manage users', async () => {
      const owner = await signUpOwner();
      const email = emailFor('owner');

      await createUser(owner.accessToken, {
        email,
        fullName: 'Second Owner',
        role: 'owner',
        password: TEMPORARY_PASSWORD,
      }).expect(201);

      const token = (await login(ctx.app, email, TEMPORARY_PASSWORD)).accessToken;
      expect(metaOf(await list(token).expect(200)).total).toBe(2);
    });

    // A unique violation aborts the test transaction, so the 409 is the last request.
    it('answers 409 E_EMAIL_TAKEN for an email already used, whatever its case', async () => {
      const owner = await signUpOwner();

      const res = await createUser(owner.accessToken, {
        email: owner.email.toUpperCase(),
        fullName: 'Copy Cat',
        role: 'staff',
        password: TEMPORARY_PASSWORD,
      }).expect(409);

      expect(res.body).toEqual(errorBody('E_EMAIL_TAKEN'));
    });

    it('answers 409 E_EMAIL_TAKEN for an email used in another business', async () => {
      const owner = await signUpOwner();
      const stranger = await signUpOwner('Other Owner');

      const res = await createUser(owner.accessToken, {
        email: stranger.email,
        fullName: 'Copy Cat',
        role: 'staff',
        password: TEMPORARY_PASSWORD,
      }).expect(409);

      expect(res.body).toEqual(errorBody('E_EMAIL_TAKEN'));
    });
  });

  describe('GET /api/users/:id', () => {
    it('answers the user', async () => {
      const owner = await signUpOwner();
      const staff = await add(owner.business.id, { role: 'staff', fullName: 'Kemi Staff' });

      const res = await getUser(owner.accessToken, staff.id).expect(200);

      expect(res.body).toEqual({
        id: staff.id,
        email: staff.email,
        fullName: 'Kemi Staff',
        role: 'staff',
        isActive: true,
        passwordChangeRequired: false,
        createdAt: expect.stringMatching(ISO_DATE_TIME),
        updatedAt: expect.stringMatching(ISO_DATE_TIME),
      });
    });

    it('answers 404 E_NOT_FOUND for an unknown id', async () => {
      const owner = await signUpOwner();

      const res = await getUser(owner.accessToken, UNKNOWN_ID).expect(404);

      expect(res.body).toEqual(errorBody('E_NOT_FOUND'));
    });
  });

  describe('PATCH /api/users/:id', () => {
    it('changes the full name and the role, and reads them back', async () => {
      const owner = await signUpOwner();
      const staff = await add(owner.business.id, { role: 'staff', fullName: 'Chidi Eze' });
      const before = (await getUser(owner.accessToken, staff.id).expect(200)).body as User;

      const res = await updateUser(owner.accessToken, staff.id, {
        fullName: ' Chidi Okafor ',
        role: 'manager',
      }).expect(200);

      const updated = res.body as User;
      expect(updated).toEqual({
        ...before,
        fullName: 'Chidi Okafor',
        role: 'manager',
        updatedAt: expect.stringMatching(ISO_DATE_TIME),
      });
      expect(updated.updatedAt).not.toBe(before.updatedAt);
      expect((await getUser(owner.accessToken, staff.id).expect(200)).body).toEqual(updated);
    });

    it('changes only what the body names', async () => {
      const owner = await signUpOwner();
      const staff = await add(owner.business.id, { role: 'staff', fullName: 'Chidi Eze' });

      const renamed = await updateUser(owner.accessToken, staff.id, { fullName: 'Chidi Okafor' });
      expect(renamed.body).toMatchObject({ fullName: 'Chidi Okafor', role: 'staff' });

      const promoted = await updateUser(owner.accessToken, staff.id, { role: 'manager' });
      expect(promoted.body).toMatchObject({ fullName: 'Chidi Okafor', role: 'manager' });
    });

    it("applies a promotion from the user's next request", async () => {
      const owner = await signUpOwner();
      const manager = await add(owner.business.id, { role: 'manager' });
      const token = await signIn(manager);
      await list(token).expect(403);

      await updateUser(owner.accessToken, manager.id, { role: 'owner' }).expect(200);

      await list(token).expect(200);
    });

    it("applies a demotion from the user's next request", async () => {
      const owner = await signUpOwner();
      const second = await add(owner.business.id, { role: 'owner' });
      const token = await signIn(second);
      await list(token).expect(200);

      await updateUser(owner.accessToken, second.id, { role: 'staff' }).expect(200);

      expect((await list(token).expect(403)).body).toEqual(errorBody('E_FORBIDDEN'));
    });

    it('lets an Owner change their own role while another active owner exists', async () => {
      const owner = await signUpOwner();
      await add(owner.business.id, { role: 'owner' });

      const res = await updateUser(owner.accessToken, owner.user.id, { role: 'manager' });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: owner.user.id, role: 'manager' });
      await list(owner.accessToken).expect(403);
    });

    it('answers 409 E_LAST_OWNER when the last active owner would change role, and changes nothing', async () => {
      const owner = await signUpOwner('Ada Owner');
      await add(owner.business.id, { role: 'owner', isActive: false });

      const res = await updateUser(owner.accessToken, owner.user.id, {
        fullName: 'Ada Renamed',
        role: 'staff',
      }).expect(409);

      expect(res.body).toEqual({
        statusCode: 409,
        code: 'E_LAST_OWNER',
        message: 'The business must keep at least one active Owner.',
        details: [],
      });
      const after = await getUser(owner.accessToken, owner.user.id).expect(200);
      expect(after.body).toMatchObject({ fullName: 'Ada Owner', role: 'owner' });
    });

    // The caller is the only owner, so this also runs the last Owner check on a missing user.
    it('answers 404 E_NOT_FOUND for an unknown id', async () => {
      const owner = await signUpOwner();

      const res = await updateUser(owner.accessToken, UNKNOWN_ID, { role: 'staff' }).expect(404);

      expect(res.body).toEqual(errorBody('E_NOT_FOUND'));
    });

    it('lets the last owner keep the owner role or change their own name', async () => {
      const owner = await signUpOwner();

      await updateUser(owner.accessToken, owner.user.id, { role: 'owner' }).expect(200);
      const res = await updateUser(owner.accessToken, owner.user.id, { fullName: 'Ada Obi' });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ fullName: 'Ada Obi', role: 'owner' });
    });
  });

  describe('another business', () => {
    it('answers 404 for its users on every route and leaves them out of lists and totals', async () => {
      const owner = await signUpOwner('Ada Owner');
      const mine = await add(owner.business.id, { role: 'staff', fullName: 'Bola Mine' });
      const stranger = await signUpOwner('Bola Owner');
      const theirs = await add(stranger.business.id, { role: 'staff', fullName: 'Bola Theirs' });

      expect((await getUser(owner.accessToken, theirs.id).expect(404)).body).toEqual(
        errorBody('E_NOT_FOUND'),
      );
      await getUser(owner.accessToken, stranger.user.id).expect(404);
      await updateUser(owner.accessToken, theirs.id, { fullName: 'Hijacked' }).expect(404);
      // Their only owner: the last owner check must not leak a 409 across businesses.
      await updateUser(owner.accessToken, stranger.user.id, { role: 'staff' }).expect(404);

      const all = await list(owner.accessToken).expect(200);
      expect(idsOf(all)).toEqual([owner.user.id, mine.id]);
      expect(metaOf(all).total).toBe(2);
      const searched = await list(owner.accessToken, { search: 'bola', role: 'staff' });
      expect(idsOf(searched)).toEqual([mine.id]);
      expect(metaOf(searched).total).toBe(1);

      const [theirsNow] = await ctx.db
        .select({ fullName: users.fullName, role: users.role })
        .from(users)
        .where(eq(users.id, theirs.id));
      expect(theirsNow).toEqual({ fullName: 'Bola Theirs', role: 'staff' });
      const [strangerNow] = await ctx.db
        .select({ role: users.role })
        .from(users)
        .where(eq(users.id, stranger.user.id));
      expect(strangerNow?.role).toBe('owner');
    });
  });

  describe('access', () => {
    const routes = (id: string) =>
      [
        { method: 'get', path: '/api/users', body: undefined },
        {
          method: 'post',
          path: '/api/users',
          body: {
            email: emailFor('nope'),
            fullName: 'Nope',
            role: 'staff',
            password: TEMPORARY_PASSWORD,
          },
        },
        { method: 'get', path: `/api/users/${id}`, body: undefined },
        { method: 'patch', path: `/api/users/${id}`, body: { role: 'staff' } },
      ] as const;

    function send(route: ReturnType<typeof routes>[number], token?: string) {
      const req = http()[route.method](route.path);
      if (token) req.set('Authorization', bearer(token));
      return route.body ? req.send(route.body) : req;
    }

    it('answers 401 E_UNAUTHENTICATED without a token on every route', async () => {
      for (const route of routes(UNKNOWN_ID)) {
        const res = await send(route).expect(401);
        expect(res.body).toEqual(errorBody('E_UNAUTHENTICATED'));
      }
    });

    it('answers 403 E_FORBIDDEN to managers and staff on every route, and changes nothing', async () => {
      const owner = await signUpOwner();
      const tokens = [
        await signIn(await add(owner.business.id, { role: 'manager' })),
        await signIn(await add(owner.business.id, { role: 'staff' })),
      ];

      for (const token of tokens) {
        for (const route of routes(owner.user.id)) {
          const res = await send(route, token);
          expect({ route: `${route.method} ${route.path}`, status: res.status }).toEqual({
            route: `${route.method} ${route.path}`,
            status: 403,
          });
          expect(res.body).toEqual(errorBody('E_FORBIDDEN'));
        }
      }

      const all = await list(owner.accessToken).expect(200);
      expect(metaOf(all).total).toBe(3);
      expect((await getUser(owner.accessToken, owner.user.id)).body).toMatchObject({
        role: 'owner',
      });
    });
  });

  describe('validation', () => {
    it.each([
      ['role=admin', 'role', ROLE_MESSAGE],
      ['isActive=yes', 'isActive', 'Must be true or false'],
      ['isActive=1', 'isActive', 'Must be true or false'],
      ['isActive=', 'isActive', 'Must not be blank'],
      ['search=%20%20', 'search', 'Must not be blank'],
      ['role=', 'role', ROLE_MESSAGE],
      ['limit=101', 'limit', 'Must be at most 100'],
      ['page=0', 'page', 'Must be at least 1'],
      ['page=', 'page', 'Must not be blank'],
      ['sort=email', 'sort', 'Unknown field'],
    ])('answers 422 for the list query %s', async (query, field, message) => {
      const owner = await signUpOwner();

      const res = await http()
        .get(`/api/users?${query}`)
        .set('Authorization', bearer(owner.accessToken))
        .expect(422);

      expect(res.body).toEqual(invalid(field, message));
    });

    it.each(['not-a-uuid', '0190f1a2-7b3c-0d4e-8f50-123456789abc'])(
      'answers 422 for the id %s on GET and PATCH',
      async (id) => {
        const owner = await signUpOwner();

        expect((await getUser(owner.accessToken, id).expect(422)).body).toEqual(
          invalid('id', 'Must be a UUID'),
        );
        expect(
          (await updateUser(owner.accessToken, id, { role: 'staff' }).expect(422)).body,
        ).toEqual(invalid('id', 'Must be a UUID'));
      },
    );

    const validCreate = {
      email: 'users-valid@example.com',
      fullName: 'Valid Name',
      role: 'staff',
      password: TEMPORARY_PASSWORD,
    };

    it.each([
      [{ role: 'admin' }, 'role', ROLE_MESSAGE],
      [{ fullName: '   ' }, 'fullName', 'Must not be blank'],
      [{ email: 'not-an-email' }, 'email', 'Must be an email address'],
      [{ password: 'too short' }, 'password', 'Must be at least 12 characters'],
      [{ isActive: false }, 'isActive', 'Unknown field'],
      [{ passwordChangeRequired: false }, 'passwordChangeRequired', 'Unknown field'],
    ])('answers 422 for the create body change %j', async (change, field, message) => {
      const owner = await signUpOwner();

      const res = await createUser(owner.accessToken, { ...validCreate, ...change }).expect(422);

      expect(res.body).toEqual(invalid(field, message));
    });

    it('answers 422 naming every missing field of the create body', async () => {
      const owner = await signUpOwner();

      const res = await createUser(owner.accessToken, {}).expect(422);

      expect(res.body).toEqual(
        errorBody(
          'E_VALIDATION',
          ['email', 'fullName', 'role', 'password'].map((field) => ({
            field,
            message: 'Required',
          })),
        ),
      );
    });

    it.each([
      [{}, '', 'Must include fullName or role'],
      [{ role: 'admin' }, 'role', ROLE_MESSAGE],
      [{ fullName: '' }, 'fullName', 'Must not be blank'],
      [{ fullName: 'Ok', email: 'users-x@example.com' }, 'email', 'Unknown field'],
      [{ role: 'staff', isActive: false }, 'isActive', 'Unknown field'],
    ])('answers 422 for the update body %j', async (body, field, message) => {
      const owner = await signUpOwner();
      const staff = await add(owner.business.id, { role: 'staff' });

      const res = await updateUser(owner.accessToken, staff.id, body).expect(422);

      expect(res.body).toEqual(invalid(field, message));
    });
  });

  describe('Swagger', () => {
    interface Operation {
      parameters?: { name: string; in: string; schema?: Record<string, unknown> }[];
      responses: Record<string, unknown>;
      security?: unknown[];
    }

    it('documents every users route with its parameters and responses', async () => {
      const res = await http().get('/api/docs-json').expect(200);
      const paths = (res.body as { paths: Record<string, Record<string, Operation>> }).paths;
      const collection = paths['/api/users'] ?? {};
      const single = paths['/api/users/{id}'] ?? {};

      const query = collection.get?.parameters ?? [];
      expect(query.map(({ name, in: where }) => `${where}:${name}`)).toEqual([
        'query:page',
        'query:limit',
        'query:role',
        'query:isActive',
        'query:search',
      ]);
      expect(query.find(({ name }) => name === 'isActive')?.schema).toMatchObject({
        type: 'boolean',
      });
      expect(query.find(({ name }) => name === 'role')?.schema).toMatchObject({
        enum: ['owner', 'manager', 'staff'],
      });
      for (const operation of [single.get, single.patch]) {
        expect(operation?.parameters).toContainEqual(
          expect.objectContaining({ name: 'id', in: 'path' }),
        );
      }

      expect(Object.keys(collection.get?.responses ?? {}).sort()).toEqual([
        '200',
        '401',
        '403',
        '422',
        '500',
      ]);
      expect(Object.keys(collection.post?.responses ?? {}).sort()).toEqual([
        '201',
        '401',
        '403',
        '409',
        '422',
        '500',
      ]);
      expect(Object.keys(single.get?.responses ?? {}).sort()).toEqual([
        '200',
        '401',
        '403',
        '404',
        '422',
        '500',
      ]);
      expect(Object.keys(single.patch?.responses ?? {}).sort()).toEqual([
        '200',
        '401',
        '403',
        '404',
        '409',
        '422',
        '500',
      ]);
      for (const operation of [collection.get, collection.post, single.get, single.patch]) {
        expect(operation?.security).toEqual([{ bearer: [] }]);
      }

      const invalid = single.patch?.responses['422'] as {
        content: Record<string, { examples?: Record<string, { summary: string }> }>;
      };
      const examples = invalid.content['application/json']?.examples ?? {};
      expect(Object.entries(examples).map(([name, { summary }]) => [name, summary])).toEqual([
        ['E_VALIDATION_role', `role: ${ROLE_MESSAGE}`],
        ['E_VALIDATION_id', 'id: Must be a UUID'],
      ]);
    });
  });
});
