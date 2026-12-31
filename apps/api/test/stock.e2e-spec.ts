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
import { batches, categories, products, units } from '../src/database/schema/index.js';
import type { Product } from '../src/products/index.js';
import type { StockItem } from '../src/stock/index.js';
import { bearer, FAST_PASSWORD_HASHER, login, registerOwner } from './support/auth.js';
import { useTestApp } from './support/test-app.js';
import { addUser } from './support/users.js';

const UNKNOWN_ID = '0190f1a2-7b3c-7d4e-8f50-123456789abc';
const ID_MESSAGE = 'Must be a UUID';
const MAX_INT4 = 2_147_483_647;
const RECEIVED_DATE = '2026-12-01';
const STOCK_ITEM_FIELDS = [
  'productId',
  'sku',
  'name',
  'unitAbbreviation',
  'reorderLevel',
  'onHand',
  'nearestExpiry',
  'stockValue',
  'isLowStock',
];

const emailFor = (label: string): string => `stock-${label}-${randomUUID()}@example.com`;

function errorBody(code: ErrorCode, details: ErrorDetail[] = []) {
  return { statusCode: ERROR_STATUS[code], code, message: ERROR_MESSAGES[code], details };
}

const invalid = (field: string, message: string) => errorBody('E_VALIDATION', [{ field, message }]);
const emptyPage = { data: [], meta: { page: 1, limit: 20, total: 0 } };

interface Business {
  token: string;
  businessId: string;
  pieceId: string;
}

interface BatchFields {
  remaining: number;
  unitCost?: number;
  expiryDate?: string;
}

describe('Stock (e2e)', () => {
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

  async function setUpBusiness(): Promise<Business> {
    const owner = await registerOwner(ctx.app, { email: emailFor('owner') });
    const piece = await unitOf(owner.business.id, 'Piece');
    return { token: owner.accessToken, businessId: owner.business.id, pieceId: piece.id };
  }

  async function signInAs(businessId: string, role: 'manager' | 'staff'): Promise<string> {
    const user = await addUser(ctx.app, businessId, { role, email: emailFor(role) });
    return (await login(ctx.app, user.email, user.password)).accessToken;
  }

  const list = (token: string, query: Record<string, string> = {}) =>
    http().get('/api/stock').query(query).set('Authorization', bearer(token));

  const itemsOf = (res: { body: unknown }) => (res.body as Paginated<StockItem>).data;
  const namesOf = (res: { body: unknown }) => itemsOf(res).map(({ name }) => name);
  const metaOf = (res: { body: unknown }) => (res.body as Paginated<StockItem>).meta;

  async function addProduct(
    business: Business,
    sku: string,
    name: string,
    fields: Record<string, unknown> = {},
  ): Promise<Product> {
    const res = await http()
      .post('/api/products')
      .set('Authorization', bearer(business.token))
      .send({ sku, name, unitId: business.pieceId, sellingPrice: 1250, ...fields })
      .expect(201);
    return res.body as Product;
  }

  async function addCategory(businessId: string, name: string) {
    const [category] = await ctx.db.insert(categories).values({ businessId, name }).returning();
    if (!category) throw new Error('Inserting the category returned no row');
    return category;
  }

  // Inserted directly, so these tests do not depend on the receiving route.
  async function addBatch(
    product: Product,
    { remaining, unitCost = 100, expiryDate }: BatchFields,
  ) {
    const [row] = await ctx.db.select().from(products).where(eq(products.id, product.id));
    if (!row) throw new Error(`No product ${product.id}`);
    await ctx.db.insert(batches).values({
      businessId: row.businessId,
      productId: product.id,
      batchCode: `B-${randomUUID()}`,
      quantityReceived: remaining + 1,
      quantityRemaining: remaining,
      unitCost,
      receivedDate: RECEIVED_DATE,
      expiryDate,
    });
  }

  // The stock item as the API should answer it, rebuilt from the stored rows.
  async function storedItem(productId: string): Promise<StockItem> {
    const [row] = await ctx.db
      .select({ product: products, abbreviation: units.abbreviation })
      .from(products)
      .innerJoin(units, eq(units.id, products.unitId))
      .where(eq(products.id, productId));
    if (!row) throw new Error(`No product ${productId}`);
    const own = await ctx.db.select().from(batches).where(eq(batches.productId, productId));
    const onHand = own.reduce((total, batch) => total + batch.quantityRemaining, 0);
    const expiries = own
      .filter((batch) => batch.quantityRemaining > 0 && batch.expiryDate !== null)
      .map((batch) => batch.expiryDate ?? '')
      .sort();
    return {
      productId,
      sku: row.product.sku,
      name: row.product.name,
      unitAbbreviation: row.abbreviation,
      reorderLevel: row.product.reorderLevel,
      onHand,
      nearestExpiry: expiries[0] ?? '',
      stockValue: own.reduce((total, batch) => total + batch.quantityRemaining * batch.unitCost, 0),
      isLowStock: onHand <= row.product.reorderLevel,
    };
  }

  async function expectStored(res: { body: unknown }): Promise<void> {
    for (const item of itemsOf(res)) {
      expect(item).toEqual(await storedItem(item.productId));
    }
  }

  describe('GET /api/stock', () => {
    it('answers 200 with an empty page for a business with no products', async () => {
      const { token } = await setUpBusiness();

      const res = await list(token).expect(200);

      expect(res.body).toEqual(emptyPage);
    });

    it('answers each product with the stock its batches hold, ordered by name ignoring case', async () => {
      const business = await setUpBusiness();
      const carton = await unitOf(business.businessId, 'Carton');
      const rice = await addProduct(business, 'RCE-50', 'Rice', { reorderLevel: 10 });
      const beans = await addProduct(business, 'BNS', 'beans', { unitId: carton.id });
      const oil = await addProduct(business, 'OIL-5', 'Oil', { reorderLevel: 1 });
      await addBatch(rice, { remaining: 4, unitCost: 250, expiryDate: '2027-03-01' });
      await addBatch(rice, { remaining: 0, unitCost: 999, expiryDate: '2027-01-15' });
      await addBatch(rice, { remaining: 3, unitCost: 300, expiryDate: '2027-02-10' });
      await addBatch(rice, { remaining: 2, unitCost: 100 });
      await addBatch(oil, { remaining: 5, unitCost: 1000 });

      const res = await list(business.token).expect(200);

      expect(res.body).toEqual({
        data: [
          {
            productId: beans.id,
            sku: 'BNS',
            name: 'beans',
            unitAbbreviation: 'ctn',
            reorderLevel: 0,
            onHand: 0,
            nearestExpiry: '',
            stockValue: 0,
            isLowStock: true,
          },
          {
            productId: oil.id,
            sku: 'OIL-5',
            name: 'Oil',
            unitAbbreviation: 'pc',
            reorderLevel: 1,
            onHand: 5,
            nearestExpiry: '',
            stockValue: 5000,
            isLowStock: false,
          },
          {
            productId: rice.id,
            sku: 'RCE-50',
            name: 'Rice',
            unitAbbreviation: 'pc',
            reorderLevel: 10,
            onHand: 9,
            nearestExpiry: '2027-02-10',
            stockValue: 2100,
            isLowStock: true,
          },
        ],
        meta: { page: 1, limit: 20, total: 3 },
      });
      for (const item of itemsOf(res)) {
        expect(Object.keys(item).sort()).toEqual([...STOCK_ITEM_FIELDS].sort());
      }
      await expectStored(res);
    });

    it('answers nearestExpiry "" when only empty batches carry an expiry date', async () => {
      const business = await setUpBusiness();
      const milk = await addProduct(business, 'MLK', 'Milk', { tracksExpiry: true });
      await addBatch(milk, { remaining: 0, expiryDate: '2027-01-05' });
      await addBatch(milk, { remaining: 4 });

      const res = await list(business.token).expect(200);

      expect(itemsOf(res)).toEqual([
        expect.objectContaining({ productId: milk.id, onHand: 4, nearestExpiry: '' }),
      ]);
      await expectStored(res);
    });

    it('sums onHand and stockValue past the integer range of one batch', async () => {
      const business = await setUpBusiness();
      const rice = await addProduct(business, 'RCE', 'Rice');
      await addBatch(rice, { remaining: MAX_INT4 - 1, unitCost: 1_000_000 });
      await addBatch(rice, { remaining: MAX_INT4 - 1, unitCost: 1 });

      const res = await list(business.token).expect(200);

      expect(itemsOf(res)[0]).toMatchObject({
        onHand: 2 * (MAX_INT4 - 1),
        stockValue: (MAX_INT4 - 1) * 1_000_001,
      });
      await expectStored(res);
    });

    it('orders products that share a name ignoring case by id', async () => {
      const business = await setUpBusiness();
      for (const [sku, name] of [
        ['RICE-1', 'rice'],
        ['RICE-2', 'Rice'],
        ['RICE-3', 'RICE'],
      ] as const) {
        await addProduct(business, sku, name);
      }

      const ids = itemsOf(await list(business.token).expect(200)).map(({ productId }) => productId);

      expect(ids).toHaveLength(3);
      expect(ids).toEqual([...ids].sort());
    });

    it('pages through the list: the first page, the last page and a page past the end', async () => {
      const business = await setUpBusiness();
      const names = ['Product A', 'Product B', 'Product C', 'Product D', 'Product E'];
      for (const name of [...names].reverse()) {
        await addProduct(business, name.replace(' ', '-'), name);
      }
      const meta = (page: number) => ({ page, limit: 2, total: names.length });

      const first = await list(business.token, { page: '1', limit: '2' }).expect(200);
      expect(namesOf(first)).toEqual(names.slice(0, 2));
      expect(metaOf(first)).toEqual(meta(1));

      const last = await list(business.token, { page: '3', limit: '2' }).expect(200);
      expect(namesOf(last)).toEqual(['Product E']);
      expect(metaOf(last)).toEqual(meta(3));

      const past = await list(business.token, { page: '4', limit: '2' }).expect(200);
      expect(namesOf(past)).toEqual([]);
      expect(metaOf(past)).toEqual(meta(4));
    });

    it('filters by lowStock: true at or below the reorder level, false above it', async () => {
      const business = await setUpBusiness();
      const below = await addProduct(business, 'BLW', 'Below', { reorderLevel: 5 });
      const level = await addProduct(business, 'LVL', 'At level', { reorderLevel: 5 });
      const above = await addProduct(business, 'ABV', 'Above', { reorderLevel: 5 });
      await addProduct(business, 'NON', 'No stock, level 0');
      await addBatch(below, { remaining: 4 });
      await addBatch(level, { remaining: 2 });
      await addBatch(level, { remaining: 3 });
      await addBatch(above, { remaining: 6 });

      const low = await list(business.token, { lowStock: 'true' }).expect(200);
      expect(namesOf(low)).toEqual(['At level', 'Below', 'No stock, level 0']);
      expect(metaOf(low).total).toBe(3);
      expect(itemsOf(low).map(({ isLowStock }) => isLowStock)).toEqual([true, true, true]);
      await expectStored(low);

      const high = await list(business.token, { lowStock: 'false' }).expect(200);
      expect(namesOf(high)).toEqual(['Above']);
      expect(metaOf(high).total).toBe(1);
      expect(itemsOf(high)[0]).toMatchObject({ onHand: 6, reorderLevel: 5, isLowStock: false });
    });

    it('filters by isActive', async () => {
      const business = await setUpBusiness();
      const beans = await addProduct(business, 'BNS', 'Beans');
      await addProduct(business, 'OIL', 'Oil');
      await http()
        .post(`/api/products/${beans.id}/deactivate`)
        .set('Authorization', bearer(business.token))
        .expect(200);

      const inactive = await list(business.token, { isActive: 'false' }).expect(200);
      expect(namesOf(inactive)).toEqual(['Beans']);
      expect(metaOf(inactive).total).toBe(1);

      const active = await list(business.token, { isActive: 'true' }).expect(200);
      expect(namesOf(active)).toEqual(['Oil']);
      expect(metaOf(active).total).toBe(1);
    });

    it('filters by categoryId', async () => {
      const business = await setUpBusiness();
      const grains = await addCategory(business.businessId, 'Grains');
      const oils = await addCategory(business.businessId, 'Oils');
      await addProduct(business, 'RCE', 'Rice', { categoryId: grains.id });
      await addProduct(business, 'OIL', 'Oil', { categoryId: oils.id });
      await addProduct(business, 'BNS', 'Beans', { categoryId: grains.id });
      await addProduct(business, 'SLT', 'Salt');

      const grainsOnly = await list(business.token, { categoryId: grains.id.toUpperCase() }).expect(
        200,
      );
      expect(namesOf(grainsOnly)).toEqual(['Beans', 'Rice']);
      expect(metaOf(grainsOnly).total).toBe(2);

      const unknown = await list(business.token, { categoryId: UNKNOWN_ID }).expect(200);
      expect(unknown.body).toEqual(emptyPage);
    });

    it('searches part of the name or the SKU in any case, tidied like the stored name', async () => {
      const business = await setUpBusiness();
      await addProduct(business, 'NDL-70', 'Instant  Noodles');
      await addProduct(business, 'RCE-50', 'Rice');
      await addProduct(business, 'CAF-1', 'Café Latte');

      const byName = await list(business.token, { search: ' instant \t NOODLES ' }).expect(200);
      expect(namesOf(byName)).toEqual(['Instant Noodles']);
      expect(metaOf(byName).total).toBe(1);

      const bySku = await list(business.token, { search: 'rce-' }).expect(200);
      expect(namesOf(bySku)).toEqual(['Rice']);

      const accented = await list(business.token, { search: 'café' }).expect(200);
      expect(namesOf(accented)).toEqual(['Café Latte']);

      const literal = await list(business.token, { search: '%' }).expect(200);
      expect(literal.body).toEqual(emptyPage);
    });

    it('combines the filters', async () => {
      const business = await setUpBusiness();
      const grains = await addCategory(business.businessId, 'Grains');
      const fields = { categoryId: grains.id, reorderLevel: 3 };
      await addProduct(business, 'RCE-1', 'Rice Long', fields);
      const stocked = await addProduct(business, 'RCE-2', 'Rice Short', fields);
      const off = await addProduct(business, 'RCE-3', 'Rice Brown', fields);
      await addProduct(business, 'RCE-4', 'Rice Wild', { reorderLevel: 3 });
      await addProduct(business, 'BNS', 'Beans', fields);
      await addBatch(stocked, { remaining: 4 });
      await http()
        .post(`/api/products/${off.id}/deactivate`)
        .set('Authorization', bearer(business.token))
        .expect(200);

      const res = await list(business.token, {
        search: 'rice',
        categoryId: grains.id,
        isActive: 'true',
        lowStock: 'true',
      }).expect(200);

      expect(namesOf(res)).toEqual(['Rice Long']);
      expect(metaOf(res).total).toBe(1);
    });
  });

  describe('another business', () => {
    it('leaves its products and stock out of lists, totals and filters', async () => {
      const mine = await setUpBusiness();
      const stranger = await setUpBusiness();
      const theirGrains = await addCategory(stranger.businessId, 'Grains');
      const myRice = await addProduct(mine, 'RCE-50', 'Rice');
      const theirRice = await addProduct(stranger, 'RCE-50', 'Rice', {
        categoryId: theirGrains.id,
        reorderLevel: 100,
      });
      const theirOil = await addProduct(stranger, 'OIL', 'Oil');
      await addBatch(myRice, { remaining: 2, unitCost: 10 });
      await addBatch(theirRice, { remaining: 50, unitCost: 500, expiryDate: '2027-01-01' });
      await addBatch(theirOil, { remaining: 9 });

      const all = await list(mine.token).expect(200);
      expect(all.body).toEqual({
        data: [await storedItem(myRice.id)],
        meta: { page: 1, limit: 20, total: 1 },
      });
      expect(itemsOf(all)[0]).toMatchObject({ onHand: 2, stockValue: 20, nearestExpiry: '' });
      const queries: Record<string, string>[] = [
        { search: 'oil' },
        { categoryId: theirGrains.id },
        { lowStock: 'true' },
        { isActive: 'false' },
      ];
      for (const query of queries) {
        const res = await list(mine.token, query).expect(200);
        expect({ query, body: res.body }).toEqual({ query, body: emptyPage });
      }
      const theirs = await list(stranger.token).expect(200);
      expect(metaOf(theirs).total).toBe(2);
    });
  });

  describe('access', () => {
    it('answers 401 E_UNAUTHENTICATED without a token or with a malformed one', async () => {
      const missing = await http().get('/api/stock').expect(401);
      expect(missing.body).toEqual(errorBody('E_UNAUTHENTICATED'));

      const malformed = await list('not-a-token').expect(401);
      expect(malformed.body).toEqual(errorBody('E_UNAUTHENTICATED'));
    });

    it('lets the owner, a manager and staff read the same stock', async () => {
      const business = await setUpBusiness();
      const rice = await addProduct(business, 'RCE', 'Rice');
      await addBatch(rice, { remaining: 3 });
      const manager = await signInAs(business.businessId, 'manager');
      const staff = await signInAs(business.businessId, 'staff');

      const owner = await list(business.token).expect(200);
      expect(metaOf(owner).total).toBe(1);
      for (const [role, token] of [
        ['manager', manager],
        ['staff', staff],
      ] as const) {
        const res = await list(token).expect(200);
        expect({ role, body: res.body }).toEqual({ role, body: owner.body });
      }
    });
  });

  describe('validation', () => {
    it.each([
      ['lowStock=yes', 'lowStock', 'Must be true or false'],
      ['lowStock=', 'lowStock', 'Must not be blank'],
      ['lowStock=true&lowStock=false', 'lowStock', 'Must be a single value'],
      ['isActive=1', 'isActive', 'Must be true or false'],
      ['isActive=', 'isActive', 'Must not be blank'],
      ['categoryId=grains', 'categoryId', ID_MESSAGE],
      ['categoryId=', 'categoryId', ID_MESSAGE],
      ['categoryId=00000000-0000-0000-0000-000000000000', 'categoryId', ID_MESSAGE],
      ['search=%20%20', 'search', 'Must not be blank'],
      ['search=%C2%85', 'search', 'Must not be blank'],
      [`search=${'a'.repeat(101)}`, 'search', 'Must be at most 100 characters'],
      ['search=rice&search=oil', 'search', 'Must be text'],
      ['limit=101', 'limit', 'Must be at most 100'],
      ['limit=0', 'limit', 'Must be at least 1'],
      ['limit=', 'limit', 'Must not be blank'],
      ['page=0', 'page', 'Must be at least 1'],
      ['page=', 'page', 'Must not be blank'],
      [`supplierId=${UNKNOWN_ID}`, 'supplierId', 'Unknown field'],
      [`businessId=${UNKNOWN_ID}`, 'businessId', 'Unknown field'],
    ])('answers 422 for the query %s', async (query, field, message) => {
      const { token } = await setUpBusiness();

      const res = await http()
        .get(`/api/stock?${query}`)
        .set('Authorization', bearer(token))
        .expect(422);

      expect(res.body).toEqual(invalid(field, message));
    });
  });

  describe('Swagger', () => {
    interface Content {
      example?: unknown;
      examples?: Record<string, { summary: string }>;
    }
    interface Operation {
      tags?: string[];
      summary?: string;
      description?: string;
      parameters?: { name: string; in: string; schema?: Record<string, unknown> }[];
      responses: Record<string, { description: string; content: Record<string, Content> }>;
      security?: unknown[];
    }
    interface Document {
      paths: Record<string, Record<string, Operation>>;
      components: { schemas: Record<string, { properties?: Record<string, unknown> }> };
    }

    async function docs(): Promise<Document> {
      return (await http().get('/api/docs-json').expect(200)).body as Document;
    }

    it('documents GET /api/stock with an example for every status, and no null', async () => {
      const operation = (await docs()).paths['/api/stock']?.get;
      if (!operation) throw new Error('GET /api/stock is not documented');

      const statuses = ['200', '401', '422', '500'];
      expect(Object.keys(operation.responses).sort()).toEqual(statuses);
      expect(operation.tags).toEqual(['stock']);
      expect(operation.summary).toEqual(expect.any(String));
      expect(operation.description).toContain('nearestExpiry');
      expect(operation.security).toEqual([{ bearer: [] }]);
      for (const status of statuses) {
        const content = operation.responses[status]?.content['application/json'];
        expect({ status, documented: Boolean(content?.example ?? content?.examples) }).toEqual({
          status,
          documented: true,
        });
      }
      expect(JSON.stringify(operation)).not.toContain('null');
    });

    it('documents the filters and the StockItem response', async () => {
      const doc = await docs();

      const query = doc.paths['/api/stock']?.get?.parameters ?? [];
      expect(query.map(({ name, in: where }) => `${where}:${name}`).sort()).toEqual([
        'query:categoryId',
        'query:isActive',
        'query:limit',
        'query:lowStock',
        'query:page',
        'query:search',
      ]);
      for (const name of ['isActive', 'lowStock']) {
        expect(query.find((parameter) => parameter.name === name)?.schema).toMatchObject({
          type: 'boolean',
        });
      }
      expect(query.find(({ name }) => name === 'categoryId')?.schema).toMatchObject({
        type: 'string',
        format: 'uuid',
      });

      const item = doc.components.schemas.StockItem;
      expect(Object.keys(item?.properties ?? {}).sort()).toEqual([...STOCK_ITEM_FIELDS].sort());
      expect(item?.properties).toMatchObject({
        onHand: { type: 'integer', minimum: 0 },
        stockValue: { type: 'integer', minimum: 0 },
        nearestExpiry: { type: 'string' },
        isLowStock: { type: 'boolean' },
      });
    });
  });
});
