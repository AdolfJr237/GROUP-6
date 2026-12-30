import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import type { UserRole } from '../src/auth/index.js';
import { ERROR_MESSAGES, ERROR_STATUS, type ErrorCode } from '../src/common/errors/index.js';
import { users } from '../src/database/schema/index.js';
import { bearer, FAST_PASSWORD_HASHER, login, registerOwner } from './support/auth.js';
import {
  PUBLIC_ROLES_PROBE_ROUTE,
  ROLES_PROBE_ROUTES,
  RolesProbeModule,
} from './support/roles-probe.js';
import { useTestApp } from './support/test-app.js';
import { addUser } from './support/users.js';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Responses = Record<string, { description?: string; content?: Json }>;
type Paths = Record<string, Record<string, { responses: Responses }>>;

const email = () => `roles-${randomUUID()}@example.com`;
const errorBody = (code: ErrorCode) => ({
  statusCode: ERROR_STATUS[code],
  code,
  message: ERROR_MESSAGES[code],
  details: [],
});

function exampleCode(response: Responses[string] | undefined): Json | undefined {
  const content = response?.content as { 'application/json'?: { example?: { code?: Json } } };
  return content?.['application/json']?.example?.code;
}

describe('Roles (e2e)', () => {
  const ctx = useTestApp({ imports: [RolesProbeModule], overrides: [FAST_PASSWORD_HASHER] });
  const http = () => request(ctx.app.getHttpServer());

  async function signInAs(role: UserRole, businessId?: string) {
    if (role === 'owner' && !businessId) {
      const owner = await registerOwner(ctx.app, { email: email() });
      return {
        accessToken: owner.accessToken,
        userId: owner.user.id,
        businessId: owner.business.id,
      };
    }
    const business = businessId ?? (await registerOwner(ctx.app, { email: email() })).business.id;
    const added = await addUser(ctx.app, business, { role, email: email() });
    const session = await login(ctx.app, added.email);
    return { accessToken: session.accessToken, userId: added.id, businessId: business };
  }

  const ALLOWED: Record<keyof typeof ROLES_PROBE_ROUTES, UserRole[]> = {
    owner: ['owner'],
    ownerOrManager: ['owner', 'manager'],
    anyRole: ['owner', 'manager', 'staff'],
  };

  it.each<UserRole>(['owner', 'manager', 'staff'])(
    'lets %s through only the routes whose roles include it',
    async (role) => {
      const { accessToken } = await signInAs(role);
      for (const [route, path] of Object.entries(ROLES_PROBE_ROUTES)) {
        const allowed = ALLOWED[route as keyof typeof ROLES_PROBE_ROUTES].includes(role);
        const res = await http().get(path).set('Authorization', bearer(accessToken));
        expect({ path, status: res.status }).toEqual({ path, status: allowed ? 200 : 403 });
        expect(res.body).toEqual(
          allowed ? { route: path.split('/').pop() } : errorBody('E_FORBIDDEN'),
        );
      }
    },
  );

  it.each(Object.values(ROLES_PROBE_ROUTES))('answers 401 on %s without a token', async (path) => {
    const res = await http().get(path).expect(401);
    expect(res.body).toEqual(errorBody('E_UNAUTHENTICATED'));
  });

  it('answers 401 on a route marked both @Public and @Roles, never 200 or 403', async () => {
    const owner = await signInAs('owner');

    const anonymous = await http().get(PUBLIC_ROLES_PROBE_ROUTE);
    expect(anonymous.status).toBe(401);
    expect(anonymous.body).toEqual(errorBody('E_UNAUTHENTICATED'));

    const withToken = await http()
      .get(PUBLIC_ROLES_PROBE_ROUTE)
      .set('Authorization', bearer(owner.accessToken));
    expect(withToken.status).toBe(401);
    expect(withToken.body).toEqual(errorBody('E_UNAUTHENTICATED'));
  });

  it('answers 401, not 403, to a token for a user who was deactivated', async () => {
    const manager = await signInAs('manager');
    await ctx.db.update(users).set({ isActive: false }).where(eq(users.id, manager.userId));

    const res = await http()
      .get(ROLES_PROBE_ROUTES.owner)
      .set('Authorization', bearer(manager.accessToken))
      .expect(401);
    expect(res.body).toEqual(errorBody('E_UNAUTHENTICATED'));
  });

  it('reads the role from the database on every request, so a role change needs no new token', async () => {
    const user = await signInAs('staff');
    const call = () =>
      http().get(ROLES_PROBE_ROUTES.owner).set('Authorization', bearer(user.accessToken));
    await call().expect(403);

    await ctx.db.update(users).set({ role: 'owner' }).where(eq(users.id, user.userId));
    await call().expect(200);

    await ctx.db.update(users).set({ role: 'manager' }).where(eq(users.id, user.userId));
    await call().expect(403);
  });

  describe('Swagger', () => {
    async function fetchPaths(): Promise<Paths> {
      const res = await http().get('/api/docs-json').expect(200);
      return (res.body as { paths: Paths }).paths;
    }

    it('documents 403 E_FORBIDDEN beside the other errors of the route, naming the roles', async () => {
      const paths = await fetchPaths();
      const owner = paths['/api/roles-probe/owner']?.get?.responses ?? {};
      const ownerOrManager = paths['/api/roles-probe/owner-or-manager']?.get?.responses ?? {};
      const anyRole = paths['/api/roles-probe/any-role']?.get?.responses ?? {};

      expect(Object.keys(owner).sort()).toEqual(['401', '403', '404', '500']);
      expect(exampleCode(owner['401'])).toBe('E_UNAUTHENTICATED');
      expect(exampleCode(owner['404'])).toBe('E_NOT_FOUND');
      expect(exampleCode(owner['403'])).toBe('E_FORBIDDEN');
      expect(owner['403']?.description).toBe('Only these roles may call it: owner.');
      expect(ownerOrManager['403']?.description).toBe(
        'Only these roles may call it: owner, manager.',
      );
      expect(Object.keys(anyRole).sort()).toEqual(['401', '500']);
    });

    it('documents 403 E_FORBIDDEN naming the owner role, and 401, on every users route', async () => {
      const paths = await fetchPaths();
      const operations = Object.entries(paths)
        .filter(([path]) => path.startsWith('/api/users'))
        .flatMap(([path, methods]) =>
          Object.entries(methods).map(([method, { responses }]) => ({
            route: `${method} ${path}`,
            responses,
          })),
        );

      expect(operations.length).toBeGreaterThan(0);
      for (const { route, responses } of operations) {
        expect({
          route,
          forbidden: exampleCode(responses['403']),
          description: responses['403']?.description,
        }).toEqual({
          route,
          forbidden: 'E_FORBIDDEN',
          description: 'Only these roles may call it: owner.',
        });
        expect({ route, unauthenticated: exampleCode(responses['401']) }).toEqual({
          route,
          unauthenticated: 'E_UNAUTHENTICATED',
        });
      }
    });
  });
});
