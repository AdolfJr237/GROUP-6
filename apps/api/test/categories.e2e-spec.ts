import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import type { Category } from '../src/categories/index.js';
import {
  ERROR_MESSAGES,
  ERROR_STATUS,
  type ErrorCode,
  type ErrorDetail,
} from '../src/common/errors/index.js';
import type { Paginated } from '../src/common/pagination/index.js';
import { categories, products, units } from '../src/database/schema/index.js';
import { bearer, FAST_PASSWORD_HASHER, login, registerOwner } from './support/auth.js';
import { useTestApp } from './support/test-app.js';
import { addUser } from './support/users.js';

const UNKNOWN_ID = '0190f1a2-7b3c-7d4e-8f50-123456789abc';
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const ID_MESSAGE = 'Must be a UUID';
const CATEGORY_FIELDS = ['id', 'name', 'isActive', 'createdAt', 'updatedAt'];

const emailFor = (label: string): string => `categories-${label}-${randomUUID()}@example.com`;

function errorBody(code: ErrorCode, details: ErrorDetail[] = []) {
  return { statusCode: ERROR_STATUS[code], code, message: ERROR_MESSAGES[code], details };
}

const invalid = (field: string, message: string) => errorBody('E_VALIDATION', [{ field, message }]);
const emptyPage = { data: [], meta: { page: 1, limit: 20, total: 0 } };

type StateRoute = 'deactivate' | 'activate';

describe('Categories (e2e)', () => {
  const ctx = useTestApp({ overrides: [FAST_PASSWORD_HASHER] });
  const http = () => request(ctx.app.getHttpServer());

  const signUpOwner = () => registerOwner(ctx.app, { email: emailFor('owner') });

  async function signInAs(businessId: string, role: 'manager' | 'staff'): Promise<string> {
    const user = await addUser(ctx.app, businessId, { role, email: emailFor(role) });
    return (await login(ctx.app, user.email, user.password)).accessToken;
  }

  const list = (token: string, query: Record<string, string> = {}) =>
    http().get('/api/categories').query(query).set('Authorization', bearer(token));
  const getCategory = (token: string, id: string) =>
    http().get(`/api/categories/${id}`).set('Authorization', bearer(token));
  const createCategory = (token: string, body: Record<string, unknown>) =>
    http().post('/api/categories').set('Authorization', bearer(token)).send(body);
  const updateCategory = (token: string, id: string, body: Record<string, unknown>) =>
    http().patch(`/api/categories/${id}`).set('Authorization', bearer(token)).send(body);
  const setState = (token: string, id: string, route: StateRoute) =>
    http().post(`/api/categories/${id}/${route}`).set('Authorization', bearer(token));

  const categoriesOf = (res: { body: unknown }) => (res.body as Paginated<Category>).data;
  const namesOf = (res: { body: unknown }) => categoriesOf(res).map(({ name }) => name);
  const metaOf = (res: { body: unknown }) => (res.body as Paginated<Category>).meta;

  async function addCategory(token: string, name: string): Promise<Category> {
    return (await createCategory(token, { name }).expect(201)).body as Category;
  }

  async function addProduct(businessId: string, categoryId: string, isActive = true) {
    const [unit] = await ctx.db
      .select({ id: units.id })
      .from(units)
      .where(and(eq(units.businessId, businessId), eq(units.name, 'Piece')));
    if (!unit) throw new Error(`No Piece unit in business ${businessId}`);
    await ctx.db.insert(products).values({
      businessId,
      categoryId,
      unitId: unit.id,
      sku: `SKU-${randomUUID()}`,
      name: 'Orange juice',
      sellingPrice: 250,
      isActive,
    });
  }

  async function stored(id: string) {
    const [row] = await ctx.db.select().from(categories).where(eq(categories.id, id));
    if (!row) throw new Error(`No category ${id}`);
    return row;
  }

  async function storedCategory(id: string): Promise<Category> {
    const row = await stored(id);
    return {
      id: row.id,
      name: row.name,
      isActive: row.isActive,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  describe('GET /api/categories', () => {
    it('answers 200 with an empty page for a business with no categories', async () => {
      const owner = await signUpOwner();

      const res = await list(owner.accessToken).expect(200);

      expect(res.body).toEqual(emptyPage);
    });

    it('answers every category of the business, ordered by name ignoring case, as stored', async () => {
      const owner = await signUpOwner();
      await addCategory(owner.accessToken, 'dairy');
      await addCategory(owner.accessToken, 'Beverages');
      await addCategory(owner.accessToken, 'alcohol');
      await addCategory(owner.accessToken, 'Cleaning');

      const res = await list(owner.accessToken).expect(200);

      expect(metaOf(res)).toEqual({ page: 1, limit: 20, total: 4 });
      expect(namesOf(res)).toEqual(['alcohol', 'Beverages', 'Cleaning', 'dairy']);
      for (const category of categoriesOf(res)) {
        expect(category).toEqual(await storedCategory(category.id));
        expect((await stored(category.id)).businessId).toBe(owner.business.id);
      }
    });

    it('pages through the list: the first page, the last page and a page past the end', async () => {
      const owner = await signUpOwner();
      const names = ['Category A', 'Category B', 'Category C', 'Category D', 'Category E'];
      for (const name of [...names].reverse()) await addCategory(owner.accessToken, name);
      const meta = (page: number) => ({ page, limit: 2, total: names.length });

      const first = await list(owner.accessToken, { page: '1', limit: '2' }).expect(200);
      expect(namesOf(first)).toEqual(names.slice(0, 2));
      expect(metaOf(first)).toEqual(meta(1));

      const last = await list(owner.accessToken, { page: '3', limit: '2' }).expect(200);
      expect(namesOf(last)).toEqual(['Category E']);
      expect(metaOf(last)).toEqual(meta(3));

      const past = await list(owner.accessToken, { page: '4', limit: '2' });
      expect(past.status).toBe(200);
      expect(namesOf(past)).toEqual([]);
      expect(metaOf(past)).toEqual(meta(4));
    });

    it('filters by isActive', async () => {
      const owner = await signUpOwner();
      const beverages = await addCategory(owner.accessToken, 'Beverages');
      await addCategory(owner.accessToken, 'Cleaning');
      const dairy = await addCategory(owner.accessToken, 'Dairy');
      await setState(owner.accessToken, beverages.id, 'deactivate').expect(200);
      await setState(owner.accessToken, dairy.id, 'deactivate').expect(200);

      const inactive = await list(owner.accessToken, { isActive: 'false' }).expect(200);
      expect(namesOf(inactive)).toEqual(['Beverages', 'Dairy']);
      expect(metaOf(inactive).total).toBe(2);
      expect(categoriesOf(inactive).map(({ isActive }) => isActive)).toEqual([false, false]);

      const active = await list(owner.accessToken, { isActive: 'true' }).expect(200);
      expect(namesOf(active)).toEqual(['Cleaning']);
      expect(metaOf(active).total).toBe(1);
      expect(categoriesOf(active)[0]?.isActive).toBe(true);
    });

    it('searches part of the name in any case', async () => {
      const owner = await signUpOwner();
      await addCategory(owner.accessToken, 'Soft Drinks');
      await addCategory(owner.accessToken, 'Dairy');
      await addCategory(owner.accessToken, 'Drinkware');

      const res = await list(owner.accessToken, { search: '  dRINK ' }).expect(200);

      expect(namesOf(res)).toEqual(['Drinkware', 'Soft Drinks']);
      expect(metaOf(res).total).toBe(2);
    });

    it.each([
      ['a double space', 'soft  drinks'],
      ['tabs and a line break', 'SOFT\t\nDRINKS'],
      ['a decomposed accent', 'café'],
      ['a decomposed accent and a double space', ' café  snacks '],
    ])('finds the stored name from a search with %s', async (_label, search) => {
      const owner = await signUpOwner();
      const drinks = await addCategory(owner.accessToken, 'Soft Drinks');
      const cafe = await addCategory(owner.accessToken, 'Café Snacks');
      const expected = search.toLowerCase().includes('soft') ? drinks : cafe;

      const res = await list(owner.accessToken, { search }).expect(200);

      expect(categoriesOf(res)).toEqual([expected]);
      expect(metaOf(res).total).toBe(1);
    });

    it('treats %, _ and \\ in the search as plain characters', async () => {
      const owner = await signUpOwner();
      await addCategory(owner.accessToken, 'Bag 50%');
      await addCategory(owner.accessToken, 'Bag 500');
      await addCategory(owner.accessToken, 'Tin_Can');
      await addCategory(owner.accessToken, 'Tin Can');
      await addCategory(owner.accessToken, 'Box\\Lid');

      const percent = await list(owner.accessToken, { search: '50%' }).expect(200);
      expect(namesOf(percent)).toEqual(['Bag 50%']);
      expect(metaOf(percent).total).toBe(1);
      const underscore = await list(owner.accessToken, { search: '_' }).expect(200);
      expect(namesOf(underscore)).toEqual(['Tin_Can']);
      expect(metaOf(underscore).total).toBe(1);
      const backslash = await list(owner.accessToken, { search: '\\' }).expect(200);
      expect(namesOf(backslash)).toEqual(['Box\\Lid']);
      expect(metaOf(backslash).total).toBe(1);
    });

    it('answers 200 with an empty page when nothing matches', async () => {
      const owner = await signUpOwner();
      await addCategory(owner.accessToken, 'Beverages');

      const res = await list(owner.accessToken, { search: 'zzz' }).expect(200);

      expect(res.body).toEqual(emptyPage);
    });
  });

  describe('POST /api/categories', () => {
    it('creates an active category with a trimmed name, and reads it back', async () => {
      const owner = await signUpOwner();

      const res = await createCategory(owner.accessToken, { name: '  Beverages ' }).expect(201);

      const created = res.body as Category;
      expect(created).toEqual({
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        name: 'Beverages',
        isActive: true,
        createdAt: expect.stringMatching(ISO_DATE_TIME),
        updatedAt: created.createdAt,
      });
      expect(Object.keys(created).sort()).toEqual([...CATEGORY_FIELDS].sort());
      expect(created).toEqual(await storedCategory(created.id));
      expect((await stored(created.id)).businessId).toBe(owner.business.id);
      expect((await getCategory(owner.accessToken, created.id).expect(200)).body).toEqual(created);
      const all = await list(owner.accessToken).expect(200);
      expect(metaOf(all).total).toBe(1);
      expect(categoriesOf(all)).toEqual([created]);
    });

    it.each([
      [' Soft   Drinks ', 'Soft Drinks'],
      ['Soft\t\n Drinks', 'Soft Drinks'],
      ['Soft\u0085Drinks', 'Soft Drinks'],
      ['Café Snacks', 'Café Snacks'],
    ])('stores the name %j as %j, and reads it back', async (name, tidied) => {
      const owner = await signUpOwner();

      const res = await createCategory(owner.accessToken, { name }).expect(201);

      const created = res.body as Category;
      expect(created.name).toBe(tidied);
      expect(created).toEqual(await storedCategory(created.id));
      expect((await getCategory(owner.accessToken, created.id).expect(200)).body).toEqual(created);
    });

    it('accepts a name of 120 characters, and reads it back', async () => {
      const owner = await signUpOwner();
      const name = 'n'.repeat(120);

      const res = await createCategory(owner.accessToken, { name }).expect(201);

      expect((res.body as Category).name).toBe(name);
      expect(res.body).toEqual(await storedCategory((res.body as Category).id));
    });

    it('lets two businesses use the same name', async () => {
      const owner = await signUpOwner();
      const other = await signUpOwner();

      const mine = await addCategory(owner.accessToken, 'Beverages');
      const theirs = await addCategory(other.accessToken, 'beverages');

      expect((await stored(mine.id)).businessId).toBe(owner.business.id);
      expect((await stored(theirs.id)).businessId).toBe(other.business.id);
    });

    // A unique violation aborts the test transaction, so each 409 is the last request.
    it.each(['beverages', ' BEVERAGES ', 'Beverages\u0085'])(
      'answers 409 E_NAME_TAKEN for %j once Beverages exists',
      async (name) => {
        const owner = await signUpOwner();
        await addCategory(owner.accessToken, 'Beverages');

        const res = await createCategory(owner.accessToken, { name });

        expect(res.status).toBe(409);
        expect(res.body).toEqual(errorBody('E_NAME_TAKEN'));
      },
    );

    it('answers 409 E_NAME_TAKEN for a name that differs from another only by inner spacing and case', async () => {
      const owner = await signUpOwner();
      await addCategory(owner.accessToken, 'Soft Drinks');

      const res = await createCategory(owner.accessToken, { name: 'soft \t  DRINKS' });

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('E_NAME_TAKEN'));
    });

    it.each([
      { order: 'decomposed after composed', taken: 'Café', sent: 'Café' },
      { order: 'composed after decomposed', taken: 'Café', sent: 'Café' },
    ])('answers 409 E_NAME_TAKEN for Café spelled $order', async ({ taken, sent }) => {
      const owner = await signUpOwner();
      await addCategory(owner.accessToken, taken);

      const res = await createCategory(owner.accessToken, { name: sent });

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('E_NAME_TAKEN'));
    });

    it("answers 409 E_NAME_TAKEN for a deactivated category's name", async () => {
      const owner = await signUpOwner();
      const beverages = await addCategory(owner.accessToken, 'Beverages');
      await setState(owner.accessToken, beverages.id, 'deactivate').expect(200);

      const res = await createCategory(owner.accessToken, { name: 'Beverages' });

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('E_NAME_TAKEN'));
    });
  });

  describe('GET /api/categories/:id', () => {
    it('answers the category, active or not', async () => {
      const owner = await signUpOwner();
      const beverages = await addCategory(owner.accessToken, 'Beverages');

      const active = await getCategory(owner.accessToken, beverages.id).expect(200);
      expect(active.body).toEqual(await storedCategory(beverages.id));
      expect(active.body).toEqual(beverages);

      await setState(owner.accessToken, beverages.id, 'deactivate').expect(200);
      const inactive = await getCategory(owner.accessToken, beverages.id).expect(200);
      expect(inactive.body).toEqual(await storedCategory(beverages.id));
      expect(inactive.body).toMatchObject({ name: 'Beverages', isActive: false });
    });

    it('answers the category for its id in capitals', async () => {
      const owner = await signUpOwner();
      const beverages = await addCategory(owner.accessToken, 'Beverages');

      const res = await getCategory(owner.accessToken, beverages.id.toUpperCase()).expect(200);

      expect(res.body).toEqual(beverages);
    });

    it('answers 404 E_NOT_FOUND for an unknown id', async () => {
      const owner = await signUpOwner();

      const res = await getCategory(owner.accessToken, UNKNOWN_ID).expect(404);

      expect(res.body).toEqual(errorBody('E_NOT_FOUND'));
    });
  });

  describe('PATCH /api/categories/:id', () => {
    it('renames the category, tidied, and reads it back', async () => {
      const owner = await signUpOwner();
      const beverages = await addCategory(owner.accessToken, 'Beverages');

      const res = await updateCategory(owner.accessToken, beverages.id, {
        name: ' Soft \t Drinks ',
      }).expect(200);

      const updated = res.body as Category;
      expect(updated).toEqual({
        ...beverages,
        name: 'Soft Drinks',
        updatedAt: expect.stringMatching(ISO_DATE_TIME),
      });
      expect(updated.updatedAt).not.toBe(beverages.updatedAt);
      expect(updated).toEqual(await storedCategory(beverages.id));
      expect((await getCategory(owner.accessToken, beverages.id).expect(200)).body).toEqual(
        updated,
      );
    });

    it('lets a category keep its own name or change only its case', async () => {
      const owner = await signUpOwner();
      const beverages = await addCategory(owner.accessToken, 'Beverages');

      await updateCategory(owner.accessToken, beverages.id, { name: 'Beverages' }).expect(200);
      const res = await updateCategory(owner.accessToken, beverages.id, {
        name: 'BEVERAGES',
      }).expect(200);

      expect(res.body).toMatchObject({ id: beverages.id, name: 'BEVERAGES' });
      expect((await storedCategory(beverages.id)).name).toBe('BEVERAGES');
    });

    it('renames a deactivated category, which stays deactivated', async () => {
      const owner = await signUpOwner();
      const beverages = await addCategory(owner.accessToken, 'Beverages');
      await setState(owner.accessToken, beverages.id, 'deactivate').expect(200);

      const res = await updateCategory(owner.accessToken, beverages.id, { name: 'Old Drinks' });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ name: 'Old Drinks', isActive: false });
      expect(res.body).toEqual(await storedCategory(beverages.id));
      expect((await getCategory(owner.accessToken, beverages.id).expect(200)).body).toEqual(
        res.body,
      );
    });

    it('renames a category that products use', async () => {
      const owner = await signUpOwner();
      const beverages = await addCategory(owner.accessToken, 'Beverages');
      await addProduct(owner.business.id, beverages.id);

      const res = await updateCategory(owner.accessToken, beverages.id, { name: 'Drinks' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual(await storedCategory(beverages.id));
      expect((res.body as Category).name).toBe('Drinks');
    });

    it("answers 409 E_NAME_TAKEN for a rename onto another category's name, in another case", async () => {
      const owner = await signUpOwner();
      await addCategory(owner.accessToken, 'Beverages');
      const dairy = await addCategory(owner.accessToken, 'Dairy');

      const res = await updateCategory(owner.accessToken, dairy.id, { name: ' beverages' });

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('E_NAME_TAKEN'));
    });

    it("answers 409 E_NAME_TAKEN for a rename onto a deactivated category's name", async () => {
      const owner = await signUpOwner();
      const beverages = await addCategory(owner.accessToken, 'Beverages');
      await setState(owner.accessToken, beverages.id, 'deactivate').expect(200);
      const dairy = await addCategory(owner.accessToken, 'Dairy');

      const res = await updateCategory(owner.accessToken, dairy.id, { name: 'Beverages' });

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('E_NAME_TAKEN'));
    });

    it('answers 404 E_NOT_FOUND for an unknown id', async () => {
      const owner = await signUpOwner();

      const res = await updateCategory(owner.accessToken, UNKNOWN_ID, { name: 'Snacks' }).expect(
        404,
      );

      expect(res.body).toEqual(errorBody('E_NOT_FOUND'));
    });
  });

  describe('POST /api/categories/:id/deactivate and /activate', () => {
    it('deactivates a category, which keeps its name and stays in lists and readable with isActive false', async () => {
      const owner = await signUpOwner();
      const beverages = await addCategory(owner.accessToken, 'Beverages');

      const res = await setState(owner.accessToken, beverages.id, 'deactivate').expect(200);

      expect(res.body).toEqual({
        ...beverages,
        isActive: false,
        updatedAt: expect.stringMatching(ISO_DATE_TIME),
      });
      expect(res.body).toEqual(await storedCategory(beverages.id));
      const all = await list(owner.accessToken).expect(200);
      expect(metaOf(all).total).toBe(1);
      expect(categoriesOf(all)).toEqual([res.body]);
      expect((await getCategory(owner.accessToken, beverages.id).expect(200)).body).toEqual(
        res.body,
      );
    });

    it('answers 200 with the unchanged category when deactivate is repeated', async () => {
      const owner = await signUpOwner();
      const beverages = await addCategory(owner.accessToken, 'Beverages');

      const first = await setState(owner.accessToken, beverages.id, 'deactivate').expect(200);
      const second = await setState(owner.accessToken, beverages.id, 'deactivate').expect(200);

      expect(second.body).toEqual(first.body);
      expect(second.body).toEqual(await storedCategory(beverages.id));
    });

    it.each([
      ['an active', true],
      ['a deactivated', false],
    ])(
      'answers 409 E_IN_USE while %s product is in the category, and changes nothing',
      async (_label, productActive) => {
        const owner = await signUpOwner();
        const beverages = await addCategory(owner.accessToken, 'Beverages');
        await addProduct(owner.business.id, beverages.id, productActive);
        const before = await storedCategory(beverages.id);

        const res = await setState(owner.accessToken, beverages.id, 'deactivate');

        expect(res.status).toBe(409);
        expect(res.body).toEqual(errorBody('E_IN_USE'));
        expect(await storedCategory(beverages.id)).toEqual(before);
        expect(before.isActive).toBe(true);
        expect((await getCategory(owner.accessToken, beverages.id).expect(200)).body).toEqual(
          before,
        );
      },
    );

    it('deactivates a category while products are only in other categories', async () => {
      const owner = await signUpOwner();
      const beverages = await addCategory(owner.accessToken, 'Beverages');
      const dairy = await addCategory(owner.accessToken, 'Dairy');
      await addProduct(owner.business.id, beverages.id);

      const res = await setState(owner.accessToken, dairy.id, 'deactivate').expect(200);

      expect(res.body).toMatchObject({ id: dairy.id, isActive: false });
      expect(res.body).toEqual(await storedCategory(dairy.id));
    });

    it('answers 200 with the unchanged category when an already deactivated category with a product is deactivated again', async () => {
      const owner = await signUpOwner();
      const beverages = await addCategory(owner.accessToken, 'Beverages');
      const first = await setState(owner.accessToken, beverages.id, 'deactivate').expect(200);
      await addProduct(owner.business.id, beverages.id);

      const second = await setState(owner.accessToken, beverages.id, 'deactivate').expect(200);

      expect(second.body).toEqual(first.body);
      expect(second.body).toEqual(await storedCategory(beverages.id));
    });

    it('activates a deactivated category again', async () => {
      const owner = await signUpOwner();
      const beverages = await addCategory(owner.accessToken, 'Beverages');
      await setState(owner.accessToken, beverages.id, 'deactivate').expect(200);

      const res = await setState(owner.accessToken, beverages.id, 'activate').expect(200);

      expect(res.body).toEqual({
        ...beverages,
        isActive: true,
        updatedAt: expect.stringMatching(ISO_DATE_TIME),
      });
      expect(res.body).toEqual(await storedCategory(beverages.id));
      const active = await list(owner.accessToken, { isActive: 'true' }).expect(200);
      expect(categoriesOf(active)).toEqual([res.body]);
    });

    it('activates a deactivated category that a product is in, with no check', async () => {
      const owner = await signUpOwner();
      const beverages = await addCategory(owner.accessToken, 'Beverages');
      await setState(owner.accessToken, beverages.id, 'deactivate').expect(200);
      await addProduct(owner.business.id, beverages.id);

      const res = await setState(owner.accessToken, beverages.id, 'activate').expect(200);

      expect(res.body).toMatchObject({ id: beverages.id, isActive: true });
      expect(res.body).toEqual(await storedCategory(beverages.id));
    });

    it('answers 200 with the unchanged category when activate is called on an active category', async () => {
      const owner = await signUpOwner();
      const beverages = await addCategory(owner.accessToken, 'Beverages');
      const before = await storedCategory(beverages.id);

      const first = await setState(owner.accessToken, beverages.id, 'activate').expect(200);
      const second = await setState(owner.accessToken, beverages.id, 'activate').expect(200);

      expect(first.body).toEqual(before);
      expect(second.body).toEqual(before);
      expect(await storedCategory(beverages.id)).toEqual(before);
    });

    it.each(['deactivate', 'activate'] as const)(
      '%s answers 404 E_NOT_FOUND for an unknown id',
      async (route) => {
        const owner = await signUpOwner();

        const res = await setState(owner.accessToken, UNKNOWN_ID, route).expect(404);

        expect(res.body).toEqual(errorBody('E_NOT_FOUND'));
      },
    );
  });

  describe('another business', () => {
    it('answers 404 for its categories on every id route, leaves them out of lists, totals, search and filters, and changes nothing', async () => {
      const owner = await signUpOwner();
      const stranger = await signUpOwner();
      const mine = await addCategory(owner.accessToken, 'Dairy');
      const theirBeverages = await addCategory(stranger.accessToken, 'Beverages');
      await setState(stranger.accessToken, theirBeverages.id, 'deactivate').expect(200);
      const theirDairy = await addCategory(stranger.accessToken, 'Dairy');
      await addProduct(stranger.business.id, theirDairy.id);
      const theirIds = [theirBeverages.id, theirDairy.id];
      const before = [await stored(theirBeverages.id), await stored(theirDairy.id)];

      for (const id of theirIds) {
        const calls = [
          ['get', () => getCategory(owner.accessToken, id)],
          ['patch', () => updateCategory(owner.accessToken, id, { name: 'Hijacked' })],
          ['deactivate', () => setState(owner.accessToken, id, 'deactivate')],
          ['activate', () => setState(owner.accessToken, id, 'activate')],
        ] as const;
        for (const [route, send] of calls) {
          const res = await send();
          expect({ route, status: res.status, body: res.body }).toEqual({
            route,
            status: 404,
            body: errorBody('E_NOT_FOUND'),
          });
        }
      }

      const all = await list(owner.accessToken).expect(200);
      expect(categoriesOf(all)).toEqual([await storedCategory(mine.id)]);
      expect(metaOf(all).total).toBe(1);
      const queries: Record<string, string>[] = [{ search: 'beverages' }, { isActive: 'false' }];
      for (const query of queries) {
        const res = await list(owner.accessToken, query).expect(200);
        expect({ query, body: res.body }).toEqual({ query, body: emptyPage });
      }
      const dairies = await list(owner.accessToken, { search: 'dairy' }).expect(200);
      expect(categoriesOf(dairies).map(({ id }) => id)).toEqual([mine.id]);
      expect(metaOf(dairies).total).toBe(1);
      expect([await stored(theirBeverages.id), await stored(theirDairy.id)]).toEqual(before);
    });

    it("lets a category be deactivated while another business's products use a category of its own", async () => {
      const owner = await signUpOwner();
      const stranger = await signUpOwner();
      const mine = await addCategory(owner.accessToken, 'Beverages');
      const theirs = await addCategory(stranger.accessToken, 'Beverages');
      await addProduct(stranger.business.id, theirs.id);

      const res = await setState(owner.accessToken, mine.id, 'deactivate').expect(200);

      expect(res.body).toMatchObject({ id: mine.id, isActive: false });
      expect((await storedCategory(theirs.id)).isActive).toBe(true);
    });
  });

  describe('access', () => {
    const routes = (id: string) =>
      [
        { method: 'get', path: '/api/categories', body: undefined },
        { method: 'post', path: '/api/categories', body: { name: 'Nope' } },
        { method: 'get', path: `/api/categories/${id}`, body: undefined },
        { method: 'patch', path: `/api/categories/${id}`, body: { name: 'Nope' } },
        { method: 'post', path: `/api/categories/${id}/deactivate`, body: undefined },
        { method: 'post', path: `/api/categories/${id}/activate`, body: undefined },
      ] as const;
    const writes = (id: string) => routes(id).filter(({ method }) => method !== 'get');

    function send(route: ReturnType<typeof routes>[number], token?: string) {
      const req = http()[route.method](route.path);
      if (token) req.set('Authorization', bearer(token));
      return route.body ? req.send(route.body) : req;
    }

    it('answers 401 E_UNAUTHENTICATED without a token on every route', async () => {
      for (const route of routes(UNKNOWN_ID)) {
        const res = await send(route);
        expect({ route: `${route.method} ${route.path}`, status: res.status }).toEqual({
          route: `${route.method} ${route.path}`,
          status: 401,
        });
        expect(res.body).toEqual(errorBody('E_UNAUTHENTICATED'));
      }
    });

    it('answers 403 E_FORBIDDEN to staff on every write, and changes nothing', async () => {
      const owner = await signUpOwner();
      const staff = await signInAs(owner.business.id, 'staff');
      const beverages = await addCategory(owner.accessToken, 'Beverages');
      const dairy = await addCategory(owner.accessToken, 'Dairy');
      await setState(owner.accessToken, beverages.id, 'deactivate').expect(200);
      const before = [await stored(beverages.id), await stored(dairy.id)];

      for (const id of [beverages.id, dairy.id]) {
        for (const route of writes(id)) {
          const res = await send(route, staff);
          expect({ route: `${route.method} ${route.path}`, status: res.status }).toEqual({
            route: `${route.method} ${route.path}`,
            status: 403,
          });
          expect(res.body).toEqual(errorBody('E_FORBIDDEN'));
        }
      }

      expect([await stored(beverages.id), await stored(dairy.id)]).toEqual(before);
      expect(metaOf(await list(owner.accessToken).expect(200)).total).toBe(2);
    });

    it('lets staff list and get categories', async () => {
      const owner = await signUpOwner();
      const staff = await signInAs(owner.business.id, 'staff');
      const beverages = await addCategory(owner.accessToken, 'Beverages');

      const all = await list(staff).expect(200);
      expect(all.body).toEqual({ data: [beverages], meta: { page: 1, limit: 20, total: 1 } });
      expect((await getCategory(staff, beverages.id).expect(200)).body).toEqual(beverages);
    });

    it('lets a manager create, rename, deactivate and activate categories', async () => {
      const owner = await signUpOwner();
      const manager = await signInAs(owner.business.id, 'manager');

      const created = await createCategory(manager, { name: 'Beverages' });
      expect(created.status).toBe(201);
      const id = (created.body as Category).id;
      await updateCategory(manager, id, { name: 'Soft Drinks' }).expect(200);
      expect((await setState(manager, id, 'deactivate').expect(200)).body).toMatchObject({
        isActive: false,
      });
      expect((await setState(manager, id, 'activate').expect(200)).body).toMatchObject({
        isActive: true,
      });

      expect(await storedCategory(id)).toMatchObject({ name: 'Soft Drinks', isActive: true });
      expect((await stored(id)).businessId).toBe(owner.business.id);
    });
  });

  describe('validation', () => {
    it.each([
      ['isActive=yes', 'isActive', 'Must be true or false'],
      ['isActive=1', 'isActive', 'Must be true or false'],
      ['isActive=', 'isActive', 'Must not be blank'],
      ['isActive=true&isActive=false', 'isActive', 'Must be a single value'],
      ['search=', 'search', 'Must not be blank'],
      ['search=%20%20', 'search', 'Must not be blank'],
      ['search=%C2%85', 'search', 'Must not be blank'],
      [`search=${'a'.repeat(101)}`, 'search', 'Must be at most 100 characters'],
      ['search=tea&search=milk', 'search', 'Must be text'],
      ['search=tea%00', 'search', 'Must not contain a null character'],
      ['limit=101', 'limit', 'Must be at most 100'],
      ['limit=0', 'limit', 'Must be at least 1'],
      ['limit=ten', 'limit', 'Must be a whole number'],
      ['page=0', 'page', 'Must be at least 1'],
      ['page=1000001', 'page', 'Must be at most 1000000'],
      ['page=', 'page', 'Must not be blank'],
      ['sort=name', 'sort', 'Unknown field'],
      [`businessId=${UNKNOWN_ID}`, 'businessId', 'Unknown field'],
    ])('answers 422 for the list query %s', async (query, field, message) => {
      const owner = await signUpOwner();

      const res = await http()
        .get(`/api/categories?${query}`)
        .set('Authorization', bearer(owner.accessToken))
        .expect(422);

      expect(res.body).toEqual(invalid(field, message));
    });

    it.each([
      'not-a-uuid',
      '0190f1a2-7b3c-0d4e-8f50-123456789abc',
      '00000000-0000-0000-0000-000000000000',
    ])('answers 422 for the id %s on every id route', async (id) => {
      const owner = await signUpOwner();
      const calls = [
        ['get', () => getCategory(owner.accessToken, id)],
        ['patch', () => updateCategory(owner.accessToken, id, { name: 'Snacks' })],
        ['deactivate', () => setState(owner.accessToken, id, 'deactivate')],
        ['activate', () => setState(owner.accessToken, id, 'activate')],
      ] as const;

      for (const [route, call] of calls) {
        const res = await call();
        expect({ route, status: res.status, body: res.body }).toEqual({
          route,
          status: 422,
          body: invalid('id', ID_MESSAGE),
        });
      }
    });

    const REJECTED: [Record<string, unknown>, string, string][] = [
      [{}, 'name', 'Required'],
      [{ name: '' }, 'name', 'Must not be blank'],
      [{ name: '   ' }, 'name', 'Must not be blank'],
      [{ name: '\u0085' }, 'name', 'Must not be blank'],
      [{ name: 'n'.repeat(121) }, 'name', 'Must be at most 120 characters'],
      [{ name: null }, 'name', 'Must be text'],
      [{ name: 7 }, 'name', 'Must be text'],
      [{ name: 'Drinks\u0000' }, 'name', 'Must not contain a null character'],
      [{ name: 'Snacks', isActive: false }, 'isActive', 'Unknown field'],
      [{ name: 'Snacks', businessId: UNKNOWN_ID }, 'businessId', 'Unknown field'],
      [{ name: 'Snacks', id: UNKNOWN_ID }, 'id', 'Unknown field'],
    ];

    it.each(REJECTED)('answers 422 for the create body %j', async (body, field, message) => {
      const owner = await signUpOwner();

      const res = await createCategory(owner.accessToken, body).expect(422);

      expect(res.body).toEqual(invalid(field, message));
      expect((await list(owner.accessToken).expect(200)).body).toEqual(emptyPage);
    });

    it.each(REJECTED)(
      'answers 422 for the update body %j, and changes nothing',
      async (body, field, message) => {
        const owner = await signUpOwner();
        const beverages = await addCategory(owner.accessToken, 'Beverages');
        const before = await stored(beverages.id);

        const res = await updateCategory(owner.accessToken, beverages.id, body).expect(422);

        expect(res.body).toEqual(invalid(field, message));
        expect(await stored(beverages.id)).toEqual(before);
      },
    );
  });

  describe('Swagger', () => {
    interface Content {
      example?: { details?: ErrorDetail[]; code?: string };
      examples?: Record<string, { summary: string; value: { details?: ErrorDetail[] } }>;
    }
    interface Operation {
      tags?: string[];
      summary?: string;
      description?: string;
      parameters?: { name: string; in: string; schema?: Record<string, unknown> }[];
      requestBody?: { content: Record<string, { schema?: { $ref?: string } }> };
      responses: Record<string, { description: string; content: Record<string, Content> }>;
      security?: unknown[];
    }
    interface SchemaObject {
      properties?: Record<string, Record<string, unknown>>;
      required?: string[];
      additionalProperties?: boolean;
    }
    interface Document {
      paths: Record<string, Record<string, Operation>>;
      components: { schemas: Record<string, SchemaObject> };
    }

    async function docs(): Promise<Document> {
      return (await http().get('/api/docs-json').expect(200)).body as Document;
    }

    function bodySchema(doc: Document, operation: Operation | undefined): SchemaObject {
      const ref = operation?.requestBody?.content['application/json']?.schema?.$ref ?? '';
      const schema = doc.components.schemas[ref.replace('#/components/schemas/', '')];
      if (!schema) throw new Error(`No body schema at ${ref}`);
      return schema;
    }

    const exampleDetails = (content: Content | undefined): ErrorDetail[][] =>
      content?.example
        ? [content.example.details ?? []]
        : Object.values(content?.examples ?? {}).map(({ value }) => value.details ?? []);

    it.each([
      ['/api/categories', 'get', ['200', '401', '422', '500'], ''],
      ['/api/categories', 'post', ['201', '401', '403', '409', '422', '500'], 'E_NAME_TAKEN'],
      ['/api/categories/{id}', 'get', ['200', '401', '404', '422', '500'], ''],
      [
        '/api/categories/{id}',
        'patch',
        ['200', '401', '403', '404', '409', '422', '500'],
        'E_NAME_TAKEN',
      ],
      [
        '/api/categories/{id}/deactivate',
        'post',
        ['200', '401', '403', '404', '409', '422', '500'],
        'E_IN_USE',
      ],
      ['/api/categories/{id}/activate', 'post', ['200', '401', '403', '404', '422', '500'], ''],
    ])(
      'documents %s %s with an example for every status',
      async (path, method, statuses, conflict) => {
        const operation = (await docs()).paths[path]?.[method];
        if (!operation) throw new Error(`${method} ${path} is not documented`);

        expect(Object.keys(operation.responses).sort()).toEqual(statuses);
        expect(operation.tags).toEqual(['categories']);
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
            'Only these roles may call it: owner, manager.',
          );
        }
        if (conflict) {
          expect(operation.responses['409']?.content['application/json']?.example?.code).toBe(
            conflict,
          );
        }
        const invalidFields = exampleDetails(
          operation.responses['422']?.content['application/json'],
        ).map((details) => details[0]?.field);
        if (path.includes('{id}')) {
          expect(operation.parameters).toContainEqual(
            expect.objectContaining({ name: 'id', in: 'path', required: true }),
          );
          expect(invalidFields).toContain('id');
        }
        if (method !== 'get' || path.includes('{id}')) {
          expect(invalidFields).not.toContain('limit');
        }
        expect(JSON.stringify(operation)).not.toContain('null');
      },
    );

    it('documents the list filters, the name rule and the in use refusal', async () => {
      const paths = (await docs()).paths;

      const query = paths['/api/categories']?.get?.parameters ?? [];
      expect(query.map(({ name, in: where }) => `${where}:${name}`).sort()).toEqual([
        'query:isActive',
        'query:limit',
        'query:page',
        'query:search',
      ]);
      expect(query.find(({ name }) => name === 'isActive')?.schema).toMatchObject({
        type: 'boolean',
      });
      for (const operation of [
        paths['/api/categories']?.post,
        paths['/api/categories/{id}']?.patch,
      ]) {
        expect(operation?.description).toContain('every run of whitespace');
        expect(operation?.description).toContain('NFC');
      }
      expect(paths['/api/categories/{id}/deactivate']?.post?.description).toContain('409 E_IN_USE');
    });

    it('documents the Category response and strict bodies with the name limit', async () => {
      const doc = await docs();

      expect(Object.keys(doc.components.schemas.Category?.properties ?? {}).sort()).toEqual(
        [...CATEGORY_FIELDS].sort(),
      );

      const create = bodySchema(doc, doc.paths['/api/categories']?.post);
      const update = bodySchema(doc, doc.paths['/api/categories/{id}']?.patch);
      for (const body of [create, update]) {
        expect(body.required).toEqual(['name']);
        expect(body.additionalProperties).toBe(false);
        expect(Object.keys(body.properties ?? {})).toEqual(['name']);
        expect(body.properties?.name).toMatchObject({ type: 'string', maxLength: 120 });
      }
    });
  });
});
