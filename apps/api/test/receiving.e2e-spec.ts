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
import type { Product } from '../src/products/index.js';
import {
  batches,
  businesses,
  products,
  stockMovements,
  suppliers,
  units,
} from '../src/database/schema/index.js';
import type { Supplier } from '../src/suppliers/index.js';
import { bearer, FAST_PASSWORD_HASHER, login, registerOwner } from './support/auth.js';
import { useTestApp } from './support/test-app.js';
import { addUser } from './support/users.js';

const UNKNOWN_ID = '0190f1a2-7b3c-7d4e-8f50-123456789abc';
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CODE_SUFFIX = '[0-9A-HJKMNP-TV-Z]{4}';
const ID_MESSAGE = 'Must be a UUID';
const DATE_MESSAGE = 'Must be a real date in YYYY-MM-DD format';
const PRODUCT_MESSAGE = 'Must be an active product of your business';
const SUPPLIER_MESSAGE = 'Must be an active supplier of your business';
const FUTURE_MESSAGE = 'Must not be in the future';
const EXPIRY_REQUIRED = 'Required because the product tracks expiry';
const EXPIRY_BEFORE = 'Must be on or after receivedDate';
const EXPIRY_NOT_TRACKED = 'Must be empty because the product does not track expiry';
const MAX_INT4 = 2_147_483_647;
const MAX_COST = Number.MAX_SAFE_INTEGER;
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
const BODY_FIELDS = [
  'productId',
  'quantity',
  'unitCost',
  'batchCode',
  'receivedDate',
  'expiryDate',
  'supplierId',
];

const emailFor = (label: string): string => `receiving-${label}-${randomUUID()}@example.com`;

function errorBody(code: ErrorCode, details: ErrorDetail[] = []) {
  return { statusCode: ERROR_STATUS[code], code, message: ERROR_MESSAGES[code], details };
}

const invalid = (field: string, message: string) => errorBody('E_VALIDATION', [{ field, message }]);

// Date only arithmetic in UTC, where every day is 24 hours.
const shift = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const generatedCode = (date: string) =>
  new RegExp(`^B-${date.replaceAll('-', '')}-${CODE_SUFFIX}$`);

interface Business {
  token: string;
  businessId: string;
  userId: string;
  pieceId: string;
}

describe('Receiving (e2e)', () => {
  const ctx = useTestApp({ overrides: [FAST_PASSWORD_HASHER] });
  const http = () => request(ctx.app.getHttpServer());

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
      userId: owner.user.id,
      pieceId: piece.id,
    };
  }

  // What the database says today is for the business, the same clock the API reads.
  async function todayOf(businessId: string): Promise<string> {
    const [row] = await ctx.db
      .select({ today: sql<string>`(now() at time zone ${businesses.timezone})::date` })
      .from(businesses)
      .where(eq(businesses.id, businessId));
    if (!row) throw new Error(`No business ${businessId}`);
    return row.today;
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
        costPrice: 1100,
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

  const deactivate = (business: Business, path: string) =>
    http().post(`${path}/deactivate`).set('Authorization', bearer(business.token)).expect(200);

  const receive = (token: string, body: Record<string, unknown>) =>
    http().post('/api/stock/receipts').set('Authorization', bearer(token)).send(body);

  async function received(token: string, body: Record<string, unknown>): Promise<Batch> {
    const res = await receive(token, body);
    expect({ status: res.status, body: res.body as unknown }).toMatchObject({ status: 201 });
    return res.body as Batch;
  }

  const getBatch = (token: string, id: string) =>
    http().get(`/api/batches/${id}`).set('Authorization', bearer(token));

  async function stored(id: string) {
    const [row] = await ctx.db.select().from(batches).where(eq(batches.id, id));
    if (!row) throw new Error(`No batch ${id}`);
    return row;
  }

  const movementsOf = (batchId: string) =>
    ctx.db.select().from(stockMovements).where(eq(stockMovements.batchId, batchId));

  async function countsOf(businessId: string) {
    return {
      batches: await ctx.db.$count(batches, eq(batches.businessId, businessId)),
      movements: await ctx.db.$count(stockMovements, eq(stockMovements.businessId, businessId)),
    };
  }

  // The batch as the API should answer it, rebuilt from the stored rows.
  async function storedBatch(id: string): Promise<Batch> {
    const row = await stored(id);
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

  async function expectReadBack(token: string, batch: Batch): Promise<void> {
    expect(batch).toEqual(await storedBatch(batch.id));
    expect((await getBatch(token, batch.id).expect(200)).body).toEqual(batch);
  }

  async function expectOneReceipt(business: Business, batch: Batch, userId = business.userId) {
    const movements = await movementsOf(batch.id);
    expect(movements).toEqual([
      {
        id: expect.stringMatching(UUID),
        businessId: business.businessId,
        productId: batch.productId,
        batchId: batch.id,
        type: 'receipt',
        quantity: batch.quantityReceived,
        reason: '',
        userId,
        occurredAt: expect.any(Date),
        createdAt: expect.any(Date),
      },
    ]);
  }

  describe('POST /api/stock/receipts', () => {
    it('receives a batch with every field, writes one receipt movement by the caller, and reads both back', async () => {
      const business = await setUpBusiness();
      const today = await todayOf(business.businessId);
      const acme = await addSupplier(business, 'Acme Foods');
      const noodles = await addProduct(business, {
        sku: 'NDL-CHK-70',
        name: 'Instant Noodles, Chicken',
        tracksExpiry: true,
        shelfLifeDays: 180,
      });
      const receivedDate = shift(today, -3);
      const expiryDate = shift(today, 60);

      const res = await receive(business.token, {
        productId: noodles.id,
        quantity: 40,
        unitCost: 1050,
        batchCode: 'LOT-2412-A',
        receivedDate,
        expiryDate,
        supplierId: acme.id,
      }).expect(201);

      const batch = res.body as Batch;
      expect(batch).toEqual({
        id: expect.stringMatching(UUID),
        productId: noodles.id,
        productSku: 'NDL-CHK-70',
        productName: 'Instant Noodles, Chicken',
        unitAbbreviation: 'pc',
        batchCode: 'LOT-2412-A',
        quantityReceived: 40,
        quantityRemaining: 40,
        unitCost: 1050,
        receivedDate,
        expiryDate,
        supplierId: acme.id,
        supplierName: 'Acme Foods',
        createdAt: expect.stringMatching(ISO_DATE_TIME),
      });
      expect(Object.keys(batch).sort()).toEqual([...BATCH_FIELDS].sort());
      expect((await stored(batch.id)).businessId).toBe(business.businessId);
      await expectReadBack(business.token, batch);
      await expectOneReceipt(business, batch);
      expect(await countsOf(business.businessId)).toEqual({ batches: 1, movements: 1 });
    });

    it("fills every default: today, the product's cost, a generated code, the expiry from the shelf life and the preferred supplier", async () => {
      const business = await setUpBusiness();
      const today = await todayOf(business.businessId);
      const acme = await addSupplier(business, 'Acme Foods');
      const noodles = await addProduct(business, {
        costPrice: 750,
        tracksExpiry: true,
        shelfLifeDays: 30,
        preferredSupplierId: acme.id,
      });

      const batch = await received(business.token, { productId: noodles.id, quantity: 12 });

      expect(batch).toMatchObject({
        quantityReceived: 12,
        quantityRemaining: 12,
        unitCost: 750,
        receivedDate: today,
        expiryDate: shift(today, 30),
        supplierId: acme.id,
        supplierName: 'Acme Foods',
      });
      expect(batch.batchCode).toMatch(generatedCode(today));
      await expectReadBack(business.token, batch);
      await expectOneReceipt(business, batch);
    });

    it("defaults the received date to today in the business's time zone, not the server's", async () => {
      const ahead = await setUpBusiness(AHEAD);
      const behind = await setUpBusiness(BEHIND);
      const aheadToday = await todayOf(ahead.businessId);
      const behindToday = await todayOf(behind.businessId);
      expect(aheadToday > behindToday).toBe(true);

      const early = await received(ahead.token, {
        productId: (await addProduct(ahead)).id,
        quantity: 1,
      });
      const late = await received(behind.token, {
        productId: (await addProduct(behind)).id,
        quantity: 1,
      });

      expect([early.receivedDate, late.receivedDate]).toEqual([aheadToday, behindToday]);
      expect(early.batchCode).toMatch(generatedCode(aheadToday));
      expect(late.batchCode).toMatch(generatedCode(behindToday));
    });

    it("takes the business's own today as the latest received date", async () => {
      const ahead = await setUpBusiness(AHEAD);
      const behind = await setUpBusiness(BEHIND);
      const aheadToday = await todayOf(ahead.businessId);

      const accepted = await received(ahead.token, {
        productId: (await addProduct(ahead)).id,
        quantity: 1,
        receivedDate: aheadToday,
      });
      const refused = await receive(behind.token, {
        productId: (await addProduct(behind)).id,
        quantity: 1,
        receivedDate: aheadToday,
      });

      expect(accepted.receivedDate).toBe(aheadToday);
      expect(refused.status).toBe(422);
      expect(refused.body).toEqual(invalid('receivedDate', FUTURE_MESSAGE));
      expect(await countsOf(behind.businessId)).toEqual({ batches: 0, movements: 0 });
    });

    it.each([
      ['left out', {}],
      ['""', { batchCode: '' }],
      ['blank', { batchCode: ' \t ' }],
    ])('generates the batch code from the received date when it is %s', async (_label, fields) => {
      const business = await setUpBusiness();
      const product = await addProduct(business);
      const receivedDate = shift(await todayOf(business.businessId), -40);

      const batch = await received(business.token, {
        productId: product.id,
        quantity: 3,
        receivedDate,
        ...fields,
      });

      expect(batch.batchCode).toMatch(generatedCode(receivedDate));
      expect((await stored(batch.id)).batchCode).toBe(batch.batchCode);
    });

    it('generates a different code for each batch of a product received the same day', async () => {
      const business = await setUpBusiness();
      const product = await addProduct(business);

      const codes = new Set<string>();
      for (let count = 0; count < 5; count += 1) {
        codes.add(
          (await received(business.token, { productId: product.id, quantity: 1 })).batchCode,
        );
      }

      expect(codes.size).toBe(5);
    });

    it.each([
      [' LOT \t 24  A ', 'LOT 24 A'],
      ['LOT\u008524', 'LOT 24'],
      ['café-01', 'café-01'],
    ])('stores the batch code %j as %j', async (batchCode, tidied) => {
      const business = await setUpBusiness();
      const product = await addProduct(business);

      const batch = await received(business.token, {
        productId: product.id,
        quantity: 1,
        batchCode,
      });

      expect(batch.batchCode).toBe(tidied);
      await expectReadBack(business.token, batch);
    });

    it('stores no supplier when the preferred one is deactivated, when "" is sent, or when the product has none', async () => {
      const business = await setUpBusiness();
      const acme = await addSupplier(business, 'Acme Foods');
      const bolu = await addSupplier(business, 'Bolu Farms');
      const fromAcme = await addProduct(business, { preferredSupplierId: acme.id });
      const fromBolu = await addProduct(business, { preferredSupplierId: bolu.id });
      const alone = await addProduct(business);
      await deactivate(business, `/api/suppliers/${bolu.id}`);

      const cases = [
        await received(business.token, { productId: fromBolu.id, quantity: 1 }),
        await received(business.token, { productId: fromAcme.id, quantity: 1, supplierId: '' }),
        await received(business.token, { productId: alone.id, quantity: 1 }),
      ];

      for (const batch of cases) {
        expect(batch).toMatchObject({ supplierId: '', supplierName: '' });
        expect((await stored(batch.id)).supplierId).toBeNull();
      }
    });

    it("uses the supplier sent over the product's preferred one, in any case", async () => {
      const business = await setUpBusiness();
      const acme = await addSupplier(business, 'Acme Foods');
      const bolu = await addSupplier(business, 'Bolu Farms');
      const product = await addProduct(business, { preferredSupplierId: acme.id });

      const batch = await received(business.token, {
        productId: product.id.toUpperCase(),
        quantity: 1,
        supplierId: bolu.id.toUpperCase(),
      });

      expect(batch).toMatchObject({
        productId: product.id,
        supplierId: bolu.id,
        supplierName: 'Bolu Farms',
      });
      await expectReadBack(business.token, batch);
    });

    it('stores no expiry for a product that does not track expiry, with the field left out or ""', async () => {
      const business = await setUpBusiness();
      const product = await addProduct(business, { tracksExpiry: false, shelfLifeDays: 30 });

      for (const fields of [{}, { expiryDate: '' }]) {
        const batch = await received(business.token, {
          productId: product.id,
          quantity: 1,
          ...fields,
        });
        expect(batch.expiryDate).toBe('');
        expect((await stored(batch.id)).expiryDate).toBeNull();
      }
    });

    it('accepts an expiry date on the received date, and a shelf life default from a past received date', async () => {
      const business = await setUpBusiness();
      const today = await todayOf(business.businessId);
      const product = await addProduct(business, { tracksExpiry: true, shelfLifeDays: 365 });
      const receivedDate = shift(today, -400);

      const sameDay = await received(business.token, {
        productId: product.id,
        quantity: 1,
        receivedDate,
        expiryDate: receivedDate,
      });
      const defaulted = await received(business.token, {
        productId: product.id,
        quantity: 1,
        receivedDate,
        expiryDate: '',
      });

      expect(sameDay.expiryDate).toBe(receivedDate);
      expect(defaulted.expiryDate).toBe(shift(receivedDate, 365));
      expect(defaulted.expiryDate < today).toBe(true);
    });

    it('stores quantity and cost at their limits exactly', async () => {
      const business = await setUpBusiness();
      const product = await addProduct(business);

      const batch = await received(business.token, {
        productId: product.id,
        quantity: MAX_INT4,
        unitCost: MAX_COST,
        batchCode: 'b'.repeat(64),
      });
      const free = await received(business.token, {
        productId: product.id,
        quantity: 1,
        unitCost: 0,
      });

      expect(batch).toMatchObject({
        quantityReceived: MAX_INT4,
        quantityRemaining: MAX_INT4,
        unitCost: MAX_COST,
      });
      expect(free.unitCost).toBe(0);
      await expectReadBack(business.token, batch);
    });

    it('lets two products, and two businesses, use the same batch code', async () => {
      const mine = await setUpBusiness();
      const other = await setUpBusiness();
      const rice = await addProduct(mine);
      const beans = await addProduct(mine);
      const theirs = await addProduct(other);

      const first = await received(mine.token, {
        productId: rice.id,
        quantity: 1,
        batchCode: 'LOT-1',
      });
      const second = await received(mine.token, {
        productId: beans.id,
        quantity: 1,
        batchCode: 'lot-1',
      });
      const third = await received(other.token, {
        productId: theirs.id,
        quantity: 1,
        batchCode: 'LOT-1',
      });

      expect([first.batchCode, second.batchCode, third.batchCode]).toEqual([
        'LOT-1',
        'lot-1',
        'LOT-1',
      ]);
      expect(await countsOf(mine.businessId)).toEqual({ batches: 2, movements: 2 });
    });

    it.each(['LOT-1', 'lot-1', ' Lot-1 '])(
      'answers 409 E_BATCH_CODE_TAKEN for %j once LOT-1 exists for the product, and stores nothing',
      async (batchCode) => {
        const business = await setUpBusiness();
        const product = await addProduct(business);
        const first = await received(business.token, {
          productId: product.id,
          quantity: 5,
          batchCode: 'LOT-1',
        });

        const res = await receive(business.token, {
          productId: product.id,
          quantity: 7,
          batchCode,
        });

        expect(res.status).toBe(409);
        expect(res.body).toEqual(errorBody('E_BATCH_CODE_TAKEN'));
        expect(await countsOf(business.businessId)).toEqual({ batches: 1, movements: 1 });
        expect(await storedBatch(first.id)).toEqual(first);
      },
    );

    it('lets staff and managers receive, recording each as the user of the movement', async () => {
      const business = await setUpBusiness();
      const product = await addProduct(business);

      for (const role of ['staff', 'manager'] as const) {
        const user = await addUser(ctx.app, business.businessId, { role, email: emailFor(role) });
        const token = (await login(ctx.app, user.email, user.password)).accessToken;

        const batch = await received(token, { productId: product.id, quantity: 2 });

        await expectOneReceipt(business, batch, user.id);
        await expectReadBack(token, batch);
      }
    });

    describe('the expiry rules', () => {
      it('needs an expiry date for a product that tracks expiry with no shelf life', async () => {
        const business = await setUpBusiness();
        const product = await addProduct(business, { tracksExpiry: true, shelfLifeDays: 0 });

        for (const fields of [{}, { expiryDate: '' }]) {
          const res = await receive(business.token, {
            productId: product.id,
            quantity: 1,
            ...fields,
          });
          expect(res.status).toBe(422);
          expect(res.body).toEqual(invalid('expiryDate', EXPIRY_REQUIRED));
        }
        expect(await countsOf(business.businessId)).toEqual({ batches: 0, movements: 0 });
      });

      it('refuses an expiry date before the received date, sent or defaulted to today', async () => {
        const business = await setUpBusiness();
        const today = await todayOf(business.businessId);
        const product = await addProduct(business, { tracksExpiry: true, shelfLifeDays: 30 });

        const sent = await receive(business.token, {
          productId: product.id,
          quantity: 1,
          receivedDate: shift(today, -10),
          expiryDate: shift(today, -11),
        });
        const defaulted = await receive(business.token, {
          productId: product.id,
          quantity: 1,
          expiryDate: shift(today, -1),
        });

        for (const res of [sent, defaulted]) {
          expect(res.status).toBe(422);
          expect(res.body).toEqual(invalid('expiryDate', EXPIRY_BEFORE));
        }
        expect(await countsOf(business.businessId)).toEqual({ batches: 0, movements: 0 });
      });

      it('refuses an expiry date for a product that does not track expiry', async () => {
        const business = await setUpBusiness();
        const today = await todayOf(business.businessId);
        const product = await addProduct(business, { tracksExpiry: false });

        const res = await receive(business.token, {
          productId: product.id,
          quantity: 1,
          expiryDate: shift(today, 30),
        });

        expect(res.status).toBe(422);
        expect(res.body).toEqual(invalid('expiryDate', EXPIRY_NOT_TRACKED));
        expect(await countsOf(business.businessId)).toEqual({ batches: 0, movements: 0 });
      });
    });

    it('refuses a received date after today', async () => {
      const business = await setUpBusiness();
      const today = await todayOf(business.businessId);
      const product = await addProduct(business, { tracksExpiry: true, shelfLifeDays: 30 });

      const res = await receive(business.token, {
        productId: product.id,
        quantity: 1,
        receivedDate: shift(today, 1),
      });

      expect(res.status).toBe(422);
      expect(res.body).toEqual(invalid('receivedDate', FUTURE_MESSAGE));
      expect(await countsOf(business.businessId)).toEqual({ batches: 0, movements: 0 });
    });

    it.each(['unknown', 'of another business', 'deactivated'] as const)(
      'answers 422 on productId for a product that is %s, and stores nothing',
      async (kind) => {
        const business = await setUpBusiness();
        let productId = UNKNOWN_ID;
        if (kind === 'of another business') {
          productId = (await addProduct(await setUpBusiness())).id;
        }
        if (kind === 'deactivated') {
          productId = (await addProduct(business)).id;
          await deactivate(business, `/api/products/${productId}`);
        }

        const res = await receive(business.token, { productId, quantity: 1 });

        expect(res.status).toBe(422);
        expect(res.body).toEqual(invalid('productId', PRODUCT_MESSAGE));
        expect(await countsOf(business.businessId)).toEqual({ batches: 0, movements: 0 });
      },
    );

    it.each(['unknown', 'of another business', 'deactivated'] as const)(
      'answers 422 on supplierId for a supplier that is %s, and stores nothing',
      async (kind) => {
        const business = await setUpBusiness();
        const product = await addProduct(business);
        let supplierId = UNKNOWN_ID;
        if (kind === 'of another business') {
          supplierId = (await addSupplier(await setUpBusiness(), 'Acme Foods')).id;
        }
        if (kind === 'deactivated') {
          supplierId = (await addSupplier(business, 'Acme Foods')).id;
          await deactivate(business, `/api/suppliers/${supplierId}`);
        }

        const res = await receive(business.token, {
          productId: product.id,
          quantity: 1,
          supplierId,
        });

        expect(res.status).toBe(422);
        expect(res.body).toEqual(invalid('supplierId', SUPPLIER_MESSAGE));
        expect(await countsOf(business.businessId)).toEqual({ batches: 0, movements: 0 });
      },
    );

    it('answers 422 naming every problem with the stored data in field order', async () => {
      const business = await setUpBusiness();
      const today = await todayOf(business.businessId);

      const res = await receive(business.token, {
        productId: UNKNOWN_ID,
        quantity: 1,
        receivedDate: shift(today, 1),
        supplierId: UNKNOWN_ID,
      });

      expect(res.status).toBe(422);
      expect(res.body).toEqual(
        errorBody('E_VALIDATION', [
          { field: 'productId', message: PRODUCT_MESSAGE },
          { field: 'receivedDate', message: FUTURE_MESSAGE },
          { field: 'supplierId', message: SUPPLIER_MESSAGE },
        ]),
      );
    });

    it('answers 401 E_UNAUTHENTICATED without a token, and stores nothing', async () => {
      const business = await setUpBusiness();
      const product = await addProduct(business);

      const res = await http()
        .post('/api/stock/receipts')
        .send({ productId: product.id, quantity: 1 });

      expect(res.status).toBe(401);
      expect(res.body).toEqual(errorBody('E_UNAUTHENTICATED'));
      expect(await countsOf(business.businessId)).toEqual({ batches: 0, movements: 0 });
    });
  });

  describe('validation', () => {
    it.each<[Record<string, unknown>, string, string]>([
      [{ productId: '' }, 'productId', ID_MESSAGE],
      [{ productId: 'rice' }, 'productId', ID_MESSAGE],
      [{ productId: '00000000-0000-0000-0000-000000000000' }, 'productId', ID_MESSAGE],
      [{ productId: null }, 'productId', ID_MESSAGE],
      [{ quantity: 0 }, 'quantity', 'Must be at least 1'],
      [{ quantity: -1 }, 'quantity', 'Must be at least 1'],
      [{ quantity: 2.5 }, 'quantity', 'Must be a whole number'],
      [{ quantity: '5' }, 'quantity', 'Must be a whole number'],
      [{ quantity: MAX_INT4 + 1 }, 'quantity', `Must be at most ${MAX_INT4}`],
      [{ unitCost: -1 }, 'unitCost', 'Must be zero or more'],
      [{ unitCost: 12.5 }, 'unitCost', 'Must be a whole number'],
      [{ unitCost: MAX_COST + 2 }, 'unitCost', `Must be at most ${MAX_COST}`],
      [{ unitCost: null }, 'unitCost', 'Must be a whole number'],
      [{ batchCode: 'b'.repeat(65) }, 'batchCode', 'Must be at most 64 characters'],
      [{ batchCode: 'LOT\u0000' }, 'batchCode', 'Must not contain a null character'],
      [{ batchCode: null }, 'batchCode', 'Must be text'],
      [{ receivedDate: '' }, 'receivedDate', DATE_MESSAGE],
      [{ receivedDate: '2026-02-30' }, 'receivedDate', DATE_MESSAGE],
      [{ receivedDate: '31/12/2026' }, 'receivedDate', DATE_MESSAGE],
      [{ receivedDate: '0000-01-01' }, 'receivedDate', DATE_MESSAGE],
      [{ expiryDate: '2027-02-29' }, 'expiryDate', DATE_MESSAGE],
      [{ expiryDate: ' ' }, 'expiryDate', DATE_MESSAGE],
      [{ expiryDate: null }, 'expiryDate', DATE_MESSAGE],
      [{ supplierId: 'acme' }, 'supplierId', ID_MESSAGE],
      [{ supplierId: null }, 'supplierId', ID_MESSAGE],
      [{ businessId: UNKNOWN_ID }, 'businessId', 'Unknown field'],
      [{ userId: UNKNOWN_ID }, 'userId', 'Unknown field'],
      [{ quantityRemaining: 1 }, 'quantityRemaining', 'Unknown field'],
    ])('answers 422 for the body change %j, and stores nothing', async (change, field, message) => {
      const business = await setUpBusiness();
      const product = await addProduct(business);

      const res = await receive(business.token, { productId: product.id, quantity: 1, ...change });

      expect(res.status).toBe(422);
      expect(res.body).toEqual(invalid(field, message));
      expect(await countsOf(business.businessId)).toEqual({ batches: 0, movements: 0 });
    });

    it('answers 422 naming each required field when the body is empty', async () => {
      const business = await setUpBusiness();

      const res = await receive(business.token, {}).expect(422);

      expect(res.body).toEqual(
        errorBody(
          'E_VALIDATION',
          ['productId', 'quantity'].map((field) => ({ field, message: 'Required' })),
        ),
      );
    });
  });

  describe('Swagger', () => {
    interface Content {
      example?: { code?: string; details?: ErrorDetail[] };
      examples?: Record<string, { summary: string; value: { details?: ErrorDetail[] } }>;
    }
    interface Operation {
      tags?: string[];
      summary?: string;
      description?: string;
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

    const hasNull = (value: unknown): boolean =>
      value === null ||
      (typeof value === 'object' && Object.values(value as object).some((child) => hasNull(child)));

    it('documents POST /api/stock/receipts with an example for every status and the strict body', async () => {
      const doc = (await http().get('/api/docs-json').expect(200)).body as Document;
      const operation = doc.paths['/api/stock/receipts']?.post;
      if (!operation) throw new Error('POST /api/stock/receipts is not documented');

      const statuses = ['201', '401', '409', '422', '500'];
      expect(Object.keys(operation.responses).sort()).toEqual(statuses);
      expect(operation.tags).toEqual(['stock']);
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
      expect(operation.responses['409']?.content['application/json']?.example?.code).toBe(
        'E_BATCH_CODE_TAKEN',
      );
      const examples = operation.responses['422']?.content['application/json']?.examples ?? {};
      expect(Object.values(examples).map(({ summary }) => summary)).toEqual(
        expect.arrayContaining([
          `productId: ${PRODUCT_MESSAGE}`,
          `receivedDate: ${FUTURE_MESSAGE}`,
          `expiryDate: ${EXPIRY_REQUIRED}`,
          `expiryDate: ${EXPIRY_BEFORE}`,
          `expiryDate: ${EXPIRY_NOT_TRACKED}`,
          `supplierId: ${SUPPLIER_MESSAGE}`,
        ]),
      );
      expect(hasNull(operation)).toBe(false);

      const ref = operation.requestBody?.content['application/json']?.schema?.$ref ?? '';
      const body = doc.components.schemas[ref.replace('#/components/schemas/', '')];
      expect(body?.additionalProperties).toBe(false);
      expect(body?.required?.sort()).toEqual(['productId', 'quantity']);
      expect(Object.keys(body?.properties ?? {}).sort()).toEqual([...BODY_FIELDS].sort());
      expect(body?.properties).toMatchObject({
        productId: { type: 'string', format: 'uuid' },
        quantity: { type: 'integer', minimum: 1, maximum: MAX_INT4 },
        unitCost: { type: 'integer', minimum: 0, maximum: MAX_COST },
        batchCode: { type: 'string', maxLength: 64 },
        receivedDate: { type: 'string', format: 'date' },
        expiryDate: { type: 'string' },
        supplierId: { type: 'string' },
      });
      expect(Object.keys(doc.components.schemas.Batch?.properties ?? {}).sort()).toEqual(
        [...BATCH_FIELDS].sort(),
      );
    });
  });
});
