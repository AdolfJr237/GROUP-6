import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import {
  ERROR_MESSAGES,
  ERROR_STATUS,
  type ErrorCode,
  type ErrorDetail,
} from '../src/common/errors/index.js';
import type { Paginated } from '../src/common/pagination/index.js';
import { batches, categories, products, suppliers, units } from '../src/database/schema/index.js';
import type { LeadTimeSource, Product } from '../src/products/index.js';
import type { Supplier } from '../src/suppliers/index.js';
import { bearer, FAST_PASSWORD_HASHER, login, registerOwner } from './support/auth.js';
import { useTestApp } from './support/test-app.js';
import { addUser } from './support/users.js';

const UNKNOWN_ID = '0190f1a2-7b3c-7d4e-8f50-123456789abc';
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ID_MESSAGE = 'Must be a UUID';
const EMPTY_UPDATE_MESSAGE = 'Must include at least one field';
const MAX_PRICE = Number.MAX_SAFE_INTEGER;
const MAX_INT4 = 2_147_483_647;
const DEFAULT_LEAD_TIME_DAYS = 7;
const RECEIVED_DATE = '2026-12-01';

const REFERENCE_MESSAGES = {
  categoryId: 'Must be an active category of your business',
  unitId: 'Must be an active unit of your business',
  preferredSupplierId: 'Must be an active supplier of your business',
} as const;

type ReferenceField = keyof typeof REFERENCE_MESSAGES;
type BadReference = 'unknown' | 'of another business' | 'deactivated';

const REFERENCE_FIELDS = Object.keys(REFERENCE_MESSAGES) as ReferenceField[];
const BAD_REFERENCES: BadReference[] = ['unknown', 'of another business', 'deactivated'];
const BAD_REFERENCE_CASES = REFERENCE_FIELDS.flatMap((field) =>
  BAD_REFERENCES.map((kind): [ReferenceField, BadReference] => [field, kind]),
);

const PRODUCT_FIELDS = [
  'id',
  'sku',
  'name',
  'description',
  'categoryId',
  'categoryName',
  'unitId',
  'unitName',
  'unitAbbreviation',
  'sellingPrice',
  'costPrice',
  'preferredSupplierId',
  'preferredSupplierName',
  'leadTimeDays',
  'leadTimeSource',
  'tracksExpiry',
  'shelfLifeDays',
  'reorderLevel',
  'onHand',
  'isActive',
  'createdAt',
  'updatedAt',
];
const BODY_FIELDS = [
  'sku',
  'name',
  'description',
  'categoryId',
  'unitId',
  'sellingPrice',
  'costPrice',
  'preferredSupplierId',
  'leadTimeDays',
  'tracksExpiry',
  'shelfLifeDays',
  'reorderLevel',
];

const emailFor = (label: string): string => `products-${label}-${randomUUID()}@example.com`;

function errorBody(code: ErrorCode, details: ErrorDetail[] = []) {
  return { statusCode: ERROR_STATUS[code], code, message: ERROR_MESSAGES[code], details };
}

const invalid = (field: string, message: string) => errorBody('E_VALIDATION', [{ field, message }]);
const emptyPage = { data: [], meta: { page: 1, limit: 20, total: 0 } };

type StateRoute = 'deactivate' | 'activate';

interface Business {
  token: string;
  businessId: string;
  piece: { id: string; name: string; abbreviation: string };
}

describe('Products (e2e)', () => {
  const ctx = useTestApp({ overrides: [FAST_PASSWORD_HASHER] });
  const http = () => request(ctx.app.getHttpServer());

  async function unitOf(businessId: string, name: string) {
    const [unit] = await ctx.db
      .select()
      .from(units)
      .where(and(eq(units.businessId, businessId), eq(units.name, name)));
    if (!unit) throw new Error(`No unit ${name}`);
    return unit;
  }

  // Every business starts with the seven default units, Piece among them.
  async function setUpBusiness(): Promise<Business> {
    const owner = await registerOwner(ctx.app, { email: emailFor('owner') });
    const piece = await unitOf(owner.business.id, 'Piece');
    return { token: owner.accessToken, businessId: owner.business.id, piece };
  }

  async function signInAs(businessId: string, role: 'manager' | 'staff'): Promise<string> {
    const user = await addUser(ctx.app, businessId, { role, email: emailFor(role) });
    return (await login(ctx.app, user.email, user.password)).accessToken;
  }

  const list = (token: string, query: Record<string, string> = {}) =>
    http().get('/api/products').query(query).set('Authorization', bearer(token));
  const getProduct = (token: string, id: string) =>
    http().get(`/api/products/${id}`).set('Authorization', bearer(token));
  const createProduct = (token: string, body: Record<string, unknown>) =>
    http().post('/api/products').set('Authorization', bearer(token)).send(body);
  const updateProduct = (token: string, id: string, body: Record<string, unknown>) =>
    http().patch(`/api/products/${id}`).set('Authorization', bearer(token)).send(body);
  const setState = (token: string, id: string, route: StateRoute) =>
    http().post(`/api/products/${id}/${route}`).set('Authorization', bearer(token));

  const productsOf = (res: { body: unknown }) => (res.body as Paginated<Product>).data;
  const namesOf = (res: { body: unknown }) => productsOf(res).map(({ name }) => name);
  const metaOf = (res: { body: unknown }) => (res.body as Paginated<Product>).meta;

  const required = (unitId: string, sku: string, name = `Product ${sku}`) => ({
    sku,
    name,
    unitId,
    sellingPrice: 1250,
  });

  async function addProduct(token: string, body: Record<string, unknown>): Promise<Product> {
    return (await createProduct(token, body).expect(201)).body as Product;
  }

  async function addSupplier(
    token: string,
    name: string,
    fields: Record<string, unknown> = {},
  ): Promise<Supplier> {
    const res = await http()
      .post('/api/suppliers')
      .set('Authorization', bearer(token))
      .send({ name, ...fields })
      .expect(201);
    return res.body as Supplier;
  }

  const deactivateSupplier = (token: string, id: string) =>
    http().post(`/api/suppliers/${id}/deactivate`).set('Authorization', bearer(token)).expect(200);

  const deactivateUnit = (token: string, id: string) =>
    http().post(`/api/units/${id}/deactivate`).set('Authorization', bearer(token)).expect(200);

  async function addCategory(businessId: string, name: string, isActive = true) {
    const [category] = await ctx.db
      .insert(categories)
      .values({ businessId, name, isActive })
      .returning();
    if (!category) throw new Error('Inserting the category returned no row');
    return category;
  }

  // An id that the product write must refuse on the field: unknown, another business's, or deactivated.
  async function badReference(
    business: Business,
    field: ReferenceField,
    kind: BadReference,
  ): Promise<string> {
    if (kind === 'unknown') return UNKNOWN_ID;
    const owner = kind === 'deactivated' ? business : await setUpBusiness();
    const active = kind !== 'deactivated';
    if (field === 'categoryId') return (await addCategory(owner.businessId, 'Grains', active)).id;
    if (field === 'unitId') {
      const pack = await unitOf(owner.businessId, 'Pack');
      if (!active) await deactivateUnit(owner.token, pack.id);
      return pack.id;
    }
    const supplier = await addSupplier(owner.token, 'Acme Foods');
    if (!active) await deactivateSupplier(owner.token, supplier.id);
    return supplier.id;
  }

  async function stored(id: string) {
    const [row] = await ctx.db.select().from(products).where(eq(products.id, id));
    if (!row) throw new Error(`No product ${id}`);
    return row;
  }

  // Inserted directly, so these tests do not depend on the receiving route.
  async function addBatch(product: Product, quantityRemaining: number): Promise<void> {
    const { businessId } = await stored(product.id);
    await ctx.db.insert(batches).values({
      businessId,
      productId: product.id,
      batchCode: `B-${randomUUID()}`,
      quantityReceived: quantityRemaining + 1,
      quantityRemaining,
      unitCost: 100,
      receivedDate: RECEIVED_DATE,
    });
  }

  async function storedOnHand(id: string): Promise<number> {
    const rows = await ctx.db
      .select({ quantityRemaining: batches.quantityRemaining })
      .from(batches)
      .where(eq(batches.productId, id));
    return rows.reduce((total, { quantityRemaining }) => total + quantityRemaining, 0);
  }

  // The product as the API should answer it, rebuilt from the stored rows.
  async function storedProduct(id: string): Promise<Product> {
    const row = await stored(id);
    const [unit] = await ctx.db.select().from(units).where(eq(units.id, row.unitId));
    if (!unit) throw new Error(`No unit ${row.unitId}`);
    const [category] = row.categoryId
      ? await ctx.db.select().from(categories).where(eq(categories.id, row.categoryId))
      : [];
    const [supplier] = row.preferredSupplierId
      ? await ctx.db.select().from(suppliers).where(eq(suppliers.id, row.preferredSupplierId))
      : [];
    let leadTime: { leadTimeDays: number; leadTimeSource: LeadTimeSource } = {
      leadTimeDays: DEFAULT_LEAD_TIME_DAYS,
      leadTimeSource: 'default',
    };
    if (supplier) leadTime = { leadTimeDays: supplier.leadTimeDays, leadTimeSource: 'supplier' };
    if (row.leadTimeDays !== null) {
      leadTime = { leadTimeDays: row.leadTimeDays, leadTimeSource: 'product' };
    }
    return {
      id: row.id,
      sku: row.sku,
      name: row.name,
      description: row.description,
      categoryId: row.categoryId ?? '',
      categoryName: category?.name ?? '',
      unitId: row.unitId,
      unitName: unit.name,
      unitAbbreviation: unit.abbreviation,
      sellingPrice: row.sellingPrice,
      costPrice: row.costPrice,
      preferredSupplierId: row.preferredSupplierId ?? '',
      preferredSupplierName: supplier?.name ?? '',
      ...leadTime,
      tracksExpiry: row.tracksExpiry,
      shelfLifeDays: row.shelfLifeDays,
      reorderLevel: row.reorderLevel,
      onHand: await storedOnHand(row.id),
      isActive: row.isActive,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async function expectReadBack(token: string, product: Product): Promise<void> {
    expect(product).toEqual(await storedProduct(product.id));
    expect((await getProduct(token, product.id).expect(200)).body).toEqual(product);
  }

  describe('GET /api/products', () => {
    it('answers 200 with an empty page for a business with no products', async () => {
      const { token } = await setUpBusiness();

      const res = await list(token).expect(200);

      expect(res.body).toEqual(emptyPage);
    });

    it('answers every product of the business, ordered by name ignoring case, as stored with the joined names', async () => {
      const { token, businessId, piece } = await setUpBusiness();
      const grains = await addCategory(businessId, 'Grains');
      const acme = await addSupplier(token, 'Acme Foods', { leadTimeDays: 4 });
      await addProduct(token, required(piece.id, 'SKU-D', 'delta Rice'));
      await addProduct(token, {
        ...required(piece.id, 'SKU-B', 'Bravo Beans'),
        categoryId: grains.id,
        preferredSupplierId: acme.id,
      });
      await addProduct(token, required(piece.id, 'SKU-A', 'alpha Oil'));
      await addProduct(token, required(piece.id, 'SKU-C', 'Charlie Salt'));

      const res = await list(token).expect(200);

      expect(metaOf(res)).toEqual({ page: 1, limit: 20, total: 4 });
      expect(namesOf(res)).toEqual(['alpha Oil', 'Bravo Beans', 'Charlie Salt', 'delta Rice']);
      for (const product of productsOf(res)) {
        expect(product).toEqual(await storedProduct(product.id));
        expect((await stored(product.id)).businessId).toBe(businessId);
      }
      expect(productsOf(res)[1]).toMatchObject({
        categoryName: 'Grains',
        unitName: 'Piece',
        unitAbbreviation: 'pc',
        preferredSupplierName: 'Acme Foods',
        leadTimeDays: 4,
        leadTimeSource: 'supplier',
      });
      expect(productsOf(res)[0]).toMatchObject({
        categoryName: '',
        preferredSupplierName: '',
        leadTimeSource: 'default',
      });
    });

    it('orders products that share a name ignoring case by id', async () => {
      const { token, piece } = await setUpBusiness();
      for (const [sku, name] of [
        ['RICE-1', 'rice'],
        ['RICE-2', 'Rice'],
        ['RICE-3', 'RICE'],
      ] as const) {
        await addProduct(token, required(piece.id, sku, name));
      }

      const ids = productsOf(await list(token).expect(200)).map(({ id }) => id);

      expect(ids).toHaveLength(3);
      expect(ids).toEqual([...ids].sort());
    });

    it('pages through the list: the first page, the last page and a page past the end', async () => {
      const { token, piece } = await setUpBusiness();
      const names = ['Product A', 'Product B', 'Product C', 'Product D', 'Product E'];
      for (const name of [...names].reverse()) {
        await addProduct(token, required(piece.id, name.replace(' ', '-'), name));
      }
      const meta = (page: number) => ({ page, limit: 2, total: names.length });

      const first = await list(token, { page: '1', limit: '2' }).expect(200);
      expect(namesOf(first)).toEqual(names.slice(0, 2));
      expect(metaOf(first)).toEqual(meta(1));

      const last = await list(token, { page: '3', limit: '2' }).expect(200);
      expect(namesOf(last)).toEqual(['Product E']);
      expect(metaOf(last)).toEqual(meta(3));

      const past = await list(token, { page: '4', limit: '2' });
      expect(past.status).toBe(200);
      expect(namesOf(past)).toEqual([]);
      expect(metaOf(past)).toEqual(meta(4));
    });

    it('filters by isActive', async () => {
      const { token, piece } = await setUpBusiness();
      const beans = await addProduct(token, required(piece.id, 'BNS', 'Beans'));
      await addProduct(token, required(piece.id, 'OIL', 'Oil'));
      const rice = await addProduct(token, required(piece.id, 'RCE', 'Rice'));
      await setState(token, beans.id, 'deactivate').expect(200);
      await setState(token, rice.id, 'deactivate').expect(200);

      const inactive = await list(token, { isActive: 'false' }).expect(200);
      expect(namesOf(inactive)).toEqual(['Beans', 'Rice']);
      expect(metaOf(inactive).total).toBe(2);
      expect(productsOf(inactive).map(({ isActive }) => isActive)).toEqual([false, false]);

      const active = await list(token, { isActive: 'true' }).expect(200);
      expect(namesOf(active)).toEqual(['Oil']);
      expect(metaOf(active).total).toBe(1);
      expect(productsOf(active)[0]?.isActive).toBe(true);
    });

    it('filters by categoryId', async () => {
      const { token, businessId, piece } = await setUpBusiness();
      const grains = await addCategory(businessId, 'Grains');
      const oils = await addCategory(businessId, 'Oils');
      await addProduct(token, { ...required(piece.id, 'RCE', 'Rice'), categoryId: grains.id });
      await addProduct(token, { ...required(piece.id, 'OIL', 'Oil'), categoryId: oils.id });
      await addProduct(token, { ...required(piece.id, 'BNS', 'Beans'), categoryId: grains.id });
      await addProduct(token, required(piece.id, 'SLT', 'Salt'));

      const grainsOnly = await list(token, { categoryId: grains.id.toUpperCase() }).expect(200);
      expect(namesOf(grainsOnly)).toEqual(['Beans', 'Rice']);
      expect(metaOf(grainsOnly).total).toBe(2);
      expect(productsOf(grainsOnly).map(({ categoryName }) => categoryName)).toEqual([
        'Grains',
        'Grains',
      ]);

      const oilsOnly = await list(token, { categoryId: oils.id }).expect(200);
      expect(namesOf(oilsOnly)).toEqual(['Oil']);
      expect(metaOf(oilsOnly).total).toBe(1);

      const unknown = await list(token, { categoryId: UNKNOWN_ID }).expect(200);
      expect(unknown.body).toEqual(emptyPage);
    });

    it('filters by supplierId, the preferred supplier', async () => {
      const { token, piece } = await setUpBusiness();
      const acme = await addSupplier(token, 'Acme Foods');
      const bolu = await addSupplier(token, 'Bolu Farms');
      await addProduct(token, {
        ...required(piece.id, 'RCE', 'Rice'),
        preferredSupplierId: acme.id,
      });
      await addProduct(token, {
        ...required(piece.id, 'YAM', 'Yam'),
        preferredSupplierId: bolu.id,
      });
      await addProduct(token, {
        ...required(piece.id, 'OIL', 'Oil'),
        preferredSupplierId: acme.id,
      });
      await addProduct(token, required(piece.id, 'SLT', 'Salt'));

      const fromAcme = await list(token, { supplierId: acme.id }).expect(200);
      expect(namesOf(fromAcme)).toEqual(['Oil', 'Rice']);
      expect(metaOf(fromAcme).total).toBe(2);
      expect(
        productsOf(fromAcme).map(({ preferredSupplierName }) => preferredSupplierName),
      ).toEqual(['Acme Foods', 'Acme Foods']);

      const fromBolu = await list(token, { supplierId: bolu.id.toUpperCase() }).expect(200);
      expect(namesOf(fromBolu)).toEqual(['Yam']);
      expect(metaOf(fromBolu).total).toBe(1);
    });

    it('combines the filters', async () => {
      const { token, businessId, piece } = await setUpBusiness();
      const grains = await addCategory(businessId, 'Grains');
      const acme = await addSupplier(token, 'Acme Foods');
      const fields = { categoryId: grains.id, preferredSupplierId: acme.id };
      await addProduct(token, { ...required(piece.id, 'RCE-1', 'Rice Long'), ...fields });
      const off = await addProduct(token, {
        ...required(piece.id, 'RCE-2', 'Rice Short'),
        ...fields,
      });
      await addProduct(token, {
        ...required(piece.id, 'RCE-3', 'Rice Brown'),
        categoryId: grains.id,
      });
      await addProduct(token, { ...required(piece.id, 'BNS', 'Beans'), ...fields });
      await setState(token, off.id, 'deactivate').expect(200);

      const res = await list(token, {
        isActive: 'true',
        categoryId: grains.id,
        supplierId: acme.id,
        search: 'rice',
      }).expect(200);

      expect(namesOf(res)).toEqual(['Rice Long']);
      expect(metaOf(res).total).toBe(1);
    });

    it('searches part of the name in any case', async () => {
      const { token, piece } = await setUpBusiness();
      await addProduct(token, required(piece.id, 'NDL-70', 'Instant Noodles'));
      await addProduct(token, required(piece.id, 'RCE-50', 'Rice'));
      await addProduct(token, required(piece.id, 'BWL-1', 'Noodle Bowl'));

      const res = await list(token, { search: '  nOODLE ' }).expect(200);

      expect(namesOf(res)).toEqual(['Instant Noodles', 'Noodle Bowl']);
      expect(metaOf(res).total).toBe(2);
    });

    it('searches part of the SKU in any case', async () => {
      const { token, piece } = await setUpBusiness();
      await addProduct(token, required(piece.id, 'NDL-70', 'Instant Noodles'));
      await addProduct(token, required(piece.id, 'RCE-50', 'Rice'));

      const res = await list(token, { search: 'rce-' }).expect(200);

      expect(namesOf(res)).toEqual(['Rice']);
      expect(metaOf(res).total).toBe(1);
    });

    it.each([
      ['a double space in a name', 'instant  noodles', 'Instant Noodles'],
      ['tabs and a line break in a SKU', 'NDL\t\n70', 'Instant Noodles'],
      ['a decomposed accent in a name', 'café latte', 'Café Latte'],
      ['a decomposed accent in a SKU', 'CAFÉ-01', 'Café Latte'],
    ])('finds the stored product from a search with %s', async (_label, search, name) => {
      const { token, piece } = await setUpBusiness();
      await addProduct(token, required(piece.id, 'NDL 70', 'Instant Noodles'));
      await addProduct(token, required(piece.id, 'CAFÉ-01', 'Café Latte'));

      const res = await list(token, { search }).expect(200);

      expect(namesOf(res)).toEqual([name]);
      expect(metaOf(res).total).toBe(1);
    });

    it('does not search the description or the category, unit and supplier names', async () => {
      const { token, businessId, piece } = await setUpBusiness();
      const grains = await addCategory(businessId, 'Grains');
      const acme = await addSupplier(token, 'Acme Foods');
      await addProduct(token, {
        ...required(piece.id, 'RCE-50', 'Rice'),
        description: 'Long zebra grain',
        categoryId: grains.id,
        preferredSupplierId: acme.id,
      });

      for (const search of ['zebra', 'grains', 'piece', 'acme']) {
        const res = await list(token, { search }).expect(200);
        expect({ search, body: res.body }).toEqual({ search, body: emptyPage });
      }
    });

    it('treats %, _ and \\ in the search as plain characters', async () => {
      const { token, piece } = await setUpBusiness();
      await addProduct(token, required(piece.id, 'SKU-1', 'Bag 50%'));
      await addProduct(token, required(piece.id, 'SKU-2', 'Bag 500'));
      await addProduct(token, required(piece.id, 'SKU-3', 'Tin_Can'));
      await addProduct(token, required(piece.id, 'SKU-4', 'Tin Can'));
      await addProduct(token, required(piece.id, 'SKU-5', 'Box\\Lid'));

      const percent = await list(token, { search: '50%' }).expect(200);
      expect(namesOf(percent)).toEqual(['Bag 50%']);
      expect(metaOf(percent).total).toBe(1);
      const underscore = await list(token, { search: '_' }).expect(200);
      expect(namesOf(underscore)).toEqual(['Tin_Can']);
      expect(metaOf(underscore).total).toBe(1);
      const backslash = await list(token, { search: '\\' }).expect(200);
      expect(namesOf(backslash)).toEqual(['Box\\Lid']);
      expect(metaOf(backslash).total).toBe(1);
    });
  });

  describe('onHand and lowStock', () => {
    const withReorderLevel = (unitId: string, sku: string, name: string, reorderLevel: number) => ({
      ...required(unitId, sku, name),
      reorderLevel,
    });

    it('answers onHand as the quantity left over all the batches of the product, and 0 with none, on every route', async () => {
      const { token, piece } = await setUpBusiness();
      const rice = await addProduct(token, required(piece.id, 'RCE', 'Rice'));
      const oil = await addProduct(token, required(piece.id, 'OIL', 'Oil'));
      await addBatch(rice, 5);
      await addBatch(rice, 0);
      await addBatch(rice, 7);

      const all = await list(token).expect(200);

      expect(productsOf(all).map(({ name, onHand }) => [name, onHand])).toEqual([
        ['Oil', 0],
        ['Rice', 12],
      ]);
      for (const product of productsOf(all)) {
        expect(product).toEqual(await storedProduct(product.id));
      }
      expect((await getProduct(token, rice.id).expect(200)).body).toMatchObject({ onHand: 12 });
      expect((await getProduct(token, oil.id).expect(200)).body).toMatchObject({ onHand: 0 });
      const changed = await updateProduct(token, rice.id, { reorderLevel: 3 }).expect(200);
      expect(changed.body).toMatchObject({ reorderLevel: 3, onHand: 12 });
      for (const route of ['deactivate', 'activate'] as const) {
        const res = await setState(token, rice.id, route).expect(200);
        expect({ route, onHand: (res.body as Product).onHand }).toEqual({ route, onHand: 12 });
      }
    });

    it('sums onHand past the integer range of one batch', async () => {
      const { token, piece } = await setUpBusiness();
      const rice = await addProduct(token, required(piece.id, 'RCE', 'Rice'));
      await addBatch(rice, MAX_INT4 - 1);
      await addBatch(rice, MAX_INT4 - 1);

      const res = await getProduct(token, rice.id).expect(200);

      expect((res.body as Product).onHand).toBe(2 * (MAX_INT4 - 1));
      expect(res.body).toEqual(await storedProduct(rice.id));
    });

    it('filters lowStock true as onHand at or below the reorder level, and false as above it', async () => {
      const { token, piece } = await setUpBusiness();
      const below = await addProduct(token, withReorderLevel(piece.id, 'BLW', 'Below', 5));
      const level = await addProduct(token, withReorderLevel(piece.id, 'LVL', 'At level', 5));
      const above = await addProduct(token, withReorderLevel(piece.id, 'ABV', 'Above', 5));
      await addProduct(token, withReorderLevel(piece.id, 'NON', 'No stock, level 0', 0));
      const spent = await addProduct(token, withReorderLevel(piece.id, 'SPT', 'Spent', 2));
      await addBatch(below, 3);
      await addBatch(level, 5);
      await addBatch(above, 2);
      await addBatch(above, 4);
      await addBatch(spent, 0);

      const low = await list(token, { lowStock: 'true' }).expect(200);
      expect(namesOf(low)).toEqual(['At level', 'Below', 'No stock, level 0', 'Spent']);
      expect(metaOf(low).total).toBe(4);
      for (const product of productsOf(low)) {
        expect(product).toEqual(await storedProduct(product.id));
        expect(product.onHand).toBeLessThanOrEqual(product.reorderLevel);
      }

      const high = await list(token, { lowStock: 'false' }).expect(200);
      expect(productsOf(high)).toEqual([await storedProduct(above.id)]);
      expect(metaOf(high).total).toBe(1);
      expect(productsOf(high)[0]).toMatchObject({ onHand: 6, reorderLevel: 5 });
    });

    it('combines lowStock with the other filters, and pages through it', async () => {
      const { token, piece } = await setUpBusiness();
      const names = ['Rice A', 'Rice B', 'Rice C'];
      for (const name of names) {
        await addProduct(token, withReorderLevel(piece.id, name.replace(' ', '-'), name, 1));
      }
      const off = await addProduct(token, withReorderLevel(piece.id, 'RCE-OFF', 'Rice Off', 1));
      await setState(token, off.id, 'deactivate').expect(200);
      const stocked = await addProduct(token, withReorderLevel(piece.id, 'RCE-S', 'Rice S', 1));
      await addBatch(stocked, 2);
      await addProduct(token, withReorderLevel(piece.id, 'OIL', 'Oil', 1));
      const query = { lowStock: 'true', isActive: 'true', search: 'rice', limit: '2' };

      const first = await list(token, { ...query, page: '1' }).expect(200);
      expect(namesOf(first)).toEqual(['Rice A', 'Rice B']);
      expect(metaOf(first)).toEqual({ page: 1, limit: 2, total: 3 });
      const last = await list(token, { ...query, page: '2' }).expect(200);
      expect(namesOf(last)).toEqual(['Rice C']);
      expect(metaOf(last)).toEqual({ page: 2, limit: 2, total: 3 });
      const past = await list(token, { ...query, page: '3' }).expect(200);
      expect(namesOf(past)).toEqual([]);
      expect(metaOf(past)).toEqual({ page: 3, limit: 2, total: 3 });
    });

    it('answers 200 with an empty page when no product is low', async () => {
      const { token, piece } = await setUpBusiness();
      const rice = await addProduct(token, withReorderLevel(piece.id, 'RCE', 'Rice', 1));
      await addBatch(rice, 2);

      const res = await list(token, { lowStock: 'true' }).expect(200);

      expect(res.body).toEqual(emptyPage);
    });
  });

  describe('POST /api/products', () => {
    it('creates an active product from the required fields, with the defaults, and reads it back', async () => {
      const { token, businessId, piece } = await setUpBusiness();

      const res = await createProduct(token, {
        sku: 'NDL-70',
        name: 'Instant Noodles',
        unitId: piece.id,
        sellingPrice: 1250,
      }).expect(201);

      const created = res.body as Product;
      expect(created).toEqual({
        id: expect.stringMatching(UUID),
        sku: 'NDL-70',
        name: 'Instant Noodles',
        description: '',
        categoryId: '',
        categoryName: '',
        unitId: piece.id,
        unitName: 'Piece',
        unitAbbreviation: 'pc',
        sellingPrice: 1250,
        costPrice: 0,
        preferredSupplierId: '',
        preferredSupplierName: '',
        leadTimeDays: DEFAULT_LEAD_TIME_DAYS,
        leadTimeSource: 'default',
        tracksExpiry: false,
        shelfLifeDays: 0,
        reorderLevel: 0,
        onHand: 0,
        isActive: true,
        createdAt: expect.stringMatching(ISO_DATE_TIME),
        updatedAt: created.createdAt,
      });
      expect(Object.keys(created).sort()).toEqual([...PRODUCT_FIELDS].sort());
      expect(await stored(created.id)).toMatchObject({
        businessId,
        categoryId: null,
        preferredSupplierId: null,
        leadTimeDays: null,
      });
      await expectReadBack(token, created);
      const all = await list(token).expect(200);
      expect(metaOf(all).total).toBe(1);
      expect(productsOf(all)).toEqual([created]);
    });

    it('creates a product with every field, tidied, with the category, unit and supplier names joined', async () => {
      const { token, businessId } = await setUpBusiness();
      const carton = await unitOf(businessId, 'Carton');
      const dryFoods = await addCategory(businessId, 'Dry Foods');
      const acme = await addSupplier(token, 'Acme Foods', { leadTimeDays: 5 });

      const res = await createProduct(token, {
        sku: ' NDL \t CHK  70 ',
        name: ' Instant Noodles, Chicken ',
        description: ' Carton of 40 packs. ',
        categoryId: dryFoods.id,
        unitId: carton.id,
        sellingPrice: 1250000,
        costPrice: 1100000,
        preferredSupplierId: acme.id,
        leadTimeDays: 3,
        tracksExpiry: true,
        shelfLifeDays: 180,
        reorderLevel: 20,
      }).expect(201);

      const created = res.body as Product;
      expect(created).toEqual({
        id: expect.stringMatching(UUID),
        sku: 'NDL CHK 70',
        name: 'Instant Noodles, Chicken',
        description: 'Carton of 40 packs.',
        categoryId: dryFoods.id,
        categoryName: 'Dry Foods',
        unitId: carton.id,
        unitName: 'Carton',
        unitAbbreviation: 'ctn',
        sellingPrice: 1250000,
        costPrice: 1100000,
        preferredSupplierId: acme.id,
        preferredSupplierName: 'Acme Foods',
        leadTimeDays: 3,
        leadTimeSource: 'product',
        tracksExpiry: true,
        shelfLifeDays: 180,
        reorderLevel: 20,
        onHand: 0,
        isActive: true,
        createdAt: expect.stringMatching(ISO_DATE_TIME),
        updatedAt: created.createdAt,
      });
      await expectReadBack(token, created);
      expect(productsOf(await list(token).expect(200))).toEqual([created]);
    });

    it.each([
      [' Instant \t Noodles\u0085 Chicken ', 'Instant Noodles Chicken'],
      ['Instant  Noodles', 'Instant Noodles'],
      ['Cafe\u0301 Latte', 'Caf\u00e9 Latte'],
    ])('stores the name %j as %j, and finds it by that exact phrase', async (name, tidied) => {
      const { token, piece } = await setUpBusiness();

      const created = await addProduct(token, required(piece.id, 'NAME', name));

      expect(created.name).toBe(tidied);
      await expectReadBack(token, created);
      const found = await list(token, { search: tidied }).expect(200);
      expect(productsOf(found)).toEqual([created]);
    });

    it('answers the lead time in force and where it came from', async () => {
      const { token, piece } = await setUpBusiness();
      const acme = await addSupplier(token, 'Acme Foods', { leadTimeDays: 12 });
      const create = (sku: string, fields: Record<string, unknown>) =>
        addProduct(token, { ...required(piece.id, sku), ...fields });

      const own = await create('OWN', { preferredSupplierId: acme.id, leadTimeDays: 3 });
      const ownZero = await create('OWN-0', { preferredSupplierId: acme.id, leadTimeDays: 0 });
      const ownAlone = await create('OWN-ALONE', { leadTimeDays: 30 });
      const followed = await create('FOLLOWED', { preferredSupplierId: acme.id });
      const alone = await create('ALONE', {});

      const answered = [own, ownZero, ownAlone, followed, alone].map(
        ({ leadTimeDays, leadTimeSource }) => [leadTimeDays, leadTimeSource],
      );
      expect(answered).toEqual([
        [3, 'product'],
        [0, 'product'],
        [30, 'product'],
        [12, 'supplier'],
        [DEFAULT_LEAD_TIME_DAYS, 'default'],
      ]);
      for (const product of [own, ownZero, ownAlone, followed, alone]) {
        await expectReadBack(token, product);
      }
      expect((await stored(followed.id)).leadTimeDays).toBeNull();
      expect((await stored(alone.id)).leadTimeDays).toBeNull();
    });

    it("follows a change to the preferred supplier's lead time", async () => {
      const { token, piece } = await setUpBusiness();
      const acme = await addSupplier(token, 'Acme Foods', { leadTimeDays: 12 });
      const followed = await addProduct(token, {
        ...required(piece.id, 'RCE'),
        preferredSupplierId: acme.id,
      });
      const own = await addProduct(token, {
        ...required(piece.id, 'OIL'),
        preferredSupplierId: acme.id,
        leadTimeDays: 2,
      });

      await http()
        .patch(`/api/suppliers/${acme.id}`)
        .set('Authorization', bearer(token))
        .send({ leadTimeDays: 20 })
        .expect(200);

      expect((await getProduct(token, followed.id).expect(200)).body).toMatchObject({
        leadTimeDays: 20,
        leadTimeSource: 'supplier',
      });
      expect((await getProduct(token, own.id).expect(200)).body).toMatchObject({
        leadTimeDays: 2,
        leadTimeSource: 'product',
      });
      expect((await stored(followed.id)).leadTimeDays).toBeNull();
    });

    it.each([
      ['0', 0, 0],
      ['Number.MAX_SAFE_INTEGER', MAX_PRICE, MAX_PRICE],
      ['0 and Number.MAX_SAFE_INTEGER', 0, MAX_PRICE],
    ])(
      'stores prices at %s exactly, and reads them back',
      async (_label, sellingPrice, costPrice) => {
        const { token, piece } = await setUpBusiness();

        const created = await addProduct(token, {
          ...required(piece.id, 'PRICE'),
          sellingPrice,
          costPrice,
        });

        expect(created).toMatchObject({ sellingPrice, costPrice });
        expect(await stored(created.id)).toMatchObject({ sellingPrice, costPrice });
        await expectReadBack(token, created);
        expect(productsOf(await list(token).expect(200))).toEqual([created]);
      },
    );

    it('accepts every field at its limit, and reads it back', async () => {
      const { token, piece } = await setUpBusiness();
      const longest = {
        sku: 's'.repeat(64),
        name: 'n'.repeat(120),
        description: 'd'.repeat(1000),
        unitId: piece.id,
        sellingPrice: MAX_PRICE,
        costPrice: MAX_PRICE,
        leadTimeDays: 365,
        tracksExpiry: true,
        shelfLifeDays: 3650,
        reorderLevel: MAX_INT4,
      };

      const created = await addProduct(token, longest);

      expect(created).toMatchObject(longest);
      await expectReadBack(token, created);
    });

    it.each([
      [' NDL  CHK ', 'NDL CHK'],
      ['NDL\t\n70', 'NDL 70'],
      ['NDL\u008570', 'NDL 70'],
      ['CAFÉ-01', 'CAFÉ-01'],
    ])('stores the SKU %j as %j, and reads it back', async (sku, tidied) => {
      const { token, piece } = await setUpBusiness();

      const created = await addProduct(token, required(piece.id, sku));

      expect(created.sku).toBe(tidied);
      await expectReadBack(token, created);
    });

    it('takes ids in capitals and stores them lowercased', async () => {
      const { token, businessId, piece } = await setUpBusiness();
      const grains = await addCategory(businessId, 'Grains');
      const acme = await addSupplier(token, 'Acme Foods');

      const created = await addProduct(token, {
        ...required(piece.id, 'RCE'),
        categoryId: grains.id.toUpperCase(),
        unitId: piece.id.toUpperCase(),
        preferredSupplierId: acme.id.toUpperCase(),
      });

      expect(created).toMatchObject({
        categoryId: grains.id,
        unitId: piece.id,
        preferredSupplierId: acme.id,
      });
      expect(await stored(created.id)).toMatchObject({
        categoryId: grains.id,
        unitId: piece.id,
        preferredSupplierId: acme.id,
      });
    });

    it('stores "" for the category and the supplier as none', async () => {
      const { token, piece } = await setUpBusiness();

      const created = await addProduct(token, {
        ...required(piece.id, 'RCE'),
        description: '  ',
        categoryId: '',
        preferredSupplierId: '',
      });

      expect(created).toMatchObject({
        description: '',
        categoryId: '',
        categoryName: '',
        preferredSupplierId: '',
        preferredSupplierName: '',
        leadTimeSource: 'default',
      });
      expect(await stored(created.id)).toMatchObject({
        categoryId: null,
        preferredSupplierId: null,
      });
    });

    it('lets two products share a name, and two businesses share a SKU', async () => {
      const mine = await setUpBusiness();
      const other = await setUpBusiness();

      const first = await addProduct(mine.token, required(mine.piece.id, 'RCE-1', 'Rice'));
      const second = await addProduct(mine.token, required(mine.piece.id, 'RCE-2', 'rice'));
      const theirs = await addProduct(other.token, required(other.piece.id, 'rce-1', 'Rice'));

      expect([first.name, second.name]).toEqual(['Rice', 'rice']);
      expect((await stored(first.id)).businessId).toBe(mine.businessId);
      expect((await stored(theirs.id)).businessId).toBe(other.businessId);
    });

    it.each(['ndl-70', ' NDL-70 ', 'Ndl-70'])(
      'answers 409 E_SKU_TAKEN for %j once NDL-70 exists, and stores nothing',
      async (sku) => {
        const { token, piece } = await setUpBusiness();
        const noodles = await addProduct(token, required(piece.id, 'NDL-70', 'Instant Noodles'));

        const res = await createProduct(token, required(piece.id, sku, 'Other Noodles'));

        expect(res.status).toBe(409);
        expect(res.body).toEqual(errorBody('E_SKU_TAKEN'));
        expect(productsOf(await list(token).expect(200))).toEqual([noodles]);
      },
    );

    it("answers 409 E_SKU_TAKEN for a deactivated product's SKU", async () => {
      const { token, piece } = await setUpBusiness();
      const noodles = await addProduct(token, required(piece.id, 'NDL-70'));
      await setState(token, noodles.id, 'deactivate').expect(200);

      const res = await createProduct(token, required(piece.id, 'NDL-70'));

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('E_SKU_TAKEN'));
      expect(metaOf(await list(token).expect(200)).total).toBe(1);
    });

    it.each(BAD_REFERENCE_CASES)(
      'answers 422 on %s for a record that is %s, and stores nothing',
      async (field, kind) => {
        const business = await setUpBusiness();
        const id = await badReference(business, field, kind);

        const res = await createProduct(business.token, {
          ...required(business.piece.id, 'RCE'),
          [field]: id,
        });

        expect(res.status).toBe(422);
        expect(res.body).toEqual(invalid(field, REFERENCE_MESSAGES[field]));
        expect((await list(business.token).expect(200)).body).toEqual(emptyPage);
      },
    );

    it('answers 422 naming every reference that is not active in the business', async () => {
      const business = await setUpBusiness();
      const references = {
        categoryId: await badReference(business, 'categoryId', 'deactivated'),
        unitId: await badReference(business, 'unitId', 'of another business'),
        preferredSupplierId: UNKNOWN_ID,
      };

      const res = await createProduct(business.token, {
        ...required(business.piece.id, 'RCE'),
        ...references,
      });

      expect(res.status).toBe(422);
      expect(res.body).toEqual(
        errorBody(
          'E_VALIDATION',
          REFERENCE_FIELDS.map((field) => ({ field, message: REFERENCE_MESSAGES[field] })),
        ),
      );
      expect((await list(business.token).expect(200)).body).toEqual(emptyPage);
    });
  });

  describe('GET /api/products/:id', () => {
    it('answers the product, active or not', async () => {
      const { token, piece } = await setUpBusiness();
      const rice = await addProduct(token, { ...required(piece.id, 'RCE'), reorderLevel: 5 });

      const active = await getProduct(token, rice.id).expect(200);
      expect(active.body).toEqual(await storedProduct(rice.id));
      expect(active.body).toEqual(rice);

      await setState(token, rice.id, 'deactivate').expect(200);
      const inactive = await getProduct(token, rice.id).expect(200);
      expect(inactive.body).toEqual(await storedProduct(rice.id));
      expect(inactive.body).toMatchObject({ reorderLevel: 5, isActive: false });
    });

    it('answers the product for its id in capitals', async () => {
      const { token, piece } = await setUpBusiness();
      const rice = await addProduct(token, required(piece.id, 'RCE'));

      const res = await getProduct(token, rice.id.toUpperCase()).expect(200);

      expect(res.body).toEqual(rice);
    });

    it('keeps the name and lead time of a preferred supplier deactivated since', async () => {
      const { token, piece } = await setUpBusiness();
      const acme = await addSupplier(token, 'Acme Foods', { leadTimeDays: 9 });
      const rice = await addProduct(token, {
        ...required(piece.id, 'RCE'),
        preferredSupplierId: acme.id,
      });
      await deactivateSupplier(token, acme.id);

      const res = await getProduct(token, rice.id).expect(200);

      expect(res.body).toEqual(rice);
      expect(res.body).toMatchObject({
        preferredSupplierName: 'Acme Foods',
        leadTimeDays: 9,
        leadTimeSource: 'supplier',
      });
    });

    it('answers 404 E_NOT_FOUND for an unknown id', async () => {
      const { token } = await setUpBusiness();

      const res = await getProduct(token, UNKNOWN_ID).expect(404);

      expect(res.body).toEqual(errorBody('E_NOT_FOUND'));
    });
  });

  describe('PATCH /api/products/:id', () => {
    it('changes every field, tidied, with the new names joined, and reads them back', async () => {
      const { token, businessId, piece } = await setUpBusiness();
      const grains = await addCategory(businessId, 'Grains');
      const oils = await addCategory(businessId, 'Oils');
      const acme = await addSupplier(token, 'Acme Foods');
      const bolu = await addSupplier(token, 'Bolu Farms', { leadTimeDays: 2 });
      const litre = await unitOf(businessId, 'Litre');
      const product = await addProduct(token, {
        ...required(piece.id, 'RCE', 'Rice'),
        categoryId: grains.id,
        preferredSupplierId: acme.id,
      });

      const res = await updateProduct(token, product.id, {
        sku: ' OIL  5L ',
        name: ' Palm Oil ',
        description: ' Five litre keg. ',
        categoryId: oils.id,
        unitId: litre.id,
        sellingPrice: 900000,
        costPrice: 750000,
        preferredSupplierId: bolu.id,
        leadTimeDays: 6,
        tracksExpiry: true,
        shelfLifeDays: 365,
        reorderLevel: 4,
      }).expect(200);

      const updated = res.body as Product;
      expect(updated).toEqual({
        ...product,
        sku: 'OIL 5L',
        name: 'Palm Oil',
        description: 'Five litre keg.',
        categoryId: oils.id,
        categoryName: 'Oils',
        unitId: litre.id,
        unitName: 'Litre',
        unitAbbreviation: 'L',
        sellingPrice: 900000,
        costPrice: 750000,
        preferredSupplierId: bolu.id,
        preferredSupplierName: 'Bolu Farms',
        leadTimeDays: 6,
        leadTimeSource: 'product',
        tracksExpiry: true,
        shelfLifeDays: 365,
        reorderLevel: 4,
        updatedAt: expect.stringMatching(ISO_DATE_TIME),
      });
      expect(updated.updatedAt).not.toBe(product.updatedAt);
      await expectReadBack(token, updated);
    });

    it('changes only what the body names', async () => {
      const { token, businessId, piece } = await setUpBusiness();
      const grains = await addCategory(businessId, 'Grains');
      const acme = await addSupplier(token, 'Acme Foods');
      const product = await addProduct(token, {
        ...required(piece.id, 'RCE', 'Rice'),
        description: 'Long grain.',
        categoryId: grains.id,
        preferredSupplierId: acme.id,
        leadTimeDays: 3,
        reorderLevel: 8,
      });
      const changed = (fields: Partial<Product>) => ({
        ...product,
        ...fields,
        updatedAt: expect.stringMatching(ISO_DATE_TIME),
      });

      const priced = await updateProduct(token, product.id, { sellingPrice: 0 });
      expect(priced.status).toBe(200);
      expect(priced.body).toEqual(changed({ sellingPrice: 0 }));

      const tracked = await updateProduct(token, product.id, { tracksExpiry: true });
      expect(tracked.status).toBe(200);
      expect(tracked.body).toEqual(changed({ sellingPrice: 0, tracksExpiry: true }));
      expect(await storedProduct(product.id)).toEqual(tracked.body);
    });

    it('clears the description, the category and the supplier sent as ""', async () => {
      const { token, businessId, piece } = await setUpBusiness();
      const grains = await addCategory(businessId, 'Grains');
      const acme = await addSupplier(token, 'Acme Foods', { leadTimeDays: 12 });
      const product = await addProduct(token, {
        ...required(piece.id, 'RCE', 'Rice'),
        description: 'Long grain.',
        categoryId: grains.id,
        preferredSupplierId: acme.id,
      });

      const res = await updateProduct(token, product.id, {
        description: '',
        categoryId: '',
        preferredSupplierId: '',
      }).expect(200);

      expect(res.body).toEqual({
        ...product,
        description: '',
        categoryId: '',
        categoryName: '',
        preferredSupplierId: '',
        preferredSupplierName: '',
        leadTimeDays: DEFAULT_LEAD_TIME_DAYS,
        leadTimeSource: 'default',
        updatedAt: expect.stringMatching(ISO_DATE_TIME),
      });
      expect(await stored(product.id)).toMatchObject({
        description: '',
        categoryId: null,
        preferredSupplierId: null,
      });
      await expectReadBack(token, res.body as Product);
    });

    it('follows the supplier again after leadTimeDays null, and the default without one', async () => {
      const { token, piece } = await setUpBusiness();
      const acme = await addSupplier(token, 'Acme Foods', { leadTimeDays: 12 });
      const withSupplier = await addProduct(token, {
        ...required(piece.id, 'RCE'),
        preferredSupplierId: acme.id,
        leadTimeDays: 3,
      });
      const alone = await addProduct(token, { ...required(piece.id, 'OIL'), leadTimeDays: 3 });

      const followed = await updateProduct(token, withSupplier.id, { leadTimeDays: null });
      expect(followed.status).toBe(200);
      expect(followed.body).toMatchObject({ leadTimeDays: 12, leadTimeSource: 'supplier' });
      expect((await stored(withSupplier.id)).leadTimeDays).toBeNull();
      await expectReadBack(token, followed.body as Product);

      const defaulted = await updateProduct(token, alone.id, { leadTimeDays: null });
      expect(defaulted.status).toBe(200);
      expect(defaulted.body).toMatchObject({
        leadTimeDays: DEFAULT_LEAD_TIME_DAYS,
        leadTimeSource: 'default',
      });
      await expectReadBack(token, defaulted.body as Product);

      const own = await updateProduct(token, withSupplier.id, { leadTimeDays: 0 });
      expect(own.body).toMatchObject({ leadTimeDays: 0, leadTimeSource: 'product' });
      expect((await stored(withSupplier.id)).leadTimeDays).toBe(0);
    });

    it('checks only the references sent, so a product keeps a supplier deactivated since', async () => {
      const { token, piece } = await setUpBusiness();
      const acme = await addSupplier(token, 'Acme Foods');
      const rice = await addProduct(token, {
        ...required(piece.id, 'RCE'),
        preferredSupplierId: acme.id,
      });
      await deactivateSupplier(token, acme.id);

      const renamed = await updateProduct(token, rice.id, { name: 'Rice 50kg', unitId: piece.id });
      expect(renamed.status).toBe(200);
      expect(renamed.body).toMatchObject({
        name: 'Rice 50kg',
        preferredSupplierId: acme.id,
        preferredSupplierName: 'Acme Foods',
      });

      const resent = await updateProduct(token, rice.id, { preferredSupplierId: acme.id });
      expect(resent.status).toBe(422);
      expect(resent.body).toEqual(
        invalid('preferredSupplierId', REFERENCE_MESSAGES.preferredSupplierId),
      );
      expect(await storedProduct(rice.id)).toEqual(renamed.body);
    });

    it.each(BAD_REFERENCE_CASES)(
      'answers 422 on %s for a record that is %s, and changes nothing',
      async (field, kind) => {
        const business = await setUpBusiness();
        const product = await addProduct(business.token, required(business.piece.id, 'RCE'));
        const before = await stored(product.id);
        const id = await badReference(business, field, kind);

        const res = await updateProduct(business.token, product.id, { [field]: id });

        expect(res.status).toBe(422);
        expect(res.body).toEqual(invalid(field, REFERENCE_MESSAGES[field]));
        expect(await stored(product.id)).toEqual(before);
      },
    );

    it('answers 409 E_PRODUCT_HAS_STOCK for a new unit once the product has a batch, even an empty one, and changes nothing', async () => {
      const { token, businessId, piece } = await setUpBusiness();
      const litre = await unitOf(businessId, 'Litre');
      const rice = await addProduct(token, required(piece.id, 'RCE', 'Rice'));
      await addBatch(rice, 0);
      const before = await stored(rice.id);

      const res = await updateProduct(token, rice.id, { unitId: litre.id, name: 'Palm Oil' });

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('E_PRODUCT_HAS_STOCK'));
      expect(res.body.message).toBe('This product already has stock, so its unit cannot change.');
      expect(await stored(rice.id)).toEqual(before);
      expect((await getProduct(token, rice.id).expect(200)).body).toEqual(rice);
    });

    it('changes the unit of a product with no batch, while another product has stock', async () => {
      const { token, businessId, piece } = await setUpBusiness();
      const litre = await unitOf(businessId, 'Litre');
      const rice = await addProduct(token, required(piece.id, 'RCE', 'Rice'));
      const oil = await addProduct(token, required(piece.id, 'OIL', 'Oil'));
      await addBatch(oil, 4);

      const res = await updateProduct(token, rice.id, { unitId: litre.id }).expect(200);

      expect(res.body).toEqual({
        ...rice,
        unitId: litre.id,
        unitName: 'Litre',
        unitAbbreviation: 'L',
        onHand: 0,
        updatedAt: expect.stringMatching(ISO_DATE_TIME),
      });
      await expectReadBack(token, res.body as Product);
    });

    it.each([
      ['as stored', (id: string) => id],
      ['in capitals', (id: string) => id.toUpperCase()],
    ])(
      'lets a product with stock send its current unit %s, with other changes',
      async (_label, spell) => {
        const { token, piece } = await setUpBusiness();
        const rice = await addProduct(token, required(piece.id, 'RCE', 'Rice'));
        await addBatch(rice, 6);

        const res = await updateProduct(token, rice.id, {
          unitId: spell(piece.id),
          reorderLevel: 9,
        }).expect(200);

        expect(res.body).toEqual({
          ...rice,
          reorderLevel: 9,
          onHand: 6,
          updatedAt: expect.stringMatching(ISO_DATE_TIME),
        });
        await expectReadBack(token, res.body as Product);
      },
    );

    it('lets a product keep its own SKU or change only its case', async () => {
      const { token, piece } = await setUpBusiness();
      const rice = await addProduct(token, required(piece.id, 'rce-50'));

      await updateProduct(token, rice.id, { sku: 'rce-50' }).expect(200);
      const res = await updateProduct(token, rice.id, { sku: 'RCE-50' }).expect(200);

      expect(res.body).toMatchObject({ id: rice.id, sku: 'RCE-50' });
      expect((await stored(rice.id)).sku).toBe('RCE-50');
    });

    it('changes a deactivated product, which stays deactivated', async () => {
      const { token, piece } = await setUpBusiness();
      const rice = await addProduct(token, required(piece.id, 'RCE'));
      await setState(token, rice.id, 'deactivate').expect(200);

      const res = await updateProduct(token, rice.id, { reorderLevel: 12 });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ reorderLevel: 12, isActive: false });
      await expectReadBack(token, res.body as Product);
    });

    it("answers 409 E_SKU_TAKEN for a change onto another product's SKU in another case, and changes nothing", async () => {
      const { token, piece } = await setUpBusiness();
      await addProduct(token, required(piece.id, 'NDL-70'));
      const rice = await addProduct(token, required(piece.id, 'RCE-50'));

      const res = await updateProduct(token, rice.id, { sku: ' ndl-70', name: 'Renamed' });

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('E_SKU_TAKEN'));
      expect(await storedProduct(rice.id)).toEqual(rice);
    });

    it("answers 409 E_SKU_TAKEN for a change onto a deactivated product's SKU", async () => {
      const { token, piece } = await setUpBusiness();
      const noodles = await addProduct(token, required(piece.id, 'NDL-70'));
      await setState(token, noodles.id, 'deactivate').expect(200);
      const rice = await addProduct(token, required(piece.id, 'RCE-50'));

      const res = await updateProduct(token, rice.id, { sku: 'NDL-70' });

      expect(res.status).toBe(409);
      expect(res.body).toEqual(errorBody('E_SKU_TAKEN'));
    });

    it('answers 404 E_NOT_FOUND for an unknown id', async () => {
      const { token } = await setUpBusiness();

      const res = await updateProduct(token, UNKNOWN_ID, { name: 'Rice' }).expect(404);

      expect(res.body).toEqual(errorBody('E_NOT_FOUND'));
    });
  });

  describe('POST /api/products/:id/deactivate and /activate', () => {
    it('deactivates a product, which keeps its SKU and stays in lists and readable with isActive false', async () => {
      const { token, piece } = await setUpBusiness();
      const rice = await addProduct(token, required(piece.id, 'RCE', 'Rice'));

      const res = await setState(token, rice.id, 'deactivate').expect(200);

      expect(res.body).toEqual({
        ...rice,
        isActive: false,
        updatedAt: expect.stringMatching(ISO_DATE_TIME),
      });
      expect(res.body).toEqual(await storedProduct(rice.id));
      const all = await list(token).expect(200);
      expect(metaOf(all).total).toBe(1);
      expect(productsOf(all)).toEqual([res.body]);
      expect((await getProduct(token, rice.id).expect(200)).body).toEqual(res.body);
    });

    it('answers 200 with the unchanged product when deactivate is repeated', async () => {
      const { token, piece } = await setUpBusiness();
      const rice = await addProduct(token, required(piece.id, 'RCE'));

      const first = await setState(token, rice.id, 'deactivate').expect(200);
      const second = await setState(token, rice.id, 'deactivate').expect(200);

      expect(second.body).toEqual(first.body);
      expect(second.body).toEqual(await storedProduct(rice.id));
    });

    it('activates a deactivated product again', async () => {
      const { token, piece } = await setUpBusiness();
      const rice = await addProduct(token, required(piece.id, 'RCE'));
      await setState(token, rice.id, 'deactivate').expect(200);

      const res = await setState(token, rice.id, 'activate').expect(200);

      expect(res.body).toEqual({
        ...rice,
        isActive: true,
        updatedAt: expect.stringMatching(ISO_DATE_TIME),
      });
      expect(res.body).toEqual(await storedProduct(rice.id));
      const active = await list(token, { isActive: 'true' }).expect(200);
      expect(productsOf(active)).toEqual([res.body]);
    });

    it('answers 200 with the unchanged product when activate is called on an active product', async () => {
      const { token, piece } = await setUpBusiness();
      const rice = await addProduct(token, required(piece.id, 'RCE'));
      const before = await storedProduct(rice.id);

      const first = await setState(token, rice.id, 'activate').expect(200);
      const second = await setState(token, rice.id, 'activate').expect(200);

      expect(first.body).toEqual(before);
      expect(second.body).toEqual(before);
      expect(await storedProduct(rice.id)).toEqual(before);
    });

    it.each(['deactivate', 'activate'] as const)(
      '%s answers 404 E_NOT_FOUND for an unknown id',
      async (route) => {
        const { token } = await setUpBusiness();

        const res = await setState(token, UNKNOWN_ID, route).expect(404);

        expect(res.body).toEqual(errorBody('E_NOT_FOUND'));
      },
    );
  });

  describe('another business', () => {
    it('answers 404 for its products on every id route, leaves them out of lists, totals, search and filters, and changes nothing', async () => {
      const mine = await setUpBusiness();
      const stranger = await setUpBusiness();
      const theirGrains = await addCategory(stranger.businessId, 'Grains');
      const theirAcme = await addSupplier(stranger.token, 'Acme Foods');
      const myRice = await addProduct(mine.token, required(mine.piece.id, 'RCE-50', 'Rice'));
      const theirNoodles = await addProduct(stranger.token, {
        ...required(stranger.piece.id, 'NDL-70', 'Instant Noodles'),
        categoryId: theirGrains.id,
        preferredSupplierId: theirAcme.id,
      });
      await setState(stranger.token, theirNoodles.id, 'deactivate').expect(200);
      const theirRice = await addProduct(stranger.token, {
        ...required(stranger.piece.id, 'RCE-50', 'Rice'),
        categoryId: theirGrains.id,
      });
      const theirIds = [theirNoodles.id, theirRice.id];
      const before = [await stored(theirNoodles.id), await stored(theirRice.id)];

      for (const id of theirIds) {
        const calls = [
          ['get', () => getProduct(mine.token, id)],
          ['patch', () => updateProduct(mine.token, id, { name: 'Hijacked' })],
          ['deactivate', () => setState(mine.token, id, 'deactivate')],
          ['activate', () => setState(mine.token, id, 'activate')],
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

      const all = await list(mine.token).expect(200);
      expect(productsOf(all)).toEqual([await storedProduct(myRice.id)]);
      expect(metaOf(all).total).toBe(1);
      const queries: Record<string, string>[] = [
        { search: 'noodles' },
        { search: 'ndl' },
        { isActive: 'false' },
        { categoryId: theirGrains.id },
        { supplierId: theirAcme.id },
      ];
      for (const query of queries) {
        const res = await list(mine.token, query).expect(200);
        expect({ query, body: res.body }).toEqual({ query, body: emptyPage });
      }
      const rices = await list(mine.token, { search: 'rce-50' }).expect(200);
      expect(productsOf(rices).map(({ id }) => id)).toEqual([myRice.id]);
      expect(metaOf(rices).total).toBe(1);
      const low = await list(mine.token, { lowStock: 'true' }).expect(200);
      expect(productsOf(low).map(({ id }) => id)).toEqual([myRice.id]);
      expect(metaOf(low).total).toBe(1);
      expect([await stored(theirNoodles.id), await stored(theirRice.id)]).toEqual(before);
    });
  });

  describe('access', () => {
    const routes = (id: string, unitId: string) =>
      [
        { method: 'get', path: '/api/products', body: undefined },
        {
          method: 'post',
          path: '/api/products',
          body: { sku: 'NOPE', name: 'Nope', unitId, sellingPrice: 1 },
        },
        { method: 'get', path: `/api/products/${id}`, body: undefined },
        { method: 'patch', path: `/api/products/${id}`, body: { name: 'Nope' } },
        { method: 'post', path: `/api/products/${id}/deactivate`, body: undefined },
        { method: 'post', path: `/api/products/${id}/activate`, body: undefined },
      ] as const;
    const writes = (id: string, unitId: string) =>
      routes(id, unitId).filter(({ method }) => method !== 'get');

    function send(route: ReturnType<typeof routes>[number], token?: string) {
      const req = http()[route.method](route.path);
      if (token) req.set('Authorization', bearer(token));
      return route.body ? req.send(route.body) : req;
    }

    it('answers 401 E_UNAUTHENTICATED without a token on every route', async () => {
      for (const route of routes(UNKNOWN_ID, UNKNOWN_ID)) {
        const res = await send(route);
        expect({ route: `${route.method} ${route.path}`, status: res.status }).toEqual({
          route: `${route.method} ${route.path}`,
          status: 401,
        });
        expect(res.body).toEqual(errorBody('E_UNAUTHENTICATED'));
      }
    });

    it('answers 403 E_FORBIDDEN to staff on every write, and changes nothing', async () => {
      const { token, businessId, piece } = await setUpBusiness();
      const staff = await signInAs(businessId, 'staff');
      const rice = await addProduct(token, required(piece.id, 'RCE'));
      const oil = await addProduct(token, required(piece.id, 'OIL'));
      await setState(token, rice.id, 'deactivate').expect(200);
      const before = [await stored(rice.id), await stored(oil.id)];

      for (const id of [rice.id, oil.id]) {
        for (const route of writes(id, piece.id)) {
          const res = await send(route, staff);
          expect({ route: `${route.method} ${route.path}`, status: res.status }).toEqual({
            route: `${route.method} ${route.path}`,
            status: 403,
          });
          expect(res.body).toEqual(errorBody('E_FORBIDDEN'));
        }
      }

      expect([await stored(rice.id), await stored(oil.id)]).toEqual(before);
      expect(metaOf(await list(token).expect(200)).total).toBe(2);
    });

    it('lets staff list and get products', async () => {
      const { token, businessId, piece } = await setUpBusiness();
      const staff = await signInAs(businessId, 'staff');
      const rice = await addProduct(token, required(piece.id, 'RCE'));

      const all = await list(staff).expect(200);
      expect(all.body).toEqual({ data: [rice], meta: { page: 1, limit: 20, total: 1 } });
      expect((await getProduct(staff, rice.id).expect(200)).body).toEqual(rice);
    });

    it('lets a manager create, change, deactivate and activate products', async () => {
      const { businessId, piece } = await setUpBusiness();
      const manager = await signInAs(businessId, 'manager');

      const created = await createProduct(manager, required(piece.id, 'RCE', 'Rice'));
      expect(created.status).toBe(201);
      const id = (created.body as Product).id;
      await updateProduct(manager, id, { name: 'Rice 50kg', sellingPrice: 4500000 }).expect(200);
      expect((await setState(manager, id, 'deactivate').expect(200)).body).toMatchObject({
        isActive: false,
      });
      expect((await setState(manager, id, 'activate').expect(200)).body).toMatchObject({
        isActive: true,
      });

      expect(await storedProduct(id)).toMatchObject({
        name: 'Rice 50kg',
        sellingPrice: 4500000,
        isActive: true,
      });
      expect((await stored(id)).businessId).toBe(businessId);
    });
  });

  describe('validation', () => {
    it.each([
      ['isActive=yes', 'isActive', 'Must be true or false'],
      ['isActive=', 'isActive', 'Must not be blank'],
      ['isActive=true&isActive=false', 'isActive', 'Must be a single value'],
      ['categoryId=grains', 'categoryId', ID_MESSAGE],
      ['categoryId=', 'categoryId', ID_MESSAGE],
      ['categoryId=00000000-0000-0000-0000-000000000000', 'categoryId', ID_MESSAGE],
      ['supplierId=0190f1a2-7b3c-0d4e-8f50-123456789abc', 'supplierId', ID_MESSAGE],
      ['supplierId=', 'supplierId', ID_MESSAGE],
      ['search=%20%20', 'search', 'Must not be blank'],
      ['search=%C2%85', 'search', 'Must not be blank'],
      [`search=${'a'.repeat(101)}`, 'search', 'Must be at most 100 characters'],
      ['search=rice&search=oil', 'search', 'Must be text'],
      ['limit=101', 'limit', 'Must be at most 100'],
      ['limit=0', 'limit', 'Must be at least 1'],
      ['page=0', 'page', 'Must be at least 1'],
      ['page=', 'page', 'Must not be blank'],
      ['lowStock=yes', 'lowStock', 'Must be true or false'],
      ['lowStock=', 'lowStock', 'Must not be blank'],
      ['lowStock=true&lowStock=false', 'lowStock', 'Must be a single value'],
      [`businessId=${UNKNOWN_ID}`, 'businessId', 'Unknown field'],
    ])('answers 422 for the list query %s', async (query, field, message) => {
      const { token } = await setUpBusiness();

      const res = await http()
        .get(`/api/products?${query}`)
        .set('Authorization', bearer(token))
        .expect(422);

      expect(res.body).toEqual(invalid(field, message));
    });

    it.each([
      'not-a-uuid',
      '0190f1a2-7b3c-0d4e-8f50-123456789abc',
      '00000000-0000-0000-0000-000000000000',
    ])('answers 422 for the id %s on every id route', async (id) => {
      const { token } = await setUpBusiness();
      const calls = [
        ['get', () => getProduct(token, id)],
        ['patch', () => updateProduct(token, id, { name: 'Rice' })],
        ['deactivate', () => setState(token, id, 'deactivate')],
        ['activate', () => setState(token, id, 'activate')],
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
      [{ sku: '   ' }, 'sku', 'Must not be blank'],
      [{ sku: '\u0085' }, 'sku', 'Must not be blank'],
      [{ sku: 's'.repeat(65) }, 'sku', 'Must be at most 64 characters'],
      [{ sku: 'RCE\u0000' }, 'sku', 'Must not contain a null character'],
      [{ sku: null }, 'sku', 'Must be text'],
      [{ name: '  ' }, 'name', 'Must not be blank'],
      [{ name: '\u0085\t' }, 'name', 'Must not be blank'],
      [{ name: 'n'.repeat(121) }, 'name', 'Must be at most 120 characters'],
      [{ name: 'Rice\u0000' }, 'name', 'Must not contain a null character'],
      [{ name: 7 }, 'name', 'Must be text'],
      [{ description: 'd'.repeat(1001) }, 'description', 'Must be at most 1000 characters'],
      [{ description: null }, 'description', 'Must be text'],
      [{ categoryId: 'grains' }, 'categoryId', ID_MESSAGE],
      [{ categoryId: null }, 'categoryId', ID_MESSAGE],
      [{ unitId: '' }, 'unitId', ID_MESSAGE],
      [{ unitId: '00000000-0000-0000-0000-000000000000' }, 'unitId', ID_MESSAGE],
      [{ preferredSupplierId: 'acme' }, 'preferredSupplierId', ID_MESSAGE],
      [{ sellingPrice: -1 }, 'sellingPrice', 'Must be zero or more'],
      [{ sellingPrice: 12.5 }, 'sellingPrice', 'Must be a whole number'],
      [{ sellingPrice: '1250' }, 'sellingPrice', 'Must be a whole number'],
      [{ sellingPrice: MAX_PRICE + 2 }, 'sellingPrice', `Must be at most ${MAX_PRICE}`],
      [{ sellingPrice: null }, 'sellingPrice', 'Must be a whole number'],
      [{ costPrice: -1 }, 'costPrice', 'Must be zero or more'],
      [{ costPrice: MAX_PRICE + 2 }, 'costPrice', `Must be at most ${MAX_PRICE}`],
      [{ leadTimeDays: -1 }, 'leadTimeDays', 'Must be at least 0'],
      [{ leadTimeDays: 366 }, 'leadTimeDays', 'Must be at most 365'],
      [{ leadTimeDays: null }, 'leadTimeDays', 'Must be a whole number'],
      [{ tracksExpiry: 'yes' }, 'tracksExpiry', 'Must be true or false'],
      [{ shelfLifeDays: 3651 }, 'shelfLifeDays', 'Must be at most 3650'],
      [{ shelfLifeDays: -1 }, 'shelfLifeDays', 'Must be at least 0'],
      [{ reorderLevel: -1 }, 'reorderLevel', 'Must be zero or more'],
      [{ reorderLevel: MAX_INT4 + 1 }, 'reorderLevel', `Must be at most ${MAX_INT4}`],
      [{ isActive: false }, 'isActive', 'Unknown field'],
      [{ businessId: UNKNOWN_ID }, 'businessId', 'Unknown field'],
      [{ onHand: 5 }, 'onHand', 'Unknown field'],
    ])('answers 422 for the create body change %j', async (change, field, message) => {
      const { token, piece } = await setUpBusiness();

      const res = await createProduct(token, { ...required(piece.id, 'RCE'), ...change }).expect(
        422,
      );

      expect(res.body).toEqual(invalid(field, message));
      expect((await list(token).expect(200)).body).toEqual(emptyPage);
    });

    it('answers 422 naming each required field when the create body is empty', async () => {
      const { token } = await setUpBusiness();

      const res = await createProduct(token, {}).expect(422);

      expect(res.body).toEqual(
        errorBody(
          'E_VALIDATION',
          ['sku', 'name', 'unitId', 'sellingPrice'].map((field) => ({
            field,
            message: 'Required',
          })),
        ),
      );
    });

    it.each<[Record<string, unknown>, string, string]>([
      [{}, '', EMPTY_UPDATE_MESSAGE],
      [{ sku: '' }, 'sku', 'Must not be blank'],
      [{ sku: null }, 'sku', 'Must be text'],
      [{ name: '' }, 'name', 'Must not be blank'],
      [{ description: 'd'.repeat(1001) }, 'description', 'Must be at most 1000 characters'],
      [{ categoryId: null }, 'categoryId', ID_MESSAGE],
      [{ unitId: '' }, 'unitId', ID_MESSAGE],
      [{ unitId: null }, 'unitId', ID_MESSAGE],
      [{ preferredSupplierId: null }, 'preferredSupplierId', ID_MESSAGE],
      [{ sellingPrice: -1 }, 'sellingPrice', 'Must be zero or more'],
      [{ costPrice: null }, 'costPrice', 'Must be a whole number'],
      [{ leadTimeDays: 366 }, 'leadTimeDays', 'Must be at most 365'],
      [{ leadTimeDays: '7' }, 'leadTimeDays', 'Must be a whole number'],
      [{ tracksExpiry: null }, 'tracksExpiry', 'Must be true or false'],
      [{ shelfLifeDays: 2.5 }, 'shelfLifeDays', 'Must be a whole number'],
      [{ reorderLevel: null }, 'reorderLevel', 'Must be a whole number'],
      [{ name: 'Rice', isActive: false }, 'isActive', 'Unknown field'],
      [{ name: 'Rice', businessId: UNKNOWN_ID }, 'businessId', 'Unknown field'],
    ])('answers 422 for the update body %j, and changes nothing', async (body, field, message) => {
      const { token, piece } = await setUpBusiness();
      const rice = await addProduct(token, { ...required(piece.id, 'RCE'), leadTimeDays: 3 });
      const before = await stored(rice.id);

      const res = await updateProduct(token, rice.id, body).expect(422);

      expect(res.body).toEqual(invalid(field, message));
      expect(await stored(rice.id)).toEqual(before);
    });
  });

  describe('Swagger', () => {
    interface Content {
      example?: { details?: ErrorDetail[]; code?: string };
      examples?: Record<
        string,
        { summary: string; value: { details?: ErrorDetail[]; code?: string } }
      >;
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

    const hasNull = (value: unknown): boolean =>
      value === null ||
      (typeof value === 'object' && Object.values(value as object).some((child) => hasNull(child)));

    it.each([
      ['/api/products', 'get', ['200', '401', '422', '500']],
      ['/api/products', 'post', ['201', '401', '403', '409', '422', '500']],
      ['/api/products/{id}', 'get', ['200', '401', '404', '422', '500']],
      ['/api/products/{id}', 'patch', ['200', '401', '403', '404', '409', '422', '500']],
      ['/api/products/{id}/deactivate', 'post', ['200', '401', '403', '404', '422', '500']],
      ['/api/products/{id}/activate', 'post', ['200', '401', '403', '404', '422', '500']],
    ])('documents %s %s with an example for every status', async (path, method, statuses) => {
      const operation = (await docs()).paths[path]?.[method];
      if (!operation) throw new Error(`${method} ${path} is not documented`);

      expect(Object.keys(operation.responses).sort()).toEqual(statuses);
      expect(operation.tags).toEqual(['products']);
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
        const conflict = operation.responses['409']?.content['application/json'];
        const codes = conflict?.example
          ? [conflict.example.code]
          : Object.values(conflict?.examples ?? {}).map(({ value }) => value.code);
        expect(codes).toEqual(
          method === 'patch' ? ['E_SKU_TAKEN', 'E_PRODUCT_HAS_STOCK'] : ['E_SKU_TAKEN'],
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
      if (method === 'post' && !path.includes('{id}')) {
        expect(invalidFields).toEqual(
          expect.arrayContaining(['sku', 'categoryId', 'unitId', 'preferredSupplierId']),
        );
      }
      expect(hasNull(operation)).toBe(false);
    });

    it('documents the list filters and the empty body example of PATCH', async () => {
      const paths = (await docs()).paths;

      const query = paths['/api/products']?.get?.parameters ?? [];
      expect(query.map(({ name, in: where }) => `${where}:${name}`).sort()).toEqual([
        'query:categoryId',
        'query:isActive',
        'query:limit',
        'query:lowStock',
        'query:page',
        'query:search',
        'query:supplierId',
      ]);
      for (const name of ['isActive', 'lowStock']) {
        expect(query.find((parameter) => parameter.name === name)?.schema).toMatchObject({
          type: 'boolean',
        });
      }
      for (const name of ['categoryId', 'supplierId']) {
        expect(query.find((parameter) => parameter.name === name)?.schema).toMatchObject({
          type: 'string',
          format: 'uuid',
        });
      }
      expect(query.find(({ name }) => name === 'search')?.schema).toMatchObject({
        type: 'string',
        maxLength: 100,
      });

      const content =
        paths['/api/products/{id}']?.patch?.responses['422']?.content['application/json'];
      expect(
        Object.entries(content?.examples ?? {}).map(([name, { summary }]) => [name, summary]),
      ).toContainEqual(['E_VALIDATION', EMPTY_UPDATE_MESSAGE]);
    });

    it('describes onHand, the unit lock and the default lead time from its constant', async () => {
      const paths = (await docs()).paths;

      const get = paths['/api/products/{id}']?.get?.description ?? '';
      expect(get).toContain('onHand');
      expect(get).toContain(`else ${DEFAULT_LEAD_TIME_DAYS},`);
      expect(paths['/api/products']?.get?.description).toContain('lowStock');
      expect(paths['/api/products/{id}']?.patch?.description).toContain('409 E_PRODUCT_HAS_STOCK');
    });

    it('documents the Product response and strict bodies with the field limits', async () => {
      const doc = await docs();

      const product = doc.components.schemas.Product;
      expect(Object.keys(product?.properties ?? {}).sort()).toEqual([...PRODUCT_FIELDS].sort());
      expect(product?.properties?.onHand).toMatchObject({ type: 'integer', minimum: 0 });
      expect(product?.properties?.leadTimeSource).toMatchObject({
        enum: ['product', 'supplier', 'default'],
      });

      const create = bodySchema(doc, doc.paths['/api/products']?.post);
      const update = bodySchema(doc, doc.paths['/api/products/{id}']?.patch);
      expect(create.required?.sort()).toEqual(['name', 'sellingPrice', 'sku', 'unitId']);
      expect(update.required ?? []).toEqual([]);
      for (const body of [create, update]) {
        expect(body.additionalProperties).toBe(false);
        expect(Object.keys(body.properties ?? {}).sort()).toEqual([...BODY_FIELDS].sort());
        expect(body.properties).toMatchObject({
          sku: { type: 'string', maxLength: 64 },
          name: { type: 'string', maxLength: 120 },
          description: { type: 'string', maxLength: 1000 },
          categoryId: { type: 'string' },
          unitId: { type: 'string', format: 'uuid' },
          sellingPrice: { type: 'integer', minimum: 0, maximum: MAX_PRICE },
          costPrice: { type: 'integer', minimum: 0, maximum: MAX_PRICE },
          preferredSupplierId: { type: 'string' },
          tracksExpiry: { type: 'boolean' },
          shelfLifeDays: { type: 'integer', minimum: 0, maximum: 3650 },
          reorderLevel: { type: 'integer', minimum: 0, maximum: MAX_INT4 },
        });
      }
      const leadTime = { type: 'integer', minimum: 0, maximum: 365 };
      expect(create.properties?.leadTimeDays).toMatchObject(leadTime);
      expect(create.properties?.leadTimeDays).not.toHaveProperty('nullable');
      expect(update.properties?.leadTimeDays).toMatchObject({ ...leadTime, nullable: true });
    });
  });
});
