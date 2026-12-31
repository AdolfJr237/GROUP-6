import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import type { Batch } from '../src/batches/index.js';
import {
  ERROR_MESSAGES,
  ERROR_STATUS,
  type ErrorCode,
  type ErrorDetail,
} from '../src/common/errors/index.js';
import type { Paginated } from '../src/common/pagination/index.js';
import { batches, businesses, products, suppliers, units } from '../src/database/schema/index.js';
import type { Product } from '../src/products/index.js';
import type { Supplier } from '../src/suppliers/index.js';
import { bearer, FAST_PASSWORD_HASHER, login, registerOwner } from './support/auth.js';
import { useTestApp } from './support/test-app.js';
import { addUser } from './support/users.js';

const UNKNOWN_ID = '0190f1a2-7b3c-7d4e-8f50-123456789abc';
const ID_MESSAGE = 'Must be a UUID';
// Fourteen hours ahead of UTC and eleven behind: their dates always differ, so "today" must follow the business.
const AHEAD = 'Pacific/Kiritimati';
const BEHIND = 'Pacific/Pago_Pago';

const BATCH_FIELDS = [
  'id',
  'productId',
  'productSku',
  'productName',
  'unitAbbreviation',
  'batchCode',
  'quantityReceived',
  'quantityRemaining',
  'unitCost',
  'receivedDate',
  'expiryDate',
  'supplierId',
  'supplierName',
  'createdAt',
];

const emailFor = (label: string): string => `batches-${label}-${randomUUID()}@example.com`;

function errorBody(code: ErrorCode, details: ErrorDetail[] = []) {
  return { statusCode: ERROR_STATUS[code], code, message: ERROR_MESSAGES[code], details };
}

const invalid = (field: string, message: string) => errorBody('E_VALIDATION', [{ field, message }]);
const emptyPage = { data: [], meta: { page: 1, limit: 20, total: 0 } };

// Date only arithmetic in UTC, where every day is 24 hours.
const shift = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

interface Business {
  token: string;
  businessId: string;
  pieceId: string;
  today: string;
}

type BatchFields = Partial<
  Pick<
    typeof batches.$inferInsert,
    | 'batchCode'
    | 'quantityReceived'
    | 'quantityRemaining'
    | 'unitCost'
    | 'receivedDate'
    | 'expiryDate'
    | 'supplierId'
  >
>;

describe('Batches (e2e)', () => {
  const ctx = useTestApp({ overrides: [FAST_PASSWORD_HASHER] });
  const http = () => request(ctx.app.getHttpServer());

  // What the database says today is for the business, the same clock the API reads.
  async function todayOf(businessId: string): Promise<string> {
    const [row] = await ctx.db
      .select({ today: sql<string>`(now() at time zone ${businesses.timezone})::date` })
      .from(businesses)
      .where(eq(businesses.id, businessId));
    if (!row) throw new Error(`No business ${businessId}`);
    return row.today;
  }

  async function setUpBusiness(timezone = 'Africa/Lagos'): Promise<Business> {
    const owner = await registerOwner(ctx.app, { email: emailFor('owner'), timezone });
    const [piece] = await ctx.db
      .select()
      .from(units)
      .where(and(eq(units.businessId, owner.business.id), eq(units.name, 'Piece')));
    if (!piece) throw new Error('No Piece unit');
    return {
      token: owner.accessToken,
      businessId: owner.business.id,
      pieceId: piece.id,
      today: await todayOf(owner.business.id),
    };
  }

  async function addProduct(
    business: Business,
    fields: Record<string, unknown> = {},
  ): Promise<Product> {
    const res = await http()
      .post('/api/products')
      .set('Authorization', bearer(business.token))
      .send({
        sku: `NDL-${randomUUID().slice(0, 8)}`,
        name: 'Instant Noodles',
        unitId: business.pieceId,
        sellingPrice: 1500,
        tracksExpiry: true,
        ...fields,
      })
      .expect(201);
    return res.body as Product;
  }

  async function addSupplier(business: Business, name: string): Promise<Supplier> {
    const res = await http()
      .post('/api/suppliers')
      .set('Authorization', bearer(business.token))
      .send({ name })
      .expect(201);
    return res.body as Supplier;
  }

  // Inserted through the test transaction, so each test sets the exact dates and stock it filters on.
  async function addBatch(
    business: Business,
    productId: string,
    fields: BatchFields = {},
  ): Promise<string> {
    const [row] = await ctx.db
      .insert(batches)
      .values({
        businessId: business.businessId,
        productId,
        batchCode: `LOT-${randomUUID().slice(0, 8)}`,
        quantityReceived: 10,
        quantityRemaining: 10,
        unitCost: 500,
        receivedDate: shift(business.today, -30),
        ...fields,
      })
      .returning({ id: batches.id });
    if (!row) throw new Error('Inserting the batch returned no row');
    return row.id;
  }

  const list = (token: string, query: Record<string, string> = {}) =>
    http().get('/api/batches').query(query).set('Authorization', bearer(token));
  const getBatch = (token: string, id: string) =>
    http().get(`/api/batches/${id}`).set('Authorization', bearer(token));

  const batchesOf = (res: { body: unknown }) => (res.body as Paginated<Batch>).data;
  const idsOf = (res: { body: unknown }) => batchesOf(res).map(({ id }) => id);
  const metaOf = (res: { body: unknown }) => (res.body as Paginated<Batch>).meta;

  async function expectIds(token: string, query: Record<string, string>, ids: string[]) {
    const res = await list(token, query).expect(200);
    expect({ query, ids: idsOf(res), total: metaOf(res).total }).toEqual({
      query,
      ids,
      total: ids.length,
    });
  }

  // The batch as the API should answer it, rebuilt from the stored rows.
  async function storedBatch(id: string): Promise<Batch> {
    const [row] = await ctx.db.select().from(batches).where(eq(batches.id, id));
    if (!row) throw new Error(`No batch ${id}`);
    const [product] = await ctx.db.select().from(products).where(eq(products.id, row.productId));
    if (!product) throw new Error(`No product ${row.productId}`);
    const [unit] = await ctx.db.select().from(units).where(eq(units.id, product.unitId));
    if (!unit) throw new Error(`No unit ${product.unitId}`);
    const [supplier] = row.supplierId
      ? await ctx.db.select().from(suppliers).where(eq(suppliers.id, row.supplierId))
      : [];
    return {
      id: row.id,
      productId: row.productId,
      productSku: product.sku,
      productName: product.name,
      unitAbbreviation: unit.abbreviation,
      batchCode: row.batchCode,
      quantityReceived: row.quantityReceived,
      quantityRemaining: row.quantityRemaining,
      unitCost: row.unitCost,
      receivedDate: row.receivedDate,
      expiryDate: row.expiryDate ?? '',
      supplierId: row.supplierId ?? '',
      supplierName: supplier?.name ?? '',
      createdAt: row.createdAt.toISOString(),
    };
  }

  describe('GET /api/batches', () => {
    it('answers 200 with an empty page for a business with no batches', async () => {
      const { token } = await setUpBusiness();

      const res = await list(token).expect(200);

      expect(res.body).toEqual(emptyPage);
    });

    it('answers every batch first expiry first, no expiry last, then by received date, as stored with the joined names', async () => {
      const business = await setUpBusiness();
      const { today } = business;
      const acme = await addSupplier(business, 'Acme Foods');
      const noodles = await addProduct(business, { sku: 'NDL-70', name: 'Instant Noodles' });
      const salt = await addProduct(business, { sku: 'SLT-1', name: 'Salt', tracksExpiry: false });
      const later = await addBatch(business, noodles.id, {
        expiryDate: shift(today, 10),
        receivedDate: shift(today, -1),
        supplierId: acme.id,
      });
      const saltNewer = await addBatch(business, salt.id, { receivedDate: shift(today, -30) });
      const soonReceivedLate = await addBatch(business, noodles.id, {
        expiryDate: shift(today, 2),
        receivedDate: shift(today, -3),
      });
      const soonReceivedEarly = await addBatch(business, noodles.id, {
        expiryDate: shift(today, 2),
        receivedDate: shift(today, -5),
      });
      const expiredEmpty = await addBatch(business, noodles.id, {
        expiryDate: shift(today, -5),
        receivedDate: shift(today, -20),
        quantityRemaining: 0,
      });
      const saltOlder = await addBatch(business, salt.id, { receivedDate: shift(today, -40) });

      const res = await list(business.token).expect(200);

      expect(idsOf(res)).toEqual([
        expiredEmpty,
        soonReceivedEarly,
        soonReceivedLate,
        later,
        saltOlder,
        saltNewer,
      ]);
      expect(metaOf(res)).toEqual({ page: 1, limit: 20, total: 6 });
      for (const batch of batchesOf(res)) {
        expect(batch).toEqual(await storedBatch(batch.id));
        expect(Object.keys(batch).sort()).toEqual([...BATCH_FIELDS].sort());
      }
      expect(batchesOf(res)[3]).toMatchObject({
        productSku: 'NDL-70',
        productName: 'Instant Noodles',
        unitAbbreviation: 'pc',
        supplierId: acme.id,
        supplierName: 'Acme Foods',
      });
      expect(batchesOf(res)[4]).toMatchObject({ expiryDate: '', supplierId: '', supplierName: '' });
    });

    it('orders batches with the same expiry and received date by id', async () => {
      const business = await setUpBusiness();
      const product = await addProduct(business);
      const ids: string[] = [];
      for (let count = 0; count < 3; count += 1) {
        ids.push(await addBatch(business, product.id, { expiryDate: business.today }));
      }

      const res = await list(business.token).expect(200);

      expect(idsOf(res)).toEqual([...ids].sort());
    });

    it('pages through the list: the first page, the last page and a page past the end', async () => {
      const business = await setUpBusiness();
      const product = await addProduct(business);
      const ids: string[] = [];
      for (let day = 1; day <= 5; day += 1) {
        ids.push(await addBatch(business, product.id, { expiryDate: shift(business.today, day) }));
      }
      const meta = (page: number) => ({ page, limit: 2, total: 5 });

      const first = await list(business.token, { page: '1', limit: '2' }).expect(200);
      expect(idsOf(first)).toEqual(ids.slice(0, 2));
      expect(metaOf(first)).toEqual(meta(1));

      const last = await list(business.token, { page: '3', limit: '2' }).expect(200);
      expect(idsOf(last)).toEqual(ids.slice(4));
      expect(metaOf(last)).toEqual(meta(3));

      const past = await list(business.token, { page: '4', limit: '2' });
      expect(past.status).toBe(200);
      expect(idsOf(past)).toEqual([]);
      expect(metaOf(past)).toEqual(meta(4));
    });

    it('filters by productId', async () => {
      const business = await setUpBusiness();
      const rice = await addProduct(business);
      const beans = await addProduct(business);
      const riceOld = await addBatch(business, rice.id, { expiryDate: shift(business.today, 1) });
      const beansOnly = await addBatch(business, beans.id);
      const riceNew = await addBatch(business, rice.id, { expiryDate: shift(business.today, 9) });

      await expectIds(business.token, { productId: rice.id.toUpperCase() }, [riceOld, riceNew]);
      await expectIds(business.token, { productId: beans.id }, [beansOnly]);
      await expectIds(business.token, { productId: UNKNOWN_ID }, []);
    });

    it('filters by supplierId', async () => {
      const business = await setUpBusiness();
      const product = await addProduct(business);
      const acme = await addSupplier(business, 'Acme Foods');
      const bolu = await addSupplier(business, 'Bolu Farms');
      const fromAcme = await addBatch(business, product.id, { supplierId: acme.id });
      const fromBolu = await addBatch(business, product.id, { supplierId: bolu.id });
      await addBatch(business, product.id);

      await expectIds(business.token, { supplierId: acme.id }, [fromAcme]);
      await expectIds(business.token, { supplierId: bolu.id.toUpperCase() }, [fromBolu]);
    });

    it('filters by inStock', async () => {
      const business = await setUpBusiness();
      const product = await addProduct(business);
      const full = await addBatch(business, product.id, { expiryDate: shift(business.today, 1) });
      const empty = await addBatch(business, product.id, {
        expiryDate: shift(business.today, 2),
        quantityRemaining: 0,
      });
      const one = await addBatch(business, product.id, {
        expiryDate: shift(business.today, 3),
        quantityRemaining: 1,
      });

      await expectIds(business.token, { inStock: 'true' }, [full, one]);
      await expectIds(business.token, { inStock: 'false' }, [empty]);
    });

    it('filters by expired against today, counting a batch that expires today or never as not expired', async () => {
      const business = await setUpBusiness();
      const { today } = business;
      const product = await addProduct(business);
      const yesterday = await addBatch(business, product.id, { expiryDate: shift(today, -1) });
      const longAgo = await addBatch(business, product.id, {
        expiryDate: shift(today, -300),
        receivedDate: shift(today, -400),
      });
      const todays = await addBatch(business, product.id, { expiryDate: today });
      const tomorrow = await addBatch(business, product.id, { expiryDate: shift(today, 1) });
      const never = await addBatch(business, product.id, { expiryDate: null });

      await expectIds(business.token, { expired: 'true' }, [longAgo, yesterday]);
      await expectIds(business.token, { expired: 'false' }, [todays, tomorrow, never]);
    });

    it('filters by expiringWithinDays from today to today plus N, both included', async () => {
      const business = await setUpBusiness();
      const { today } = business;
      const product = await addProduct(business);
      await addBatch(business, product.id, { expiryDate: shift(today, -1) });
      const todays = await addBatch(business, product.id, { expiryDate: today });
      const inAWeek = await addBatch(business, product.id, { expiryDate: shift(today, 7) });
      const pastAWeek = await addBatch(business, product.id, { expiryDate: shift(today, 8) });
      const atTheEnd = await addBatch(business, product.id, { expiryDate: shift(today, 365) });
      await addBatch(business, product.id, { expiryDate: shift(today, 366) });
      await addBatch(business, product.id, { expiryDate: null });

      await expectIds(business.token, { expiringWithinDays: '0' }, [todays]);
      await expectIds(business.token, { expiringWithinDays: '7' }, [todays, inAWeek]);
      await expectIds(business.token, { expiringWithinDays: '365' }, [
        todays,
        inAWeek,
        pastAWeek,
        atTheEnd,
      ]);
    });

    it("reads today in the business's own time zone for expired and expiringWithinDays", async () => {
      const ahead = await setUpBusiness(AHEAD);
      const behind = await setUpBusiness(BEHIND);
      expect(ahead.today > behind.today).toBe(true);
      const day = behind.today;
      const aheadBatch = await addBatch(ahead, (await addProduct(ahead)).id, {
        expiryDate: day,
        receivedDate: day,
      });
      const behindBatch = await addBatch(behind, (await addProduct(behind)).id, {
        expiryDate: day,
        receivedDate: day,
      });

      await expectIds(ahead.token, { expired: 'true' }, [aheadBatch]);
      await expectIds(behind.token, { expired: 'true' }, []);
      await expectIds(ahead.token, { expiringWithinDays: '0' }, []);
      await expectIds(behind.token, { expiringWithinDays: '0' }, [behindBatch]);
    });

    it('combines the filters', async () => {
      const business = await setUpBusiness();
      const { today } = business;
      const rice = await addProduct(business);
      const beans = await addProduct(business);
      const acme = await addSupplier(business, 'Acme Foods');
      const match = await addBatch(business, rice.id, {
        supplierId: acme.id,
        expiryDate: shift(today, 3),
      });
      await addBatch(business, rice.id, {
        supplierId: acme.id,
        expiryDate: shift(today, 4),
        quantityRemaining: 0,
      });
      await addBatch(business, rice.id, { supplierId: acme.id, expiryDate: shift(today, 30) });
      await addBatch(business, rice.id, { expiryDate: shift(today, 3) });
      await addBatch(business, beans.id, { supplierId: acme.id, expiryDate: shift(today, 3) });

      await expectIds(
        business.token,
        {
          productId: rice.id,
          supplierId: acme.id,
          inStock: 'true',
          expired: 'false',
          expiringWithinDays: '7',
        },
        [match],
      );
    });

    it('lists a batch received through the API as the receipt answered it', async () => {
      const business = await setUpBusiness();
      const product = await addProduct(business, { shelfLifeDays: 90 });
      const receipt = await http()
        .post('/api/stock/receipts')
        .set('Authorization', bearer(business.token))
        .send({ productId: product.id, quantity: 25 })
        .expect(201);

      const res = await list(business.token).expect(200);

      expect(res.body).toEqual({ data: [receipt.body], meta: { page: 1, limit: 20, total: 1 } });
    });
  });

  describe('GET /api/batches/:id', () => {
    it('answers the batch as stored, for its id in any case', async () => {
      const business = await setUpBusiness();
      const acme = await addSupplier(business, 'Acme Foods');
      const product = await addProduct(business);
      const id = await addBatch(business, product.id, {
        expiryDate: shift(business.today, 30),
        supplierId: acme.id,
        quantityRemaining: 4,
      });
      const plain = await addBatch(business, product.id);

      const res = await getBatch(business.token, id).expect(200);

      expect(res.body).toEqual(await storedBatch(id));
      expect(res.body).toMatchObject({
        quantityReceived: 10,
        quantityRemaining: 4,
        supplierName: 'Acme Foods',
      });
      expect((await getBatch(business.token, id.toUpperCase()).expect(200)).body).toEqual(res.body);
      expect((await getBatch(business.token, plain).expect(200)).body).toMatchObject({
        expiryDate: '',
        supplierId: '',
        supplierName: '',
      });
    });

    it('answers 404 E_NOT_FOUND for an unknown id', async () => {
      const { token } = await setUpBusiness();

      const res = await getBatch(token, UNKNOWN_ID).expect(404);

      expect(res.body).toEqual(errorBody('E_NOT_FOUND'));
    });
  });

  describe('another business', () => {
    it('answers 404 for its batches and leaves them out of lists, totals and filters', async () => {
      const mine = await setUpBusiness();
      const stranger = await setUpBusiness();
      const myProduct = await addProduct(mine);
      const mineOnly = await addBatch(mine, myProduct.id, { expiryDate: shift(mine.today, 3) });
      const theirProduct = await addProduct(stranger);
      const theirAcme = await addSupplier(stranger, 'Acme Foods');
      const theirs = [
        await addBatch(stranger, theirProduct.id, {
          supplierId: theirAcme.id,
          expiryDate: shift(stranger.today, 3),
        }),
        await addBatch(stranger, theirProduct.id, {
          expiryDate: shift(stranger.today, -3),
          quantityRemaining: 0,
        }),
      ];

      for (const id of theirs) {
        const res = await getBatch(mine.token, id);
        expect({ id, status: res.status, body: res.body }).toEqual({
          id,
          status: 404,
          body: errorBody('E_NOT_FOUND'),
        });
      }
      await expectIds(mine.token, {}, [mineOnly]);
      await expectIds(mine.token, { productId: theirProduct.id }, []);
      await expectIds(mine.token, { supplierId: theirAcme.id }, []);
      await expectIds(mine.token, { expired: 'true' }, []);
      await expectIds(mine.token, { inStock: 'false' }, []);
      await expectIds(mine.token, { expiringWithinDays: '7' }, [mineOnly]);
    });
  });

  describe('access', () => {
    it('answers 401 E_UNAUTHENTICATED without a token on every route', async () => {
      for (const path of ['/api/batches', `/api/batches/${UNKNOWN_ID}`]) {
        const res = await http().get(path);
        expect({ path, status: res.status, body: res.body }).toEqual({
          path,
          status: 401,
          body: errorBody('E_UNAUTHENTICATED'),
        });
      }
    });

    it('lets staff list and get batches', async () => {
      const business = await setUpBusiness();
      const product = await addProduct(business);
      const id = await addBatch(business, product.id);
      const user = await addUser(ctx.app, business.businessId, {
        role: 'staff',
        email: emailFor('staff'),
      });
      const staff = (await login(ctx.app, user.email, user.password)).accessToken;
      const batch = await storedBatch(id);

      expect((await list(staff).expect(200)).body).toEqual({
        data: [batch],
        meta: { page: 1, limit: 20, total: 1 },
      });
      expect((await getBatch(staff, id).expect(200)).body).toEqual(batch);
    });
  });

  describe('validation', () => {
    it.each([
      ['productId=rice', 'productId', ID_MESSAGE],
      ['productId=', 'productId', ID_MESSAGE],
      ['productId=00000000-0000-0000-0000-000000000000', 'productId', ID_MESSAGE],
      ['supplierId=0190f1a2-7b3c-0d4e-8f50-123456789abc', 'supplierId', ID_MESSAGE],
      ['inStock=yes', 'inStock', 'Must be true or false'],
      ['inStock=', 'inStock', 'Must not be blank'],
      ['inStock=true&inStock=false', 'inStock', 'Must be a single value'],
      ['expired=1', 'expired', 'Must be true or false'],
      ['expired=', 'expired', 'Must not be blank'],
      ['expiringWithinDays=366', 'expiringWithinDays', 'Must be at most 365'],
      ['expiringWithinDays=-1', 'expiringWithinDays', 'Must be a whole number'],
      ['expiringWithinDays=', 'expiringWithinDays', 'Must not be blank'],
      ['expiringWithinDays=7.5', 'expiringWithinDays', 'Must be a whole number'],
      ['limit=101', 'limit', 'Must be at most 100'],
      ['limit=0', 'limit', 'Must be at least 1'],
      ['page=0', 'page', 'Must be at least 1'],
      ['page=', 'page', 'Must not be blank'],
      ['search=rice', 'search', 'Unknown field'],
      [`businessId=${UNKNOWN_ID}`, 'businessId', 'Unknown field'],
    ])('answers 422 for the list query %s', async (query, field, message) => {
      const { token } = await setUpBusiness();

      const res = await http()
        .get(`/api/batches?${query}`)
        .set('Authorization', bearer(token))
        .expect(422);

      expect(res.body).toEqual(invalid(field, message));
    });

    it.each([
      'not-a-uuid',
      '0190f1a2-7b3c-0d4e-8f50-123456789abc',
      '00000000-0000-0000-0000-000000000000',
    ])('answers 422 for the id %s', async (id) => {
      const { token } = await setUpBusiness();

      const res = await getBatch(token, id).expect(422);

      expect(res.body).toEqual(invalid('id', ID_MESSAGE));
    });
  });

  describe('Swagger', () => {
    interface Content {
      example?: { details?: ErrorDetail[] };
      examples?: Record<string, { summary: string; value: { details?: ErrorDetail[] } }>;
    }
    interface Operation {
      tags?: string[];
      summary?: string;
      description?: string;
      parameters?: { name: string; in: string; required?: boolean; schema?: unknown }[];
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

    const exampleFields = (content: Content | undefined): (string | undefined)[] =>
      content?.example
        ? [content.example.details?.[0]?.field]
        : Object.values(content?.examples ?? {}).map(({ value }) => value.details?.[0]?.field);

    const hasNull = (value: unknown): boolean =>
      value === null ||
      (typeof value === 'object' && Object.values(value as object).some((child) => hasNull(child)));

    it.each([
      ['/api/batches', ['200', '401', '422', '500']],
      ['/api/batches/{id}', ['200', '401', '404', '422', '500']],
    ])('documents GET %s with an example for every status', async (path, statuses) => {
      const operation = (await docs()).paths[path]?.get;
      if (!operation) throw new Error(`GET ${path} is not documented`);

      expect(Object.keys(operation.responses).sort()).toEqual(statuses);
      expect(operation.tags).toEqual(['batches']);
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
      const fields = exampleFields(operation.responses['422']?.content['application/json']);
      if (path.includes('{id}')) {
        expect(operation.parameters).toContainEqual(
          expect.objectContaining({ name: 'id', in: 'path', required: true }),
        );
        expect(fields).toEqual(['id']);
      } else {
        expect(fields).toContain('expiringWithinDays');
      }
      expect(hasNull(operation)).toBe(false);
    });

    it('documents the list filters and the Batch response', async () => {
      const doc = await docs();

      const query = doc.paths['/api/batches']?.get?.parameters ?? [];
      expect(query.map(({ name, in: where }) => `${where}:${name}`).sort()).toEqual([
        'query:expired',
        'query:expiringWithinDays',
        'query:inStock',
        'query:limit',
        'query:page',
        'query:productId',
        'query:supplierId',
      ]);
      const schemaOf = (name: string) => query.find((parameter) => parameter.name === name)?.schema;
      for (const name of ['inStock', 'expired']) {
        expect(schemaOf(name)).toMatchObject({ type: 'boolean' });
      }
      for (const name of ['productId', 'supplierId']) {
        expect(schemaOf(name)).toMatchObject({ type: 'string', format: 'uuid' });
      }
      expect(schemaOf('expiringWithinDays')).toMatchObject({
        type: 'integer',
        minimum: 0,
        maximum: 365,
      });
      expect(Object.keys(doc.components.schemas.Batch?.properties ?? {}).sort()).toEqual(
        [...BATCH_FIELDS].sort(),
      );
    });
  });
});
