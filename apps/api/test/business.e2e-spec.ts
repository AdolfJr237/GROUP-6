import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import type { Me, UserRole } from '../src/auth/index.js';
import type { Business } from '../src/business/index.js';
import {
  ERROR_MESSAGES,
  ERROR_STATUS,
  type ErrorCode,
  type ErrorDetail,
} from '../src/common/errors/index.js';
import { businesses } from '../src/database/schema/index.js';
import { bearer, FAST_PASSWORD_HASHER, login, registerOwner } from './support/auth.js';
import { useTestApp } from './support/test-app.js';
import { addUser } from './support/users.js';

const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const TIME_ZONE_MESSAGE = 'Must be a current IANA time zone name, such as Africa/Lagos';
const EMPTY_BODY_MESSAGE = 'Must include name, timezone or expiryWarningDays';

const emailFor = (label: string): string => `business-${label}-${randomUUID()}@example.com`;

function errorBody(code: ErrorCode, details: ErrorDetail[] = []) {
  return { statusCode: ERROR_STATUS[code], code, message: ERROR_MESSAGES[code], details };
}

const invalid = (field: string, message: string) => errorBody('E_VALIDATION', [{ field, message }]);

describe('Business settings (e2e)', () => {
  const ctx = useTestApp({ overrides: [FAST_PASSWORD_HASHER] });
  const http = () => request(ctx.app.getHttpServer());

  const signUpOwner = (overrides: Parameters<typeof registerOwner>[1] = {}) =>
    registerOwner(ctx.app, { email: emailFor('owner'), ...overrides });

  const signInAs = async (businessId: string, role: UserRole) => {
    const user = await addUser(ctx.app, businessId, { role, email: emailFor(role) });
    return (await login(ctx.app, user.email, user.password)).accessToken;
  };

  const getBusiness = (token: string) =>
    http().get('/api/business').set('Authorization', bearer(token));
  const updateBusiness = (token: string, body: Record<string, unknown>) =>
    http().patch('/api/business').set('Authorization', bearer(token)).send(body);
  const me = (token: string) => http().get('/api/auth/me').set('Authorization', bearer(token));

  const read = async (token: string) => (await getBusiness(token).expect(200)).body as Business;

  describe('GET /api/business', () => {
    it('answers the stored business to the owner, a manager and staff, with 30 expiry warning days to start', async () => {
      const owner = await signUpOwner({
        businessName: 'Kiosk Berlin',
        currency: 'EUR',
        timezone: 'Europe/Berlin',
      });
      const tokens = [
        owner.accessToken,
        await signInAs(owner.business.id, 'manager'),
        await signInAs(owner.business.id, 'staff'),
      ];
      const [row] = await ctx.db
        .select({ createdAt: businesses.createdAt, updatedAt: businesses.updatedAt })
        .from(businesses)
        .where(eq(businesses.id, owner.business.id));

      for (const token of tokens) {
        const res = await getBusiness(token).expect(200);

        expect(res.body).toEqual({
          id: owner.business.id,
          name: 'Kiosk Berlin',
          currency: 'EUR',
          currencyDigits: 2,
          timezone: 'Europe/Berlin',
          expiryWarningDays: 30,
          createdAt: row?.createdAt.toISOString(),
          updatedAt: row?.updatedAt.toISOString(),
        });
      }
    });

    it.each([
      { currency: 'HUF', timezone: 'Europe/Budapest', digits: 2 },
      { currency: 'JPY', timezone: 'Asia/Tokyo', digits: 0 },
    ])(
      'answers currencyDigits $digits for a $currency business, from ISO 4217 rather than Intl',
      async ({ currency, timezone, digits }) => {
        const owner = await signUpOwner({ currency, timezone });

        expect(owner.business).toMatchObject({ currency, currencyDigits: digits });
        expect((await me(owner.accessToken).expect(200)).body.business).toMatchObject({
          currency,
          currencyDigits: digits,
        });
        expect(await read(owner.accessToken)).toMatchObject({ currency, currencyDigits: digits });
      },
    );

    it('answers 401 E_UNAUTHENTICATED without a token', async () => {
      const res = await http().get('/api/business').expect(401);

      expect(res.body).toEqual(errorBody('E_UNAUTHENTICATED'));
    });
  });

  describe('PATCH /api/business', () => {
    it.each<[string, Record<string, unknown>, Partial<Business>]>([
      ['the name, trimmed', { name: '  Corner Shop Ikeja ' }, { name: 'Corner Shop Ikeja' }],
      ['the time zone', { timezone: 'Europe/London' }, { timezone: 'Europe/London' }],
      ['the expiry warning days', { expiryWarningDays: 45 }, { expiryWarningDays: 45 }],
      [
        'the expiry warning days to the lowest value',
        { expiryWarningDays: 1 },
        { expiryWarningDays: 1 },
      ],
      [
        'the expiry warning days to the highest value',
        { expiryWarningDays: 365 },
        { expiryWarningDays: 365 },
      ],
      [
        'every field together',
        { name: 'Ikeja Mart', timezone: 'UTC', expiryWarningDays: 14 },
        { name: 'Ikeja Mart', timezone: 'UTC', expiryWarningDays: 14 },
      ],
    ])('changes %s only, and GET and /api/auth/me read it back', async (_case, body, change) => {
      const owner = await signUpOwner();
      const before = await read(owner.accessToken);

      // $onUpdate stamps updatedAt with Node's clock, so only Node's clock can bracket it.
      const sentAt = Date.now();
      const res = await updateBusiness(owner.accessToken, body).expect(200);
      const answeredAt = Date.now();

      const updated = res.body as Business;
      expect(updated).toEqual({
        ...before,
        ...change,
        updatedAt: expect.stringMatching(ISO_DATE_TIME),
      });
      expect(Date.parse(updated.updatedAt)).toBeGreaterThanOrEqual(sentAt);
      expect(Date.parse(updated.updatedAt)).toBeLessThanOrEqual(answeredAt);
      expect(await read(owner.accessToken)).toEqual(updated);
      const session = (await me(owner.accessToken).expect(200)).body as Me;
      expect(session.business).toEqual({
        id: owner.business.id,
        name: updated.name,
        currency: 'NGN',
        currencyDigits: 2,
        timezone: updated.timezone,
      });
    });

    it('shows the change to every role in the business', async () => {
      const owner = await signUpOwner();
      const staff = await signInAs(owner.business.id, 'staff');

      const updated = (
        await updateBusiness(owner.accessToken, {
          name: 'Ikeja Mart',
          expiryWarningDays: 7,
        }).expect(200)
      ).body as Business;

      expect(await read(staff)).toEqual(updated);
    });

    it('answers 403 E_FORBIDDEN to a manager and staff, and changes nothing', async () => {
      const owner = await signUpOwner();
      const before = await read(owner.accessToken);
      const tokens = [
        await signInAs(owner.business.id, 'manager'),
        await signInAs(owner.business.id, 'staff'),
      ];

      for (const token of tokens) {
        const res = await updateBusiness(token, { name: 'Hijacked', expiryWarningDays: 2 });

        expect(res.status).toBe(403);
        expect(res.body).toEqual(errorBody('E_FORBIDDEN'));
      }
      expect(await read(owner.accessToken)).toEqual(before);
    });

    it('answers 401 E_UNAUTHENTICATED without a token', async () => {
      const res = await http().patch('/api/business').send({ name: 'Nobody' }).expect(401);

      expect(res.body).toEqual(errorBody('E_UNAUTHENTICATED'));
    });

    it("changes only the caller's business", async () => {
      const owner = await signUpOwner({ businessName: 'Corner Shop' });
      const stranger = await signUpOwner({
        businessName: 'Kiosk Berlin',
        currency: 'EUR',
        timezone: 'Europe/Berlin',
      });
      const theirsBefore = await read(stranger.accessToken);

      const mine = (
        await updateBusiness(owner.accessToken, {
          name: 'Ikeja Mart',
          timezone: 'UTC',
          expiryWarningDays: 90,
        }).expect(200)
      ).body as Business;

      expect(mine.id).toBe(owner.business.id);
      expect(await read(stranger.accessToken)).toEqual(theirsBefore);
      const [theirsStored] = await ctx.db
        .select({
          name: businesses.name,
          timezone: businesses.timezone,
          expiryWarningDays: businesses.expiryWarningDays,
        })
        .from(businesses)
        .where(eq(businesses.id, stranger.business.id));
      expect(theirsStored).toEqual({
        name: 'Kiosk Berlin',
        timezone: 'Europe/Berlin',
        expiryWarningDays: 30,
      });
    });
  });

  describe('validation', () => {
    it.each<[Record<string, unknown>, string, string]>([
      [{}, '', EMPTY_BODY_MESSAGE],
      [{ name: 'Ikeja Mart', nickname: 'Mart' }, 'nickname', 'Unknown field'],
      [{ name: 'Ikeja Mart', currency: 'USD' }, 'currency', 'Unknown field'],
      [{ name: 'Ikeja Mart', id: randomUUID() }, 'id', 'Unknown field'],
      [{ name: '   ' }, 'name', 'Must not be blank'],
      [{ name: 'a'.repeat(121) }, 'name', 'Must be at most 120 characters'],
      [{ timezone: 'Mars/Olympus' }, 'timezone', TIME_ZONE_MESSAGE],
      [{ timezone: 'Asia/Tel_Aviv' }, 'timezone', TIME_ZONE_MESSAGE],
      [{ expiryWarningDays: 0 }, 'expiryWarningDays', 'Must be at least 1'],
      [{ expiryWarningDays: 366 }, 'expiryWarningDays', 'Must be at most 365'],
      [{ expiryWarningDays: 1.5 }, 'expiryWarningDays', 'Must be a whole number'],
      [{ expiryWarningDays: '30' }, 'expiryWarningDays', 'Must be a whole number'],
      [{ expiryWarningDays: null }, 'expiryWarningDays', 'Must be a whole number'],
    ])('answers 422 for %j and changes nothing', async (body, field, message) => {
      const owner = await signUpOwner();
      const before = await read(owner.accessToken);

      const res = await updateBusiness(owner.accessToken, body).expect(422);

      expect(res.body).toEqual(invalid(field, message));
      expect(await read(owner.accessToken)).toEqual(before);
    });

    it('answers 422 on currency, and on the empty change, for a body that sends only the currency', async () => {
      const owner = await signUpOwner();

      const res = await updateBusiness(owner.accessToken, { currency: 'USD' }).expect(422);

      expect(res.body).toEqual(
        errorBody('E_VALIDATION', [
          { field: 'currency', message: 'Unknown field' },
          { field: '', message: EMPTY_BODY_MESSAGE },
        ]),
      );
      expect((await read(owner.accessToken)).currency).toBe('NGN');
    });
  });

  describe('Swagger', () => {
    interface Content {
      example?: unknown;
      examples?: Record<string, { summary: string }>;
    }
    interface Operation {
      summary?: string;
      description?: string;
      responses: Record<string, { description: string; content: Record<string, Content> }>;
      security?: unknown[];
      requestBody?: { content: Record<string, { schema?: { $ref?: string } }> };
    }
    interface Document {
      paths: Record<string, Record<string, Operation>>;
      components: {
        schemas: Record<string, { properties?: Record<string, { description?: string }> }>;
      };
    }

    async function docs(): Promise<Document> {
      return (await http().get('/api/docs-json').expect(200)).body as Document;
    }

    it.each([
      ['get', ['200', '401', '500']],
      ['patch', ['200', '401', '403', '422', '500']],
    ])('documents %s /api/business with an example for every status', async (method, statuses) => {
      const operation = (await docs()).paths['/api/business']?.[method];
      if (!operation) throw new Error(`${method} /api/business is not documented`);

      expect(Object.keys(operation.responses).sort()).toEqual(statuses);
      expect(operation.summary).toEqual(expect.any(String));
      expect(operation.description).toEqual(expect.any(String));
      expect(operation.security).toEqual([{ bearer: [] }]);
      for (const status of statuses) {
        const content = operation.responses[status]?.content['application/json'];
        expect({ status, documented: Boolean(content?.example ?? content?.examples) }).toEqual({
          status,
          documented: true,
        });
      }
      if (statuses.includes('403')) {
        expect(operation.responses['403']?.description).toBe(
          'Only these roles may call it: owner.',
        );
      }
      expect(JSON.stringify(operation)).not.toContain('null');
    });

    it('documents the body without a currency, and the 422 examples of PATCH', async () => {
      const doc = await docs();
      const patch = doc.paths['/api/business']?.patch;
      const { UpdateBusinessBody: body, Business: business } = doc.components.schemas;

      expect(patch?.requestBody?.content['application/json']?.schema?.$ref).toBe(
        '#/components/schemas/UpdateBusinessBody',
      );
      expect(body).toMatchObject({ additionalProperties: false });
      expect(Object.keys(body?.properties ?? {})).toEqual([
        'name',
        'timezone',
        'expiryWarningDays',
      ]);
      for (const property of Object.values(body?.properties ?? {})) {
        expect(property.description).toEqual(expect.any(String));
      }
      expect(Object.keys(business?.properties ?? {})).toEqual([
        'id',
        'name',
        'currency',
        'currencyDigits',
        'timezone',
        'expiryWarningDays',
        'createdAt',
        'updatedAt',
      ]);
      expect(business?.properties?.currencyDigits?.description).toContain('ISO 4217');

      const examples = patch?.responses['422']?.content['application/json']?.examples ?? {};
      expect(Object.entries(examples).map(([name, { summary }]) => [name, summary])).toEqual([
        ['E_VALIDATION_expiryWarningDays', 'expiryWarningDays: Must be at most 365'],
        ['E_VALIDATION_timezone', `timezone: ${TIME_ZONE_MESSAGE}`],
        ['E_VALIDATION_currency', 'currency: Unknown field'],
        ['E_VALIDATION', EMPTY_BODY_MESSAGE],
      ]);
    });
  });
});
