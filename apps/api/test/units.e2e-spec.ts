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
import { products, units } from '../src/database/schema/index.js';
import { DEFAULT_UNITS } from '../src/units/default-units.js';
import type { Unit } from '../src/units/index.js';
import { bearer, FAST_PASSWORD_HASHER, login, registerOwner } from './support/auth.js';
import { useTestApp } from './support/test-app.js';
import { addUser } from './support/users.js';

const UNKNOWN_ID = '0190f1a2-7b3c-7d4e-8f50-123456789abc';
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const ID_MESSAGE = 'Must be a UUID';

// Every new business has these. Plain capitalised words, so any collation sorts them alike.
const DEFAULT_COUNT = DEFAULT_UNITS.length;
const DEFAULT_NAMES: string[] = DEFAULT_UNITS.map(({ name }) => name).sort();
const DEFAULT_ABBREVIATIONS = new Map(
  DEFAULT_UNITS.map(({ name, abbreviation }): [string, string] => [name, abbreviation]),
);

const emailFor = (label: string): string => `units-${label}-${randomUUID()}@example.com`;

function errorBody(code: ErrorCode, details: ErrorDetail[] = []) {
  return { statusCode: ERROR_STATUS[code], code, message: ERROR_MESSAGES[code], details };
}

const invalid = (field: string, message: string) => errorBody('E_VALIDATION', [{ field, message }]);
const emptyPage = { data: [], meta: { page: 1, limit: 20, total: 0 } };

type StateRoute = 'deactivate' | 'activate';

describe('Units (e2e)', () => {
  const ctx = useTestApp({ overrides: [FAST_PASSWORD_HASHER] });
  const http = () => request(ctx.app.getHttpServer());

  const signUpOwner = () => registerOwner(ctx.app, { email: emailFor('owner') });

  async function signInAs(businessId: string, role: 'manager' | 'staff'): Promise<string> {
    const user = await addUser(ctx.app, businessId, { role, email: emailFor(role) });
    return (await login(ctx.app, user.email, user.password)).accessToken;
  }

  const list = (token: string, query: Record<string, string> = {}) =>
    http().get('/api/units').query(query).set('Authorization', bearer(token));
  const getUnit = (token: string, id: string) =>
    http().get(`/api/units/${id}`).set('Authorization', bearer(token));
  const createUnit = (token: string, body: Record<string, unknown>) =>
    http().post('/api/units').set('Authorization', bearer(token)).send(body);
  const updateUnit = (token: string, id: string, body: Record<string, unknown>) =>
    http().patch(`/api/units/${id}`).set('Authorization', bearer(token)).send(body);
  const setState = (token: string, id: string, route: StateRoute) =>
    http().post(`/api/units/${id}/${route}`).set('Authorization', bearer(token));

  const unitsOf = (res: { body: unknown }) => (res.body as Paginated<Unit>).data;
  const namesOf = (res: { body: unknown }) => unitsOf(res).map(({ name }) => name);
  const metaOf = (res: { body: unknown }) => (res.body as Paginated<Unit>).meta;

  async function addUnit(token: string, name: string, abbreviation: string): Promise<Unit> {
    return (await createUnit(token, { name, abbreviation }).expect(201)).body as Unit;
  }

  async function unitNamed(token: string, name: string): Promise<Unit> {
    const found = unitsOf(await list(token, { search: name }).expect(200)).find(
      (unit) => unit.name === name,
    );
    if (!found) throw new Error(`No unit named ${name}`);
    return found;
  }

  async function stored(id: string) {
    const [row] = await ctx.db.select().from(units).where(eq(units.id, id));
    if (!row) throw new Error(`No unit ${id}`);
    return row;
  }

  async function addProduct(businessId: string, unitId: string, isActive = true): Promise<void> {
    await ctx.db.insert(products).values({
      businessId,
      unitId,
      sku: `SKU-${randomUUID()}`,
      name: 'Bottled water',
      sellingPrice: 150,
      isActive,
    });
  }

  async function storedUnit(id: string): Promise<Unit> {
    const row = await stored(id);
    return {
      id: row.id,
      name: row.name,
      abbreviation: row.abbreviation,
      isActive: row.isActive,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  describe('GET /api/units', () => {
    it('answers the default units of a new business, ordered by name, as stored', async () => {
      const owner = await signUpOwner();

      const res = await list(owner.accessToken).expect(200);

      expect(metaOf(res)).toEqual({ page: 1, limit: 20, total: DEFAULT_COUNT });
      expect(namesOf(res)).toEqual(DEFAULT_NAMES);
      for (const unit of unitsOf(res)) {
        expect(unit).toEqual(await storedUnit(unit.id));
        expect(unit).toMatchObject({
          abbreviation: DEFAULT_ABBREVIATIONS.get(unit.name),
          isActive: true,
          createdAt: expect.stringMatching(ISO_DATE_TIME),
        });
        expect((await stored(unit.id)).businessId).toBe(owner.business.id);
      }
    });

    it('sorts a name typed in lowercase among the capitalised ones', async () => {
      const owner = await signUpOwner();
      await addUnit(owner.accessToken, 'jar', 'jr');
      await addUnit(owner.accessToken, 'bottle', 'btl');

      const res = await list(owner.accessToken).expect(200);

      expect(namesOf(res)).toEqual([
        'bottle',
        'Carton',
        'Gram',
        'jar',
        'Kilogram',
        'Litre',
        'Millilitre',
        'Pack',
        'Piece',
      ]);
      expect(metaOf(res).total).toBe(DEFAULT_COUNT + 2);
    });

    it('pages through the list: the first page, the last page and a page past the end', async () => {
      const owner = await signUpOwner();
      const lastPage = Math.ceil(DEFAULT_COUNT / 3);
      const meta = (page: number) => ({ page, limit: 3, total: DEFAULT_COUNT });

      const first = await list(owner.accessToken, { page: '1', limit: '3' }).expect(200);
      expect(namesOf(first)).toEqual(DEFAULT_NAMES.slice(0, 3));
      expect(metaOf(first)).toEqual(meta(1));

      const last = await list(owner.accessToken, { page: `${lastPage}`, limit: '3' }).expect(200);
      expect(namesOf(last)).toEqual(DEFAULT_NAMES.slice((lastPage - 1) * 3));
      expect(metaOf(last)).toEqual(meta(lastPage));

      const past = await list(owner.accessToken, { page: `${lastPage + 1}`, limit: '3' });
      expect(past.status).toBe(200);
      expect(namesOf(past)).toEqual([]);
      expect(metaOf(past)).toEqual(meta(lastPage + 1));
    });

    it('filters by isActive', async () => {
      const owner = await signUpOwner();
      const bottle = await addUnit(owner.accessToken, 'Bottle', 'btl');
      const gram = await unitNamed(owner.accessToken, 'Gram');
      await setState(owner.accessToken, bottle.id, 'deactivate').expect(200);
      await setState(owner.accessToken, gram.id, 'deactivate').expect(200);

      const inactive = await list(owner.accessToken, { isActive: 'false' }).expect(200);
      expect(namesOf(inactive)).toEqual(['Bottle', 'Gram']);
      expect(metaOf(inactive).total).toBe(2);
      expect(unitsOf(inactive).map(({ isActive }) => isActive)).toEqual([false, false]);

      const active = await list(owner.accessToken, { isActive: 'true' }).expect(200);
      expect(namesOf(active)).toEqual(DEFAULT_NAMES.filter((name) => name !== 'Gram'));
      expect(metaOf(active).total).toBe(DEFAULT_COUNT - 1);
      expect(unitsOf(active).every(({ isActive }) => isActive)).toBe(true);
    });

    it('searches part of the name in any case', async () => {
      const owner = await signUpOwner();

      const res = await list(owner.accessToken, { search: '  gRAM ' }).expect(200);

      expect(namesOf(res)).toEqual(['Gram', 'Kilogram']);
      expect(metaOf(res).total).toBe(2);
    });

    it('searches the abbreviation in any case', async () => {
      const owner = await signUpOwner();

      const res = await list(owner.accessToken, { search: 'CTN' }).expect(200);

      expect(namesOf(res)).toEqual(['Carton']);
      expect(metaOf(res).total).toBe(1);
    });

    it('treats %, _ and \\ in the search as plain characters', async () => {
      const owner = await signUpOwner();
      await addUnit(owner.accessToken, 'Bag 50%', 'b50');
      await addUnit(owner.accessToken, 'Bag 500', 'b500');
      await addUnit(owner.accessToken, 'Tin_Can', 'tc');
      await addUnit(owner.accessToken, 'Tin Can', 'tn');
      await addUnit(owner.accessToken, 'Box\\Lid', 'bx');

      const percent = await list(owner.accessToken, { search: '50%' }).expect(200);
      expect(namesOf(percent)).toEqual(['Bag 50%']);
      expect(metaOf(percent).total).toBe(1);
      const underscore = await list(owner.accessToken, { search: '_' }).expect(200);
      expect(namesOf(underscore)).toEqual(['Tin_Can']);
      expect(metaOf(underscore).total).toBe(1);
      const backslash = await list(owner.accessToken, { search: '\\' }).expect(200);
      expect(namesOf(backslash)).toEqual(['Box\\Lid']);
    });

    it.each([
      ['a double space', 'piece  box'],
      ['tabs and a line break', 'PIECE\t\nBOX'],
      ['a decomposed accent', 'cafe\u0301'],
      ['a decomposed accent and a double space', ' cafe\u0301  crate '],
    ])('finds the stored name from a search with %s', async (_label, search) => {
      const owner = await signUpOwner();
      const pieceBox = await addUnit(owner.accessToken, 'Piece Box', 'pbx');
      const cafe = await addUnit(owner.accessToken, 'Caf\u00e9 Crate', 'cc');
      const expected = search.toLowerCase().includes('box') ? pieceBox : cafe;

      const res = await list(owner.accessToken, { search }).expect(200);

      expect(unitsOf(res)).toEqual([expected]);
      expect(metaOf(res).total).toBe(1);
    });

    it('answers 200 with an empty page when nothing matches', async () => {
      const owner = await signUpOwner();

      const res = await list(owner.accessToken, { search: 'zzz' }).expect(200);

      expect(res.body).toEqual(emptyPage);
    });
  });

  describe('POST /api/units', () => {
    it('creates an active unit with trimmed values, and reads it back', async () => {
      const owner = await signUpOwner();

      const res = await createUnit(owner.accessToken, {
        name: '  Bottle ',
        abbreviation: ' btl ',
      }).expect(201);

      const created = res.body as Unit;
      expect(created).toEqual({
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        name: 'Bottle',
        abbreviation: 'btl',
        isActive: true,
        createdAt: expect.stringMatching(ISO_DATE_TIME),
        updatedAt: created.createdAt,
      });
      expect(created).toEqual(await storedUnit(created.id));
      expect((await stored(created.id)).businessId).toBe(owner.business.id);
      expect((await getUnit(owner.accessToken, created.id).expect(200)).body).toEqual(created);
      const all = await list(owner.accessToken).expect(200);
      expect(metaOf(all).total).toBe(DEFAULT_COUNT + 1);
      expect(unitsOf(all)).toContainEqual(created);
    });

    it('stores the name with each run of spaces made one, and reads it back', async () => {
      const owner = await signUpOwner();

      const res = await createUnit(owner.accessToken, {
        name: ' Piece   Box ',
        abbreviation: 'pbx',
      }).expect(201);

      const created = res.body as Unit;
      expect(created).toMatchObject({ name: 'Piece Box', abbreviation: 'pbx' });
      expect(created).toEqual(await storedUnit(created.id));
      expect((await getUnit(owner.accessToken, created.id).expect(200)).body).toEqual(created);
    });

    it('stores a decomposed accent composed, and reads it back', async () => {
      const owner = await signUpOwner();

      const res = await createUnit(owner.accessToken, {
        name: 'Café',
        abbreviation: 'cf',
      }).expect(201);

      const created = res.body as Unit;
      expect(created.name).toBe('Café');
      expect(created).toEqual(await storedUnit(created.id));
      expect((await getUnit(owner.accessToken, created.id).expect(200)).body).toEqual(created);
    });

    it.each([
      [' k \t g ', 'k g'],
      ['k\u0085g', 'k g'],
      ['cafe\u0301', 'caf\u00e9'],
    ])(
      'stores the abbreviation %j as %j, and finds it by that exact phrase',
      async (abbreviation, tidied) => {
        const owner = await signUpOwner();

        const created = await addUnit(owner.accessToken, 'Crate', abbreviation);

        expect(created.abbreviation).toBe(tidied);
        expect(created).toEqual(await storedUnit(created.id));
        const found = await list(owner.accessToken, { search: tidied }).expect(200);
        expect(unitsOf(found)).toEqual([created]);
      },
    );

    it('lets an abbreviation repeat', async () => {
      const owner = await signUpOwner();

      const res = await createUnit(owner.accessToken, { name: 'Pair', abbreviation: 'pc' });

      expect(res.status).toBe(201);
      const created = res.body as Unit;
      expect(created).toMatchObject({ name: 'Pair', abbreviation: 'pc' });
      expect(created).toEqual(await storedUnit(created.id));
      expect((await stored(created.id)).businessId).toBe(owner.business.id);
      const repeated = await list(owner.accessToken, { search: 'pc' }).expect(200);
      expect(unitsOf(repeated).map(({ name, abbreviation }) => [name, abbreviation])).toEqual([
        ['Pair', 'pc'],
        ['Piece', 'pc'],
      ]);
    });

    it('lets two businesses use the same name', async () => {
      const owner = await signUpOwner();
      const other = await signUpOwner();

      const mine = await addUnit(owner.accessToken, 'Bottle', 'btl');
      const theirs = await addUnit(other.accessToken, 'Bottle', 'btl');

      expect((await stored(mine.id)).businessId).toBe(owner.business.id);
      expect((await stored(theirs.id)).businessId).toBe(other.business.id);
    });

    // A unique violation aborts the test transaction, so each 409 is the last request.
    it.each(['pIECE', ' \tPiece \n', '  PIECE  '])(
      'answers 409 E_NAME_TAKEN for %j, the default Piece in another case or spacing',
      async (name) => {
        const owner = await signUpOwner();

        const res = await createUnit(owner.accessToken, { name, abbreviation: 'p' });

        expect(res.status).toBe(409);
        expect(res.body).toEqual(errorBody('E_NAME_TAKEN'));
        expect(res.body.message).toBe('This name is already in use.');
      },
    );

    it('answers 409 E_NAME_TAKEN for a name that differs from another only by inner spacing and case', async () => {
      const owner = await signUpOwner();
      await addUnit(owner.accessToken, 'Piece Box', 'pbx');

      const res = await createUnit(owner.accessToken, {
        name: 'piece \t  BOX',
        abbreviation: 'pb',
      });

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('E_NAME_TAKEN'));
    });

    it.each([
      { order: 'decomposed after composed', taken: 'Café', sent: 'Café' },
      { order: 'composed after decomposed', taken: 'Café', sent: 'Café' },
    ])('answers 409 E_NAME_TAKEN for Café spelled $order', async ({ taken, sent }) => {
      const owner = await signUpOwner();
      await addUnit(owner.accessToken, taken, 'cf');

      const res = await createUnit(owner.accessToken, { name: sent, abbreviation: 'c' });

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('E_NAME_TAKEN'));
    });

    it("answers 409 E_NAME_TAKEN for a deactivated unit's name", async () => {
      const owner = await signUpOwner();
      const bottle = await addUnit(owner.accessToken, 'Bottle', 'btl');
      await setState(owner.accessToken, bottle.id, 'deactivate').expect(200);

      const res = await createUnit(owner.accessToken, { name: 'Bottle', abbreviation: 'b' });

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('E_NAME_TAKEN'));
    });
  });

  describe('GET /api/units/:id', () => {
    it('answers the unit, active or not', async () => {
      const owner = await signUpOwner();
      const gram = await unitNamed(owner.accessToken, 'Gram');

      const active = await getUnit(owner.accessToken, gram.id).expect(200);
      expect(active.body).toEqual(await storedUnit(gram.id));
      expect(active.body).toMatchObject({ name: 'Gram', abbreviation: 'g', isActive: true });

      await setState(owner.accessToken, gram.id, 'deactivate').expect(200);
      const inactive = await getUnit(owner.accessToken, gram.id).expect(200);
      expect(inactive.body).toEqual(await storedUnit(gram.id));
      expect(inactive.body).toMatchObject({ isActive: false });
    });

    it('answers 404 E_NOT_FOUND for an unknown id', async () => {
      const owner = await signUpOwner();

      const res = await getUnit(owner.accessToken, UNKNOWN_ID).expect(404);

      expect(res.body).toEqual(errorBody('E_NOT_FOUND'));
    });
  });

  describe('PATCH /api/units/:id', () => {
    it('changes the name, tidied, and the abbreviation, and reads them back', async () => {
      const owner = await signUpOwner();
      const bottle = await addUnit(owner.accessToken, 'Bottle', 'btl');

      const res = await updateUnit(owner.accessToken, bottle.id, {
        name: ' Glass \t  Bottle ',
        abbreviation: ' g \n b ',
      }).expect(200);

      const updated = res.body as Unit;
      expect(updated).toEqual({
        ...bottle,
        name: 'Glass Bottle',
        abbreviation: 'g b',
        updatedAt: expect.stringMatching(ISO_DATE_TIME),
      });
      expect(updated.updatedAt).not.toBe(bottle.updatedAt);
      expect(updated).toEqual(await storedUnit(bottle.id));
      expect((await getUnit(owner.accessToken, bottle.id).expect(200)).body).toEqual(updated);
    });

    it('changes only what the body names', async () => {
      const owner = await signUpOwner();
      const bottle = await addUnit(owner.accessToken, 'Bottle', 'btl');

      const shortened = await updateUnit(owner.accessToken, bottle.id, { abbreviation: 'bt' });
      expect(shortened.body).toMatchObject({ name: 'Bottle', abbreviation: 'bt' });

      const renamed = await updateUnit(owner.accessToken, bottle.id, { name: 'Flask' });
      expect(renamed.body).toMatchObject({ name: 'Flask', abbreviation: 'bt' });
      expect(await storedUnit(bottle.id)).toEqual(renamed.body);
    });

    it('lets a unit keep its own name or change only its case', async () => {
      const owner = await signUpOwner();
      const piece = await unitNamed(owner.accessToken, 'Piece');

      await updateUnit(owner.accessToken, piece.id, { name: 'Piece' }).expect(200);
      const res = await updateUnit(owner.accessToken, piece.id, { name: 'PIECE' }).expect(200);

      expect(res.body).toMatchObject({ id: piece.id, name: 'PIECE', abbreviation: 'pc' });
      expect((await storedUnit(piece.id)).name).toBe('PIECE');
    });

    it('changes a deactivated unit, which stays deactivated', async () => {
      const owner = await signUpOwner();
      const bottle = await addUnit(owner.accessToken, 'Bottle', 'btl');
      await setState(owner.accessToken, bottle.id, 'deactivate').expect(200);

      const res = await updateUnit(owner.accessToken, bottle.id, { name: 'Old Bottle' });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ name: 'Old Bottle', isActive: false });
      expect(res.body).toEqual(await storedUnit(bottle.id));
      expect((await getUnit(owner.accessToken, bottle.id).expect(200)).body).toEqual(res.body);
    });

    it("answers 409 E_NAME_TAKEN for a rename onto a deactivated unit's name", async () => {
      const owner = await signUpOwner();
      const bottle = await addUnit(owner.accessToken, 'Bottle', 'btl');
      await setState(owner.accessToken, bottle.id, 'deactivate').expect(200);
      const gram = await unitNamed(owner.accessToken, 'Gram');

      const res = await updateUnit(owner.accessToken, gram.id, { name: 'Bottle' });

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('E_NAME_TAKEN'));
    });

    it("answers 409 E_NAME_TAKEN for a rename onto another unit's name, in another case", async () => {
      const owner = await signUpOwner();
      const pack = await unitNamed(owner.accessToken, 'Pack');

      const res = await updateUnit(owner.accessToken, pack.id, { name: 'piece' });

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('E_NAME_TAKEN'));
    });

    it('answers 404 E_NOT_FOUND for an unknown id', async () => {
      const owner = await signUpOwner();

      const res = await updateUnit(owner.accessToken, UNKNOWN_ID, { name: 'Crate' }).expect(404);

      expect(res.body).toEqual(errorBody('E_NOT_FOUND'));
    });
  });

  describe('POST /api/units/:id/deactivate and /activate', () => {
    it('deactivates a unit, which keeps its name and stays in lists and readable with isActive false', async () => {
      const owner = await signUpOwner();
      const gram = await unitNamed(owner.accessToken, 'Gram');

      const res = await setState(owner.accessToken, gram.id, 'deactivate').expect(200);

      expect(res.body).toEqual({
        ...gram,
        isActive: false,
        updatedAt: expect.stringMatching(ISO_DATE_TIME),
      });
      expect(res.body).toEqual(await storedUnit(gram.id));
      const all = await list(owner.accessToken).expect(200);
      expect(metaOf(all).total).toBe(DEFAULT_COUNT);
      expect(unitsOf(all)).toContainEqual(res.body);
      expect((await getUnit(owner.accessToken, gram.id).expect(200)).body).toEqual(res.body);
    });

    it('answers 200 with the unchanged unit when deactivate is repeated', async () => {
      const owner = await signUpOwner();
      const gram = await unitNamed(owner.accessToken, 'Gram');

      const first = await setState(owner.accessToken, gram.id, 'deactivate').expect(200);
      const second = await setState(owner.accessToken, gram.id, 'deactivate').expect(200);

      expect(second.body).toEqual(first.body);
      expect(second.body).toEqual(await storedUnit(gram.id));
    });

    it('activates a deactivated unit again', async () => {
      const owner = await signUpOwner();
      const gram = await unitNamed(owner.accessToken, 'Gram');
      await setState(owner.accessToken, gram.id, 'deactivate').expect(200);

      const res = await setState(owner.accessToken, gram.id, 'activate').expect(200);

      expect(res.body).toMatchObject({ id: gram.id, name: 'Gram', isActive: true });
      expect(res.body).toEqual(await storedUnit(gram.id));
      const active = await list(owner.accessToken, { isActive: 'true' }).expect(200);
      expect(unitsOf(active)).toContainEqual(res.body);
    });

    it('answers 200 with the unchanged unit when activate is called on an active unit', async () => {
      const owner = await signUpOwner();
      const gram = await unitNamed(owner.accessToken, 'Gram');
      const before = await storedUnit(gram.id);

      const first = await setState(owner.accessToken, gram.id, 'activate').expect(200);
      const second = await setState(owner.accessToken, gram.id, 'activate').expect(200);

      expect(first.body).toEqual(before);
      expect(second.body).toEqual(before);
    });

    it.each([
      ['an active', true],
      ['a deactivated', false],
    ])(
      'answers 409 E_IN_USE while %s product uses the unit, and changes nothing',
      async (_label, productActive) => {
        const owner = await signUpOwner();
        const piece = await unitNamed(owner.accessToken, 'Piece');
        await addProduct(owner.business.id, piece.id, productActive);
        const before = await storedUnit(piece.id);

        const res = await setState(owner.accessToken, piece.id, 'deactivate');

        expect(res.status).toBe(409);
        expect(res.body).toEqual(errorBody('E_IN_USE'));
        expect(await storedUnit(piece.id)).toEqual(before);
        expect(before.isActive).toBe(true);
        expect((await getUnit(owner.accessToken, piece.id).expect(200)).body).toEqual(before);
      },
    );

    it('deactivates a unit while products use only other units', async () => {
      const owner = await signUpOwner();
      const piece = await unitNamed(owner.accessToken, 'Piece');
      const gram = await unitNamed(owner.accessToken, 'Gram');
      await addProduct(owner.business.id, piece.id);

      const res = await setState(owner.accessToken, gram.id, 'deactivate').expect(200);

      expect(res.body).toMatchObject({ id: gram.id, isActive: false });
      expect(res.body).toEqual(await storedUnit(gram.id));
    });

    it('answers 200 with the unchanged unit when an already deactivated unit that a product uses is deactivated again', async () => {
      const owner = await signUpOwner();
      const gram = await unitNamed(owner.accessToken, 'Gram');
      const first = await setState(owner.accessToken, gram.id, 'deactivate').expect(200);
      await addProduct(owner.business.id, gram.id);

      const second = await setState(owner.accessToken, gram.id, 'deactivate').expect(200);

      expect(second.body).toEqual(first.body);
      expect(second.body).toEqual(await storedUnit(gram.id));
    });

    it('activates a deactivated unit that a product uses, with no check', async () => {
      const owner = await signUpOwner();
      const gram = await unitNamed(owner.accessToken, 'Gram');
      await setState(owner.accessToken, gram.id, 'deactivate').expect(200);
      await addProduct(owner.business.id, gram.id);

      const res = await setState(owner.accessToken, gram.id, 'activate').expect(200);

      expect(res.body).toMatchObject({ id: gram.id, isActive: true });
      expect(res.body).toEqual(await storedUnit(gram.id));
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
    it('answers 404 for its units on every id route, leaves them out of lists and totals, and changes nothing', async () => {
      const owner = await signUpOwner();
      const stranger = await signUpOwner();
      const theirBottle = await addUnit(stranger.accessToken, 'Bottle', 'btl');
      await setState(stranger.accessToken, theirBottle.id, 'deactivate').expect(200);
      const theirPiece = await unitNamed(stranger.accessToken, 'Piece');
      const theirIds = [theirBottle.id, theirPiece.id];
      const before = [await stored(theirBottle.id), await stored(theirPiece.id)];

      for (const id of theirIds) {
        const calls = [
          ['get', () => getUnit(owner.accessToken, id)],
          ['patch', () => updateUnit(owner.accessToken, id, { name: 'Hijacked' })],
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
      expect(metaOf(all).total).toBe(DEFAULT_COUNT);
      expect(unitsOf(all).filter(({ id }) => theirIds.includes(id))).toEqual([]);
      expect((await list(owner.accessToken, { search: 'bottle' }).expect(200)).body).toEqual(
        emptyPage,
      );
      expect((await list(owner.accessToken, { isActive: 'false' }).expect(200)).body).toEqual(
        emptyPage,
      );
      const pieces = await list(owner.accessToken, { search: 'piece' }).expect(200);
      expect(unitsOf(pieces).map(({ id }) => id)).not.toContain(theirPiece.id);
      expect(metaOf(pieces).total).toBe(1);
      expect([await stored(theirBottle.id), await stored(theirPiece.id)]).toEqual(before);
    });
  });

  describe('access', () => {
    const routes = (id: string) =>
      [
        { method: 'get', path: '/api/units', body: undefined },
        { method: 'post', path: '/api/units', body: { name: 'Nope', abbreviation: 'np' } },
        { method: 'get', path: `/api/units/${id}`, body: undefined },
        { method: 'patch', path: `/api/units/${id}`, body: { name: 'Nope' } },
        { method: 'post', path: `/api/units/${id}/deactivate`, body: undefined },
        { method: 'post', path: `/api/units/${id}/activate`, body: undefined },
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
      const bottle = await addUnit(owner.accessToken, 'Bottle', 'btl');
      const gram = await unitNamed(owner.accessToken, 'Gram');
      await setState(owner.accessToken, bottle.id, 'deactivate').expect(200);
      const before = [await stored(bottle.id), await stored(gram.id)];

      for (const id of [bottle.id, gram.id]) {
        for (const route of writes(id)) {
          const res = await send(route, staff);
          expect({ route: `${route.method} ${route.path}`, status: res.status }).toEqual({
            route: `${route.method} ${route.path}`,
            status: 403,
          });
          expect(res.body).toEqual(errorBody('E_FORBIDDEN'));
        }
      }

      expect([await stored(bottle.id), await stored(gram.id)]).toEqual(before);
      expect(metaOf(await list(owner.accessToken).expect(200)).total).toBe(DEFAULT_COUNT + 1);
    });

    it('lets staff list and get units', async () => {
      const owner = await signUpOwner();
      const staff = await signInAs(owner.business.id, 'staff');

      const all = await list(staff).expect(200);
      expect(namesOf(all)).toEqual(DEFAULT_NAMES);
      const [first] = unitsOf(all);
      if (!first) throw new Error('No unit listed');
      expect((await getUnit(staff, first.id).expect(200)).body).toEqual(first);
    });

    it('lets a manager create, change, deactivate and activate units', async () => {
      const owner = await signUpOwner();
      const manager = await signInAs(owner.business.id, 'manager');

      const created = await createUnit(manager, { name: 'Bottle', abbreviation: 'btl' });
      expect(created.status).toBe(201);
      const id = (created.body as Unit).id;
      await updateUnit(manager, id, { name: 'Flask' }).expect(200);
      expect((await setState(manager, id, 'deactivate').expect(200)).body).toMatchObject({
        isActive: false,
      });
      expect((await setState(manager, id, 'activate').expect(200)).body).toMatchObject({
        isActive: true,
      });

      expect(await storedUnit(id)).toMatchObject({ name: 'Flask', isActive: true });
      expect((await stored(id)).businessId).toBe(owner.business.id);
    });
  });

  describe('validation', () => {
    it.each([
      ['isActive=yes', 'isActive', 'Must be true or false'],
      ['isActive=1', 'isActive', 'Must be true or false'],
      ['isActive=', 'isActive', 'Must not be blank'],
      ['search=%20%20', 'search', 'Must not be blank'],
      ['search=%C2%85', 'search', 'Must not be blank'],
      [`search=${'a'.repeat(101)}`, 'search', 'Must be at most 100 characters'],
      ['search=kg&search=g', 'search', 'Must be text'],
      ['limit=101', 'limit', 'Must be at most 100'],
      ['limit=0', 'limit', 'Must be at least 1'],
      ['page=0', 'page', 'Must be at least 1'],
      ['page=', 'page', 'Must not be blank'],
      ['sort=name', 'sort', 'Unknown field'],
    ])('answers 422 for the list query %s', async (query, field, message) => {
      const owner = await signUpOwner();

      const res = await http()
        .get(`/api/units?${query}`)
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
        ['get', () => getUnit(owner.accessToken, id)],
        ['patch', () => updateUnit(owner.accessToken, id, { name: 'Crate' })],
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

    const validCreate = { name: 'Crate', abbreviation: 'cr' };

    it.each([
      [{ name: '   ' }, 'name', 'Must not be blank'],
      [{ name: 'n'.repeat(51) }, 'name', 'Must be at most 50 characters'],
      [{ abbreviation: '' }, 'abbreviation', 'Must not be blank'],
      [{ abbreviation: '\u0085' }, 'abbreviation', 'Must not be blank'],
      [{ abbreviation: 'a'.repeat(11) }, 'abbreviation', 'Must be at most 10 characters'],
      [{ abbreviation: 'k\u0000g' }, 'abbreviation', 'Must not contain a null character'],
      [{ isActive: false }, 'isActive', 'Unknown field'],
      [{ businessId: UNKNOWN_ID }, 'businessId', 'Unknown field'],
    ])('answers 422 for the create body change %j', async (change, field, message) => {
      const owner = await signUpOwner();

      const res = await createUnit(owner.accessToken, { ...validCreate, ...change }).expect(422);

      expect(res.body).toEqual(invalid(field, message));
      expect(metaOf(await list(owner.accessToken).expect(200)).total).toBe(DEFAULT_COUNT);
    });

    it('answers 422 naming every missing field of the create body', async () => {
      const owner = await signUpOwner();

      const res = await createUnit(owner.accessToken, {}).expect(422);

      expect(res.body).toEqual(
        errorBody('E_VALIDATION', [
          { field: 'name', message: 'Required' },
          { field: 'abbreviation', message: 'Required' },
        ]),
      );
    });

    it.each([
      [{}, '', 'Must include name or abbreviation'],
      [{ name: '' }, 'name', 'Must not be blank'],
      [{ name: 'n'.repeat(51) }, 'name', 'Must be at most 50 characters'],
      [{ abbreviation: '  ' }, 'abbreviation', 'Must not be blank'],
      [{ abbreviation: 'a'.repeat(11) }, 'abbreviation', 'Must be at most 10 characters'],
      [{ name: 'Crate', isActive: false }, 'isActive', 'Unknown field'],
    ])('answers 422 for the update body %j, and changes nothing', async (body, field, message) => {
      const owner = await signUpOwner();
      const gram = await unitNamed(owner.accessToken, 'Gram');
      const before = await stored(gram.id);

      const res = await updateUnit(owner.accessToken, gram.id, body).expect(422);

      expect(res.body).toEqual(invalid(field, message));
      expect(await stored(gram.id)).toEqual(before);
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
      parameters?: { name: string; in: string; schema?: Record<string, unknown> }[];
      responses: Record<string, { description: string; content: Record<string, Content> }>;
      security?: unknown[];
    }

    async function operations(): Promise<Record<string, Record<string, Operation>>> {
      const res = await http().get('/api/docs-json').expect(200);
      return (res.body as { paths: Record<string, Record<string, Operation>> }).paths;
    }

    it.each([
      ['/api/units', 'get', ['200', '401', '422', '500']],
      ['/api/units', 'post', ['201', '401', '403', '409', '422', '500']],
      ['/api/units/{id}', 'get', ['200', '401', '404', '422', '500']],
      ['/api/units/{id}', 'patch', ['200', '401', '403', '404', '409', '422', '500']],
      ['/api/units/{id}/deactivate', 'post', ['200', '401', '403', '404', '409', '422', '500']],
      ['/api/units/{id}/activate', 'post', ['200', '401', '403', '404', '422', '500']],
    ])('documents %s %s with an example for every status', async (path, method, statuses) => {
      const operation = (await operations())[path]?.[method];
      if (!operation) throw new Error(`${method} ${path} is not documented`);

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
          'Only these roles may call it: owner, manager.',
        );
      }
      if (statuses.includes('409')) {
        expect(operation.responses['409']?.content['application/json']?.example).toMatchObject({
          code: path.endsWith('deactivate') ? 'E_IN_USE' : 'E_NAME_TAKEN',
        });
      }
      if (path.includes('{id}')) {
        expect(operation.parameters).toContainEqual(
          expect.objectContaining({ name: 'id', in: 'path', required: true }),
        );
      }
      expect(JSON.stringify(operation)).not.toContain('null');
    });

    it('describes the whole name rule and the in use refusal', async () => {
      const paths = await operations();

      for (const operation of [paths['/api/units']?.post, paths['/api/units/{id}']?.patch]) {
        expect(operation?.description).toContain('every run of whitespace');
        expect(operation?.description).toContain('NFC');
      }
      expect(paths['/api/units/{id}/deactivate']?.post?.description).toContain('409 E_IN_USE');
    });

    it('documents the list filters and the 422 examples of PATCH', async () => {
      const paths = await operations();

      const query = paths['/api/units']?.get?.parameters ?? [];
      expect(query.map(({ name, in: where }) => `${where}:${name}`)).toEqual([
        'query:page',
        'query:limit',
        'query:isActive',
        'query:search',
      ]);
      expect(query.find(({ name }) => name === 'isActive')?.schema).toMatchObject({
        type: 'boolean',
      });

      const content =
        paths['/api/units/{id}']?.patch?.responses['422']?.content['application/json'];
      expect(
        Object.entries(content?.examples ?? {}).map(([name, { summary }]) => [name, summary]),
      ).toEqual([
        ['E_VALIDATION_name', 'name: Must not be blank'],
        ['E_VALIDATION', 'Must include name or abbreviation'],
        ['E_VALIDATION_id', `id: ${ID_MESSAGE}`],
      ]);
    });
  });
});
