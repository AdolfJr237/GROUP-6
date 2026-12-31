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
import { suppliers } from '../src/database/schema/index.js';
import type { Supplier } from '../src/suppliers/index.js';
import { bearer, FAST_PASSWORD_HASHER, login, registerOwner } from './support/auth.js';
import { useTestApp } from './support/test-app.js';
import { addUser } from './support/users.js';

const UNKNOWN_ID = '0190f1a2-7b3c-7d4e-8f50-123456789abc';
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const ID_MESSAGE = 'Must be a UUID';
const PHONE_MESSAGE = 'Must contain only digits, spaces and + ( ) -';
const PHONE_DIGIT_MESSAGE = 'Must contain at least one digit';
const EMAIL_MESSAGE = 'Must be an email address';
const EMPTY_UPDATE_MESSAGE = 'Must include at least one field';
const SUPPLIER_FIELDS = [
  'id',
  'name',
  'contactName',
  'phone',
  'email',
  'address',
  'leadTimeDays',
  'notes',
  'isActive',
  'createdAt',
  'updatedAt',
];
const BODY_FIELDS = ['name', 'contactName', 'phone', 'email', 'address', 'leadTimeDays', 'notes'];

const DEFAULTS = { contactName: '', phone: '', email: '', address: '', leadTimeDays: 7, notes: '' };

const FULL_BODY = {
  name: ' Acme   Foods ',
  contactName: ' Ada Obi ',
  phone: ' +234 (801) 555-0100 ',
  email: ' Orders@Acme.EXAMPLE ',
  address: ' 12 Marina Road, Lagos ',
  leadTimeDays: 14,
  notes: ' Delivers on Mondays. ',
};
const FULL_STORED = {
  name: 'Acme Foods',
  contactName: 'Ada Obi',
  phone: '+234 (801) 555-0100',
  email: 'orders@acme.example',
  address: '12 Marina Road, Lagos',
  leadTimeDays: 14,
  notes: 'Delivers on Mondays.',
};

const emailFor = (label: string): string => `suppliers-${label}-${randomUUID()}@example.com`;

function errorBody(code: ErrorCode, details: ErrorDetail[] = []) {
  return { statusCode: ERROR_STATUS[code], code, message: ERROR_MESSAGES[code], details };
}

const invalid = (field: string, message: string) => errorBody('E_VALIDATION', [{ field, message }]);
const emptyPage = { data: [], meta: { page: 1, limit: 20, total: 0 } };

type StateRoute = 'deactivate' | 'activate';

describe('Suppliers (e2e)', () => {
  const ctx = useTestApp({ overrides: [FAST_PASSWORD_HASHER] });
  const http = () => request(ctx.app.getHttpServer());

  const signUpOwner = () => registerOwner(ctx.app, { email: emailFor('owner') });

  async function signInAs(businessId: string, role: 'manager' | 'staff'): Promise<string> {
    const user = await addUser(ctx.app, businessId, { role, email: emailFor(role) });
    return (await login(ctx.app, user.email, user.password)).accessToken;
  }

  const list = (token: string, query: Record<string, string> = {}) =>
    http().get('/api/suppliers').query(query).set('Authorization', bearer(token));
  const getSupplier = (token: string, id: string) =>
    http().get(`/api/suppliers/${id}`).set('Authorization', bearer(token));
  const createSupplier = (token: string, body: Record<string, unknown>) =>
    http().post('/api/suppliers').set('Authorization', bearer(token)).send(body);
  const updateSupplier = (token: string, id: string, body: Record<string, unknown>) =>
    http().patch(`/api/suppliers/${id}`).set('Authorization', bearer(token)).send(body);
  const setState = (token: string, id: string, route: StateRoute) =>
    http().post(`/api/suppliers/${id}/${route}`).set('Authorization', bearer(token));

  const suppliersOf = (res: { body: unknown }) => (res.body as Paginated<Supplier>).data;
  const namesOf = (res: { body: unknown }) => suppliersOf(res).map(({ name }) => name);
  const metaOf = (res: { body: unknown }) => (res.body as Paginated<Supplier>).meta;

  async function addSupplier(
    token: string,
    name: string,
    fields: Record<string, unknown> = {},
  ): Promise<Supplier> {
    return (await createSupplier(token, { name, ...fields }).expect(201)).body as Supplier;
  }

  async function stored(id: string) {
    const [row] = await ctx.db.select().from(suppliers).where(eq(suppliers.id, id));
    if (!row) throw new Error(`No supplier ${id}`);
    return row;
  }

  async function storedSupplier(id: string): Promise<Supplier> {
    const row = await stored(id);
    return {
      id: row.id,
      name: row.name,
      contactName: row.contactName,
      phone: row.phone,
      email: row.email,
      address: row.address,
      leadTimeDays: row.leadTimeDays,
      notes: row.notes,
      isActive: row.isActive,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  describe('GET /api/suppliers', () => {
    it('answers 200 with an empty page for a business with no suppliers', async () => {
      const owner = await signUpOwner();

      const res = await list(owner.accessToken).expect(200);

      expect(res.body).toEqual(emptyPage);
    });

    it('answers every supplier of the business, ordered by name ignoring case, as stored', async () => {
      const owner = await signUpOwner();
      await addSupplier(owner.accessToken, 'delta Foods');
      await addSupplier(owner.accessToken, 'Bravo Supplies', { leadTimeDays: 3 });
      await addSupplier(owner.accessToken, 'alpha Traders');
      await addSupplier(owner.accessToken, 'Charlie Goods', { email: 'sales@charlie.example' });

      const res = await list(owner.accessToken).expect(200);

      expect(metaOf(res)).toEqual({ page: 1, limit: 20, total: 4 });
      expect(namesOf(res)).toEqual([
        'alpha Traders',
        'Bravo Supplies',
        'Charlie Goods',
        'delta Foods',
      ]);
      for (const supplier of suppliersOf(res)) {
        expect(supplier).toEqual(await storedSupplier(supplier.id));
        expect((await stored(supplier.id)).businessId).toBe(owner.business.id);
      }
      expect(suppliersOf(res)[1]).toMatchObject({ leadTimeDays: 3, email: '' });
      expect(suppliersOf(res)[2]).toMatchObject({
        leadTimeDays: 7,
        email: 'sales@charlie.example',
      });
    });

    it('pages through the list: the first page, the last page and a page past the end', async () => {
      const owner = await signUpOwner();
      const names = ['Supplier A', 'Supplier B', 'Supplier C', 'Supplier D', 'Supplier E'];
      for (const name of [...names].reverse()) await addSupplier(owner.accessToken, name);
      const meta = (page: number) => ({ page, limit: 2, total: names.length });

      const first = await list(owner.accessToken, { page: '1', limit: '2' }).expect(200);
      expect(namesOf(first)).toEqual(names.slice(0, 2));
      expect(metaOf(first)).toEqual(meta(1));

      const last = await list(owner.accessToken, { page: '3', limit: '2' }).expect(200);
      expect(namesOf(last)).toEqual(['Supplier E']);
      expect(metaOf(last)).toEqual(meta(3));

      const past = await list(owner.accessToken, { page: '4', limit: '2' });
      expect(past.status).toBe(200);
      expect(namesOf(past)).toEqual([]);
      expect(metaOf(past)).toEqual(meta(4));
    });

    it('filters by isActive', async () => {
      const owner = await signUpOwner();
      const acme = await addSupplier(owner.accessToken, 'Acme Foods');
      await addSupplier(owner.accessToken, 'Bolu Farms');
      const chidi = await addSupplier(owner.accessToken, 'Chidi Stores');
      await setState(owner.accessToken, acme.id, 'deactivate').expect(200);
      await setState(owner.accessToken, chidi.id, 'deactivate').expect(200);

      const inactive = await list(owner.accessToken, { isActive: 'false' }).expect(200);
      expect(namesOf(inactive)).toEqual(['Acme Foods', 'Chidi Stores']);
      expect(metaOf(inactive).total).toBe(2);
      expect(suppliersOf(inactive).map(({ isActive }) => isActive)).toEqual([false, false]);

      const active = await list(owner.accessToken, { isActive: 'true' }).expect(200);
      expect(namesOf(active)).toEqual(['Bolu Farms']);
      expect(metaOf(active).total).toBe(1);
      expect(suppliersOf(active)[0]?.isActive).toBe(true);
    });

    it('searches part of the name in any case', async () => {
      const owner = await signUpOwner();
      await addSupplier(owner.accessToken, 'Acme Foods');
      await addSupplier(owner.accessToken, 'Bolu Farms');
      await addSupplier(owner.accessToken, 'Foodies Hub');

      const res = await list(owner.accessToken, { search: '  fOOD ' }).expect(200);

      expect(namesOf(res)).toEqual(['Acme Foods', 'Foodies Hub']);
      expect(metaOf(res).total).toBe(2);
    });

    it('searches part of the contact name in any case', async () => {
      const owner = await signUpOwner();
      await addSupplier(owner.accessToken, 'Acme Foods', { contactName: 'Ada Obi' });
      await addSupplier(owner.accessToken, 'Bolu Farms', { contactName: 'Chidi Okeke' });

      const res = await list(owner.accessToken, { search: 'OBI' }).expect(200);

      expect(namesOf(res)).toEqual(['Acme Foods']);
      expect(metaOf(res).total).toBe(1);
    });

    it('searches part of the email in any case', async () => {
      const owner = await signUpOwner();
      await addSupplier(owner.accessToken, 'Acme Foods', { email: 'orders@acme.example' });
      await addSupplier(owner.accessToken, 'Bolu Farms', { email: 'sales@greenfield.example' });

      const res = await list(owner.accessToken, { search: 'GreenField' }).expect(200);

      expect(namesOf(res)).toEqual(['Bolu Farms']);
      expect(metaOf(res).total).toBe(1);
    });

    it('does not search the phone, address or notes', async () => {
      const owner = await signUpOwner();
      await addSupplier(owner.accessToken, 'Acme Foods', {
        phone: '0801 555 0100',
        address: '4 Zebra Street',
        notes: 'Ask for Quincy',
      });

      for (const search of ['555', 'zebra', 'quincy']) {
        const res = await list(owner.accessToken, { search }).expect(200);
        expect({ search, body: res.body }).toEqual({ search, body: emptyPage });
      }
    });

    it.each([
      ['a double space', 'acme  foods'],
      ['tabs and a line break', 'ACME\t\nFOODS'],
      ['a decomposed accent', 'cafe\u0301'],
      ['a decomposed accent and a double space', ' cafe\u0301  supplies '],
    ])('finds the stored name from a search with %s', async (_label, search) => {
      const owner = await signUpOwner();
      const acme = await addSupplier(owner.accessToken, 'Acme Foods');
      const cafe = await addSupplier(owner.accessToken, 'Caf\u00e9 Supplies');
      const expected = search.toLowerCase().includes('acme') ? acme : cafe;

      const res = await list(owner.accessToken, { search }).expect(200);

      expect(suppliersOf(res)).toEqual([expected]);
      expect(metaOf(res).total).toBe(1);
    });

    it('treats %, _ and \\ in the search as plain characters', async () => {
      const owner = await signUpOwner();
      await addSupplier(owner.accessToken, 'Bag 50%');
      await addSupplier(owner.accessToken, 'Bag 500');
      await addSupplier(owner.accessToken, 'Tin_Can');
      await addSupplier(owner.accessToken, 'Tin Can');
      await addSupplier(owner.accessToken, 'Box\\Lid');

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
  });

  describe('POST /api/suppliers', () => {
    it('creates an active supplier from only a name, with "" text and 7 lead time days, and reads it back', async () => {
      const owner = await signUpOwner();

      const res = await createSupplier(owner.accessToken, { name: 'Acme Foods' }).expect(201);

      const created = res.body as Supplier;
      expect(created).toEqual({
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        name: 'Acme Foods',
        ...DEFAULTS,
        isActive: true,
        createdAt: expect.stringMatching(ISO_DATE_TIME),
        updatedAt: created.createdAt,
      });
      expect(Object.keys(created).sort()).toEqual([...SUPPLIER_FIELDS].sort());
      expect(created).toEqual(await storedSupplier(created.id));
      expect((await stored(created.id)).businessId).toBe(owner.business.id);
      expect((await getSupplier(owner.accessToken, created.id).expect(200)).body).toEqual(created);
      const all = await list(owner.accessToken).expect(200);
      expect(metaOf(all).total).toBe(1);
      expect(suppliersOf(all)).toEqual([created]);
    });

    it('creates a supplier with every field, trimmed and the email lowercased, and reads it back', async () => {
      const owner = await signUpOwner();

      const res = await createSupplier(owner.accessToken, FULL_BODY).expect(201);

      const created = res.body as Supplier;
      expect(created).toEqual({
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        ...FULL_STORED,
        isActive: true,
        createdAt: expect.stringMatching(ISO_DATE_TIME),
        updatedAt: created.createdAt,
      });
      expect(created).toEqual(await storedSupplier(created.id));
      expect((await getSupplier(owner.accessToken, created.id).expect(200)).body).toEqual(created);
      expect(suppliersOf(await list(owner.accessToken).expect(200))).toEqual([created]);
    });

    it.each([
      [' Acme   Foods ', 'Acme Foods'],
      ['Acme\t\n Foods', 'Acme Foods'],
      ['Acme\u0085Foods', 'Acme Foods'],
      ['Café Mix', 'Café Mix'],
    ])('stores the name %j as %j, and reads it back', async (name, tidied) => {
      const owner = await signUpOwner();

      const res = await createSupplier(owner.accessToken, { name }).expect(201);

      const created = res.body as Supplier;
      expect(created.name).toBe(tidied);
      expect(created).toEqual(await storedSupplier(created.id));
      expect((await getSupplier(owner.accessToken, created.id).expect(200)).body).toEqual(created);
    });

    it.each([
      [' Ada \t  Obi ', 'Ada Obi'],
      ['Ada\u0085Obi', 'Ada Obi'],
      ['Ade\u0301 Obi', 'Ad\u00e9 Obi'],
    ])(
      'stores the contact name %j as %j, and finds it by that exact phrase',
      async (contactName, tidied) => {
        const owner = await signUpOwner();

        const created = await addSupplier(owner.accessToken, 'Acme Foods', { contactName });

        expect(created.contactName).toBe(tidied);
        expect(created).toEqual(await storedSupplier(created.id));
        const found = await list(owner.accessToken, { search: tidied }).expect(200);
        expect(suppliersOf(found)).toEqual([created]);
      },
    );

    it('accepts every field at its limit, and reads it back', async () => {
      const owner = await signUpOwner();
      const longest = {
        name: 'n'.repeat(120),
        contactName: 'c'.repeat(120),
        phone: '1'.repeat(30),
        email: `${'a'.repeat(242)}@example.com`,
        address: 'a'.repeat(500),
        leadTimeDays: 365,
        notes: 'n'.repeat(1000),
      };

      const res = await createSupplier(owner.accessToken, longest).expect(201);
      expect(res.body).toMatchObject(longest);
      expect(res.body).toEqual(await storedSupplier((res.body as Supplier).id));

      const sameDay = await addSupplier(owner.accessToken, 'Same Day Supplies', {
        leadTimeDays: 0,
      });
      expect(sameDay.leadTimeDays).toBe(0);
      expect(await storedSupplier(sameDay.id)).toEqual(sameDay);
    });

    it('stores optional text that is empty or only spaces as ""', async () => {
      const owner = await signUpOwner();

      const res = await createSupplier(owner.accessToken, {
        name: 'Acme Foods',
        contactName: '   ',
        phone: ' ',
        email: '',
        address: '\t',
        notes: '\n ',
      }).expect(201);

      expect(res.body).toMatchObject({ name: 'Acme Foods', ...DEFAULTS });
      expect(res.body).toEqual(await storedSupplier((res.body as Supplier).id));
    });

    it('stores a phone with at least one digit among the other characters', async () => {
      const owner = await signUpOwner();

      const res = await createSupplier(owner.accessToken, {
        name: 'Acme Foods',
        phone: ' (0) ',
      }).expect(201);

      expect((res.body as Supplier).phone).toBe('(0)');
      expect(res.body).toEqual(await storedSupplier((res.body as Supplier).id));
    });

    it('lets two suppliers share an email', async () => {
      const owner = await signUpOwner();

      const acme = await addSupplier(owner.accessToken, 'Acme Foods', {
        email: 'sales@shared.example',
      });
      const bolu = await addSupplier(owner.accessToken, 'Bolu Farms', {
        email: 'SALES@Shared.example',
      });

      expect([acme.email, bolu.email]).toEqual(['sales@shared.example', 'sales@shared.example']);
      expect((await storedSupplier(bolu.id)).email).toBe('sales@shared.example');
    });

    it('lets two businesses use the same name', async () => {
      const owner = await signUpOwner();
      const other = await signUpOwner();

      const mine = await addSupplier(owner.accessToken, 'Acme Foods');
      const theirs = await addSupplier(other.accessToken, 'acme foods');

      expect((await stored(mine.id)).businessId).toBe(owner.business.id);
      expect((await stored(theirs.id)).businessId).toBe(other.business.id);
    });

    // A unique violation aborts the test transaction, so each 409 is the last request.
    it.each(['acme foods', ' ACME   Foods ', 'Acme\tFOODS'])(
      'answers 409 E_NAME_TAKEN for %j once Acme Foods exists',
      async (name) => {
        const owner = await signUpOwner();
        await addSupplier(owner.accessToken, 'Acme Foods');

        const res = await createSupplier(owner.accessToken, { name });

        expect(res.status).toBe(409);
        expect(res.body).toEqual(errorBody('E_NAME_TAKEN'));
      },
    );

    it("answers 409 E_NAME_TAKEN for a deactivated supplier's name", async () => {
      const owner = await signUpOwner();
      const acme = await addSupplier(owner.accessToken, 'Acme Foods');
      await setState(owner.accessToken, acme.id, 'deactivate').expect(200);

      const res = await createSupplier(owner.accessToken, { name: 'Acme Foods' });

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('E_NAME_TAKEN'));
    });
  });

  describe('GET /api/suppliers/:id', () => {
    it('answers the supplier, active or not', async () => {
      const owner = await signUpOwner();
      const acme = (await createSupplier(owner.accessToken, FULL_BODY).expect(201))
        .body as Supplier;

      const active = await getSupplier(owner.accessToken, acme.id).expect(200);
      expect(active.body).toEqual(await storedSupplier(acme.id));
      expect(active.body).toEqual({ ...acme, ...FULL_STORED, isActive: true });

      await setState(owner.accessToken, acme.id, 'deactivate').expect(200);
      const inactive = await getSupplier(owner.accessToken, acme.id).expect(200);
      expect(inactive.body).toEqual(await storedSupplier(acme.id));
      expect(inactive.body).toMatchObject({ ...FULL_STORED, isActive: false });
    });

    it('answers the supplier for its id in capitals', async () => {
      const owner = await signUpOwner();
      const acme = await addSupplier(owner.accessToken, 'Acme Foods');

      const res = await getSupplier(owner.accessToken, acme.id.toUpperCase()).expect(200);

      expect(res.body).toEqual(acme);
    });

    it('answers 404 E_NOT_FOUND for an unknown id', async () => {
      const owner = await signUpOwner();

      const res = await getSupplier(owner.accessToken, UNKNOWN_ID).expect(404);

      expect(res.body).toEqual(errorBody('E_NOT_FOUND'));
    });
  });

  describe('PATCH /api/suppliers/:id', () => {
    it('changes every field, tidied, and reads them back', async () => {
      const owner = await signUpOwner();
      const acme = await addSupplier(owner.accessToken, 'Acme Foods');

      const res = await updateSupplier(owner.accessToken, acme.id, {
        ...FULL_BODY,
        name: ' Acme \t Fresh  Foods ',
      }).expect(200);

      const updated = res.body as Supplier;
      expect(updated).toEqual({
        ...acme,
        ...FULL_STORED,
        name: 'Acme Fresh Foods',
        updatedAt: expect.stringMatching(ISO_DATE_TIME),
      });
      expect(updated.updatedAt).not.toBe(acme.updatedAt);
      expect(updated).toEqual(await storedSupplier(acme.id));
      expect((await getSupplier(owner.accessToken, acme.id).expect(200)).body).toEqual(updated);
    });

    it('changes only what the body names', async () => {
      const owner = await signUpOwner();
      const acme = (await createSupplier(owner.accessToken, FULL_BODY).expect(201))
        .body as Supplier;
      const changed = (fields: Partial<Supplier>) => ({
        ...acme,
        ...fields,
        updatedAt: expect.stringMatching(ISO_DATE_TIME),
      });

      const sameDay = await updateSupplier(owner.accessToken, acme.id, { leadTimeDays: 0 });
      expect(sameDay.status).toBe(200);
      expect(sameDay.body).toEqual(changed({ leadTimeDays: 0 }));

      const emailed = await updateSupplier(owner.accessToken, acme.id, {
        email: ' Buyer@Acme.EXAMPLE ',
      });
      expect(emailed.status).toBe(200);
      expect(emailed.body).toEqual(changed({ leadTimeDays: 0, email: 'buyer@acme.example' }));
      expect(await storedSupplier(acme.id)).toEqual(emailed.body);
    });

    it('tidies a changed contact name, and reads it back', async () => {
      const owner = await signUpOwner();
      const acme = await addSupplier(owner.accessToken, 'Acme Foods', { contactName: 'Ada Obi' });

      const res = await updateSupplier(owner.accessToken, acme.id, {
        contactName: ' Bola \n\t Ade\u0085',
      }).expect(200);

      expect(res.body).toEqual({
        ...acme,
        contactName: 'Bola Ade',
        updatedAt: expect.stringMatching(ISO_DATE_TIME),
      });
      expect(res.body).toEqual(await storedSupplier(acme.id));
    });

    it('clears every optional text field sent as "", and reads it back', async () => {
      const owner = await signUpOwner();
      const acme = (await createSupplier(owner.accessToken, FULL_BODY).expect(201))
        .body as Supplier;

      const res = await updateSupplier(owner.accessToken, acme.id, {
        contactName: '',
        phone: '',
        email: '',
        address: '',
        notes: '',
      }).expect(200);

      expect(res.body).toEqual({
        ...acme,
        contactName: '',
        phone: '',
        email: '',
        address: '',
        notes: '',
        updatedAt: expect.stringMatching(ISO_DATE_TIME),
      });
      expect(res.body).toMatchObject({ name: 'Acme Foods', leadTimeDays: 14 });
      expect(res.body).toEqual(await storedSupplier(acme.id));
      expect((await getSupplier(owner.accessToken, acme.id).expect(200)).body).toEqual(res.body);
    });

    it('lets a supplier keep its own name or change only its case', async () => {
      const owner = await signUpOwner();
      const acme = await addSupplier(owner.accessToken, 'Acme Foods');

      await updateSupplier(owner.accessToken, acme.id, { name: 'Acme Foods' }).expect(200);
      const res = await updateSupplier(owner.accessToken, acme.id, { name: 'ACME foods' }).expect(
        200,
      );

      expect(res.body).toMatchObject({ id: acme.id, name: 'ACME foods' });
      expect((await storedSupplier(acme.id)).name).toBe('ACME foods');
    });

    it('changes a deactivated supplier, which stays deactivated', async () => {
      const owner = await signUpOwner();
      const acme = await addSupplier(owner.accessToken, 'Acme Foods');
      await setState(owner.accessToken, acme.id, 'deactivate').expect(200);

      const res = await updateSupplier(owner.accessToken, acme.id, { leadTimeDays: 21 });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ leadTimeDays: 21, isActive: false });
      expect(res.body).toEqual(await storedSupplier(acme.id));
      expect((await getSupplier(owner.accessToken, acme.id).expect(200)).body).toEqual(res.body);
    });

    it("answers 409 E_NAME_TAKEN for a rename onto another supplier's name, in another case", async () => {
      const owner = await signUpOwner();
      await addSupplier(owner.accessToken, 'Acme Foods');
      const bolu = await addSupplier(owner.accessToken, 'Bolu Farms');

      const res = await updateSupplier(owner.accessToken, bolu.id, { name: ' acme  FOODS' });

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('E_NAME_TAKEN'));
    });

    it("answers 409 E_NAME_TAKEN for a rename onto a deactivated supplier's name", async () => {
      const owner = await signUpOwner();
      const acme = await addSupplier(owner.accessToken, 'Acme Foods');
      await setState(owner.accessToken, acme.id, 'deactivate').expect(200);
      const bolu = await addSupplier(owner.accessToken, 'Bolu Farms');

      const res = await updateSupplier(owner.accessToken, bolu.id, { name: 'Acme Foods' });

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('E_NAME_TAKEN'));
    });

    it('answers 404 E_NOT_FOUND for an unknown id', async () => {
      const owner = await signUpOwner();

      const res = await updateSupplier(owner.accessToken, UNKNOWN_ID, { name: 'Crate Co' }).expect(
        404,
      );

      expect(res.body).toEqual(errorBody('E_NOT_FOUND'));
    });
  });

  describe('POST /api/suppliers/:id/deactivate and /activate', () => {
    it('deactivates a supplier, which keeps its name and stays in lists and readable with isActive false', async () => {
      const owner = await signUpOwner();
      const acme = (await createSupplier(owner.accessToken, FULL_BODY).expect(201))
        .body as Supplier;

      const res = await setState(owner.accessToken, acme.id, 'deactivate').expect(200);

      expect(res.body).toEqual({
        ...acme,
        isActive: false,
        updatedAt: expect.stringMatching(ISO_DATE_TIME),
      });
      expect(res.body).toEqual(await storedSupplier(acme.id));
      const all = await list(owner.accessToken).expect(200);
      expect(metaOf(all).total).toBe(1);
      expect(suppliersOf(all)).toEqual([res.body]);
      expect((await getSupplier(owner.accessToken, acme.id).expect(200)).body).toEqual(res.body);
    });

    it('answers 200 with the unchanged supplier when deactivate is repeated', async () => {
      const owner = await signUpOwner();
      const acme = await addSupplier(owner.accessToken, 'Acme Foods');

      const first = await setState(owner.accessToken, acme.id, 'deactivate').expect(200);
      const second = await setState(owner.accessToken, acme.id, 'deactivate').expect(200);

      expect(second.body).toEqual(first.body);
      expect(second.body).toEqual(await storedSupplier(acme.id));
    });

    it('activates a deactivated supplier again', async () => {
      const owner = await signUpOwner();
      const acme = await addSupplier(owner.accessToken, 'Acme Foods');
      await setState(owner.accessToken, acme.id, 'deactivate').expect(200);

      const res = await setState(owner.accessToken, acme.id, 'activate').expect(200);

      expect(res.body).toEqual({
        ...acme,
        isActive: true,
        updatedAt: expect.stringMatching(ISO_DATE_TIME),
      });
      expect(res.body).toEqual(await storedSupplier(acme.id));
      const active = await list(owner.accessToken, { isActive: 'true' }).expect(200);
      expect(suppliersOf(active)).toEqual([res.body]);
    });

    it('answers 200 with the unchanged supplier when activate is called on an active supplier', async () => {
      const owner = await signUpOwner();
      const acme = await addSupplier(owner.accessToken, 'Acme Foods');
      const before = await storedSupplier(acme.id);

      const first = await setState(owner.accessToken, acme.id, 'activate').expect(200);
      const second = await setState(owner.accessToken, acme.id, 'activate').expect(200);

      expect(first.body).toEqual(before);
      expect(second.body).toEqual(before);
      expect(await storedSupplier(acme.id)).toEqual(before);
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
    it('answers 404 for its suppliers on every id route, leaves them out of lists, totals, search and filters, and changes nothing', async () => {
      const owner = await signUpOwner();
      const stranger = await signUpOwner();
      const mine = await addSupplier(owner.accessToken, 'Bolu Farms');
      const theirAcme = await addSupplier(stranger.accessToken, 'Acme Foods', {
        contactName: 'Ada Obi',
        email: 'orders@acme.example',
      });
      await setState(stranger.accessToken, theirAcme.id, 'deactivate').expect(200);
      const theirBolu = await addSupplier(stranger.accessToken, 'Bolu Farms');
      const theirIds = [theirAcme.id, theirBolu.id];
      const before = [await stored(theirAcme.id), await stored(theirBolu.id)];

      for (const id of theirIds) {
        const calls = [
          ['get', () => getSupplier(owner.accessToken, id)],
          ['patch', () => updateSupplier(owner.accessToken, id, { name: 'Hijacked' })],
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
      expect(suppliersOf(all)).toEqual([await storedSupplier(mine.id)]);
      expect(metaOf(all).total).toBe(1);
      const queries: Record<string, string>[] = [
        { search: 'acme' },
        { search: 'ada' },
        { search: 'orders@' },
        { isActive: 'false' },
      ];
      for (const query of queries) {
        const res = await list(owner.accessToken, query).expect(200);
        expect({ query, body: res.body }).toEqual({ query, body: emptyPage });
      }
      const bolus = await list(owner.accessToken, { search: 'bolu' }).expect(200);
      expect(suppliersOf(bolus).map(({ id }) => id)).toEqual([mine.id]);
      expect(metaOf(bolus).total).toBe(1);
      expect([await stored(theirAcme.id), await stored(theirBolu.id)]).toEqual(before);
    });
  });

  describe('access', () => {
    const routes = (id: string) =>
      [
        { method: 'get', path: '/api/suppliers', body: undefined },
        { method: 'post', path: '/api/suppliers', body: { name: 'Nope Supplies' } },
        { method: 'get', path: `/api/suppliers/${id}`, body: undefined },
        { method: 'patch', path: `/api/suppliers/${id}`, body: { name: 'Nope Supplies' } },
        { method: 'post', path: `/api/suppliers/${id}/deactivate`, body: undefined },
        { method: 'post', path: `/api/suppliers/${id}/activate`, body: undefined },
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
      const acme = await addSupplier(owner.accessToken, 'Acme Foods');
      const bolu = await addSupplier(owner.accessToken, 'Bolu Farms');
      await setState(owner.accessToken, acme.id, 'deactivate').expect(200);
      const before = [await stored(acme.id), await stored(bolu.id)];

      for (const id of [acme.id, bolu.id]) {
        for (const route of writes(id)) {
          const res = await send(route, staff);
          expect({ route: `${route.method} ${route.path}`, status: res.status }).toEqual({
            route: `${route.method} ${route.path}`,
            status: 403,
          });
          expect(res.body).toEqual(errorBody('E_FORBIDDEN'));
        }
      }

      expect([await stored(acme.id), await stored(bolu.id)]).toEqual(before);
      expect(metaOf(await list(owner.accessToken).expect(200)).total).toBe(2);
    });

    it('lets staff list and get suppliers', async () => {
      const owner = await signUpOwner();
      const staff = await signInAs(owner.business.id, 'staff');
      const acme = (await createSupplier(owner.accessToken, FULL_BODY).expect(201))
        .body as Supplier;

      const all = await list(staff).expect(200);
      expect(all.body).toEqual({ data: [acme], meta: { page: 1, limit: 20, total: 1 } });
      expect((await getSupplier(staff, acme.id).expect(200)).body).toEqual(acme);
    });

    it('lets a manager create, change, deactivate and activate suppliers', async () => {
      const owner = await signUpOwner();
      const manager = await signInAs(owner.business.id, 'manager');

      const created = await createSupplier(manager, { name: 'Acme Foods' });
      expect(created.status).toBe(201);
      const id = (created.body as Supplier).id;
      await updateSupplier(manager, id, { name: 'Acme Fresh Foods', leadTimeDays: 10 }).expect(200);
      expect((await setState(manager, id, 'deactivate').expect(200)).body).toMatchObject({
        isActive: false,
      });
      expect((await setState(manager, id, 'activate').expect(200)).body).toMatchObject({
        isActive: true,
      });

      expect(await storedSupplier(id)).toMatchObject({
        name: 'Acme Fresh Foods',
        leadTimeDays: 10,
        isActive: true,
      });
      expect((await stored(id)).businessId).toBe(owner.business.id);
    });
  });

  describe('validation', () => {
    it.each([
      ['isActive=yes', 'isActive', 'Must be true or false'],
      ['isActive=1', 'isActive', 'Must be true or false'],
      ['isActive=', 'isActive', 'Must not be blank'],
      ['isActive=true&isActive=false', 'isActive', 'Must be a single value'],
      ['search=%20%20', 'search', 'Must not be blank'],
      ['search=%C2%85', 'search', 'Must not be blank'],
      [`search=${'a'.repeat(101)}`, 'search', 'Must be at most 100 characters'],
      ['search=acme&search=bolu', 'search', 'Must be text'],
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
        .get(`/api/suppliers?${query}`)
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
        ['get', () => getSupplier(owner.accessToken, id)],
        ['patch', () => updateSupplier(owner.accessToken, id, { name: 'Crate Co' })],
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

    it.each<[Record<string, unknown>, string, string]>([
      [{ name: '   ' }, 'name', 'Must not be blank'],
      [{ name: '\u0085' }, 'name', 'Must not be blank'],
      [{ name: 'n'.repeat(121) }, 'name', 'Must be at most 120 characters'],
      [{ name: null }, 'name', 'Must be text'],
      [{ name: 'Acme\u0000' }, 'name', 'Must not contain a null character'],
      [{ contactName: 'c'.repeat(121) }, 'contactName', 'Must be at most 120 characters'],
      [{ contactName: null }, 'contactName', 'Must be text'],
      [{ contactName: 42 }, 'contactName', 'Must be text'],
      [{ contactName: 'Ada\u0000' }, 'contactName', 'Must not contain a null character'],
      [{ phone: '1'.repeat(31) }, 'phone', 'Must be at most 30 characters'],
      [{ phone: 'call me' }, 'phone', PHONE_MESSAGE],
      [{ phone: '0801.555.0100' }, 'phone', PHONE_MESSAGE],
      [{ phone: '()' }, 'phone', PHONE_DIGIT_MESSAGE],
      [{ phone: ' + ( ) - ' }, 'phone', PHONE_DIGIT_MESSAGE],
      [{ phone: null }, 'phone', 'Must be text'],
      [{ email: 'not-an-email' }, 'email', EMAIL_MESSAGE],
      [{ email: 'ada@' }, 'email', EMAIL_MESSAGE],
      [{ email: 'ada obi@example.com' }, 'email', EMAIL_MESSAGE],
      [{ email: null }, 'email', EMAIL_MESSAGE],
      [{ email: `${'a'.repeat(243)}@example.com` }, 'email', 'Must be at most 254 characters'],
      [{ address: 'a'.repeat(501) }, 'address', 'Must be at most 500 characters'],
      [{ address: null }, 'address', 'Must be text'],
      [{ notes: 'n'.repeat(1001) }, 'notes', 'Must be at most 1000 characters'],
      [{ notes: 'Call\u0000' }, 'notes', 'Must not contain a null character'],
      [{ notes: null }, 'notes', 'Must be text'],
      [{ leadTimeDays: -1 }, 'leadTimeDays', 'Must be at least 0'],
      [{ leadTimeDays: 366 }, 'leadTimeDays', 'Must be at most 365'],
      [{ leadTimeDays: 1.5 }, 'leadTimeDays', 'Must be a whole number'],
      [{ leadTimeDays: '7' }, 'leadTimeDays', 'Must be a whole number'],
      [{ leadTimeDays: null }, 'leadTimeDays', 'Must be a whole number'],
      [{ isActive: false }, 'isActive', 'Unknown field'],
      [{ businessId: UNKNOWN_ID }, 'businessId', 'Unknown field'],
      [{ id: UNKNOWN_ID }, 'id', 'Unknown field'],
    ])('answers 422 for the create body change %j', async (change, field, message) => {
      const owner = await signUpOwner();

      const res = await createSupplier(owner.accessToken, { name: 'Crate Co', ...change }).expect(
        422,
      );

      expect(res.body).toEqual(invalid(field, message));
      expect((await list(owner.accessToken).expect(200)).body).toEqual(emptyPage);
    });

    it('answers 422 naming only the name when the create body is empty', async () => {
      const owner = await signUpOwner();

      const res = await createSupplier(owner.accessToken, {}).expect(422);

      expect(res.body).toEqual(invalid('name', 'Required'));
    });

    it.each<[Record<string, unknown>, string, string]>([
      [{}, '', EMPTY_UPDATE_MESSAGE],
      [{ name: '' }, 'name', 'Must not be blank'],
      [{ name: '   ' }, 'name', 'Must not be blank'],
      [{ name: 'n'.repeat(121) }, 'name', 'Must be at most 120 characters'],
      [{ name: null }, 'name', 'Must be text'],
      [{ contactName: 'c'.repeat(121) }, 'contactName', 'Must be at most 120 characters'],
      [{ contactName: null }, 'contactName', 'Must be text'],
      [{ phone: 'call me' }, 'phone', PHONE_MESSAGE],
      [{ phone: '()' }, 'phone', PHONE_DIGIT_MESSAGE],
      [{ phone: null }, 'phone', 'Must be text'],
      [{ email: 'not-an-email' }, 'email', EMAIL_MESSAGE],
      [{ email: null }, 'email', EMAIL_MESSAGE],
      [{ address: 'a'.repeat(501) }, 'address', 'Must be at most 500 characters'],
      [{ notes: 'n'.repeat(1001) }, 'notes', 'Must be at most 1000 characters'],
      [{ leadTimeDays: -1 }, 'leadTimeDays', 'Must be at least 0'],
      [{ leadTimeDays: 366 }, 'leadTimeDays', 'Must be at most 365'],
      [{ leadTimeDays: 2.5 }, 'leadTimeDays', 'Must be a whole number'],
      [{ leadTimeDays: null }, 'leadTimeDays', 'Must be a whole number'],
      [{ name: 'Crate Co', isActive: false }, 'isActive', 'Unknown field'],
      [{ name: 'Crate Co', businessId: UNKNOWN_ID }, 'businessId', 'Unknown field'],
    ])('answers 422 for the update body %j, and changes nothing', async (body, field, message) => {
      const owner = await signUpOwner();
      const acme = (await createSupplier(owner.accessToken, FULL_BODY).expect(201))
        .body as Supplier;
      const before = await stored(acme.id);

      const res = await updateSupplier(owner.accessToken, acme.id, body).expect(422);

      expect(res.body).toEqual(invalid(field, message));
      expect(await stored(acme.id)).toEqual(before);
    });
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
      ['/api/suppliers', 'get', ['200', '401', '422', '500']],
      ['/api/suppliers', 'post', ['201', '401', '403', '409', '422', '500']],
      ['/api/suppliers/{id}', 'get', ['200', '401', '404', '422', '500']],
      ['/api/suppliers/{id}', 'patch', ['200', '401', '403', '404', '409', '422', '500']],
      ['/api/suppliers/{id}/deactivate', 'post', ['200', '401', '403', '404', '422', '500']],
      ['/api/suppliers/{id}/activate', 'post', ['200', '401', '403', '404', '422', '500']],
    ])('documents %s %s with an example for every status', async (path, method, statuses) => {
      const operation = (await docs()).paths[path]?.[method];
      if (!operation) throw new Error(`${method} ${path} is not documented`);

      expect(Object.keys(operation.responses).sort()).toEqual(statuses);
      expect(operation.tags).toEqual(['suppliers']);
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
        expect(operation.responses['409']?.content['application/json']?.example?.code).toBe(
          'E_NAME_TAKEN',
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
    });

    it('documents the list filters and the empty body example of PATCH', async () => {
      const paths = (await docs()).paths;

      const query = paths['/api/suppliers']?.get?.parameters ?? [];
      expect(query.map(({ name, in: where }) => `${where}:${name}`).sort()).toEqual([
        'query:isActive',
        'query:limit',
        'query:page',
        'query:search',
      ]);
      expect(query.find(({ name }) => name === 'isActive')?.schema).toMatchObject({
        type: 'boolean',
      });

      const content =
        paths['/api/suppliers/{id}']?.patch?.responses['422']?.content['application/json'];
      expect(
        Object.entries(content?.examples ?? {}).map(([name, { summary }]) => [name, summary]),
      ).toContainEqual(['E_VALIDATION', EMPTY_UPDATE_MESSAGE]);
    });

    it('documents the phone digit rule and the whole name rule', async () => {
      const doc = await docs();
      const create = doc.paths['/api/suppliers']?.post;

      const examples = create?.responses['422']?.content['application/json']?.examples ?? {};
      expect(Object.values(examples).map(({ summary }) => summary)).toContain(
        `phone: ${PHONE_DIGIT_MESSAGE}`,
      );
      expect(bodySchema(doc, create).properties?.phone?.description).toContain(
        'at least one digit',
      );
      for (const operation of [create, doc.paths['/api/suppliers/{id}']?.patch]) {
        expect(bodySchema(doc, operation).properties?.contactName?.description).toContain(
          'any run of whitespace made one space',
        );
      }
      for (const operation of [create, doc.paths['/api/suppliers/{id}']?.patch]) {
        expect(operation?.description).toContain('every run of whitespace');
        expect(operation?.description).toContain('NFC');
      }
    });

    it('documents the Supplier response and strict bodies with the field limits', async () => {
      const doc = await docs();

      expect(Object.keys(doc.components.schemas.Supplier?.properties ?? {}).sort()).toEqual(
        [...SUPPLIER_FIELDS].sort(),
      );

      const create = bodySchema(doc, doc.paths['/api/suppliers']?.post);
      const update = bodySchema(doc, doc.paths['/api/suppliers/{id}']?.patch);
      expect(create.required).toEqual(['name']);
      expect(update.required ?? []).toEqual([]);
      for (const body of [create, update]) {
        expect(body.additionalProperties).toBe(false);
        expect(Object.keys(body.properties ?? {}).sort()).toEqual([...BODY_FIELDS].sort());
        expect(body.properties).toMatchObject({
          name: { type: 'string', maxLength: 120 },
          contactName: { type: 'string', maxLength: 120 },
          phone: { type: 'string', maxLength: 30 },
          address: { type: 'string', maxLength: 500 },
          notes: { type: 'string', maxLength: 1000 },
          leadTimeDays: { type: 'integer', minimum: 0, maximum: 365 },
        });
      }
    });
  });
});
