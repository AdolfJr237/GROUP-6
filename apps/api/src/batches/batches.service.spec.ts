import type pg from 'pg';
import { createDatabase } from '../database/database.module.js';
import { BatchesService } from './batches.service.js';

const BUSINESS = '0190f1a2-7b3c-7d4e-8f50-123456789abd';
const PRODUCT = '0190f1a2-7b3c-7d4e-8f50-123456789ad1';
const SUPPLIER = '0190f1a2-7b3c-7d4e-8f50-123456789ac1';
const BATCH = '0190f1a2-7b3c-7d4e-8f50-123456789ae1';
const CREATED = '2026-12-31T09:30:00.000Z';
const TODAY = '(select (now() at time zone b.timezone)::date from businesses b where b.id = $';
const FEFO_ORDER =
  'order by "batches"."expiry_date" asc nulls last, "batches"."received_date" asc, "batches"."id" asc';

// The joined row as Postgres answers it: bigint cost arrives as text.
const STORED = {
  id: BATCH,
  productId: PRODUCT,
  productSku: 'NDL-CHK-70',
  productName: 'Instant Noodles',
  unitAbbreviation: 'ctn',
  batchCode: 'B-20261231-7KQ2',
  quantityReceived: 40,
  quantityRemaining: 12,
  unitCost: '9007199254740991',
  receivedDate: '2026-12-31',
  expiryDate: '2027-06-29' as string | null,
  supplierId: SUPPLIER as string | null,
  supplierName: 'Acme Foods' as string | null,
  createdAt: CREATED,
};

const BATCH_RESPONSE = {
  id: BATCH,
  productId: PRODUCT,
  productSku: 'NDL-CHK-70',
  productName: 'Instant Noodles',
  unitAbbreviation: 'ctn',
  batchCode: 'B-20261231-7KQ2',
  quantityReceived: 40,
  quantityRemaining: 12,
  unitCost: Number.MAX_SAFE_INTEGER,
  receivedDate: '2026-12-31',
  expiryDate: '2027-06-29',
  supplierId: SUPPLIER,
  supplierName: 'Acme Foods',
  createdAt: CREATED,
};

const batchRow = (change: Partial<typeof STORED> = {}) => Object.values({ ...STORED, ...change });

interface Call {
  text: string;
  values: unknown[];
}

function setUp(script: Record<string, unknown[][]>) {
  const calls: Call[] = [];
  const query = vi.fn((config: { text: string }, values: unknown[] = []) => {
    calls.push({ text: config.text, values });
    return Promise.resolve({ rows: script[config.text.split(' ')[0] ?? '']?.shift() ?? [] });
  });
  const service = new BatchesService(createDatabase({ query } as unknown as pg.Pool));
  const verbs = () => calls.map(({ text }) => text.split(' ')[0]);
  const ofVerb = (verb: string) => calls.filter(({ text }) => text.startsWith(verb));
  return { service, verbs, ofVerb };
}

describe('BatchesService', () => {
  describe('list', () => {
    it('reads the page FEFO and the total in one read only snapshot, both with the business and every filter', async () => {
      const { service, verbs, ofVerb } = setUp({ select: [[batchRow()], [{ count: '8' }]] });

      const page = await service.list(BUSINESS, {
        page: 2,
        limit: 5,
        productId: PRODUCT,
        supplierId: SUPPLIER,
        inStock: true,
        expired: false,
        expiringWithinDays: 30,
      });

      expect(page).toEqual({ data: [BATCH_RESPONSE], meta: { page: 2, limit: 5, total: 8 } });
      expect(verbs()).toEqual(['begin', 'select', 'select', 'commit']);
      expect(ofVerb('begin')[0]?.text).toBe('begin isolation level repeatable read read only');
      const filters = [BUSINESS, PRODUCT, SUPPLIER, 0, BUSINESS, BUSINESS, BUSINESS, 30];
      const [rows, count] = ofVerb('select');
      expect(rows?.values).toEqual([...filters, 5, 5]);
      expect(count?.values).toEqual(filters);
      expect(rows?.text).toContain(FEFO_ORDER);
      expect(count?.text).toMatch(/^select count\(\*\) as count from "batches" where /);
    });

    it('filters by the business alone when no filter is sent', async () => {
      const { service, ofVerb } = setUp({ select: [[], [{ count: '7' }]] });

      const page = await service.list(BUSINESS, { page: 9, limit: 20 });

      expect(page).toEqual({ data: [], meta: { page: 9, limit: 20, total: 7 } });
      const [rows, count] = ofVerb('select');
      expect(rows?.values).toEqual([BUSINESS, 20, 160]);
      expect(rows?.text).toContain(FEFO_ORDER);
      expect(count?.values).toEqual([BUSINESS]);
    });

    it.each([
      [{ inStock: true }, '"batches"."quantity_remaining" > $2', [0]],
      [{ inStock: false }, '"batches"."quantity_remaining" = $2', [0]],
      [{ expired: true }, `"batches"."expiry_date" < ${TODAY}2)`, [BUSINESS]],
      [
        { expired: false },
        `("batches"."expiry_date" is null or "batches"."expiry_date" >= ${TODAY}2))`,
        [BUSINESS],
      ],
      [
        { expiringWithinDays: 0 },
        `("batches"."expiry_date" >= ${TODAY}2) and "batches"."expiry_date" <= ${TODAY}3) + $4::integer)`,
        [BUSINESS, BUSINESS, 0],
      ],
    ])('filters %j against today in the business time zone', async (filter, clause, values) => {
      const { service, ofVerb } = setUp({ select: [[], [{ count: '0' }]] });

      await service.list(BUSINESS, { page: 1, limit: 20, ...filter });

      const [rows, count] = ofVerb('select');
      expect(rows?.text).toContain(clause);
      expect(count?.text).toContain(clause);
      expect(count?.values).toEqual([BUSINESS, ...values]);
    });
  });

  describe('get', () => {
    it('reads the batch of the business in one statement, joined on the same business', async () => {
      const { service, verbs, ofVerb } = setUp({ select: [[batchRow()]] });

      const batch = await service.get(BUSINESS, BATCH);

      expect(batch).toEqual(BATCH_RESPONSE);
      expect(verbs()).toEqual(['select']);
      const [read] = ofVerb('select');
      expect(read?.values).toEqual([BATCH, BUSINESS]);
      expect(read?.text).toContain(
        'inner join "products" on ("products"."id" = "batches"."product_id" and "products"."business_id" = "batches"."business_id")',
      );
      expect(read?.text).toContain(
        'inner join "units" on ("units"."id" = "products"."unit_id" and "units"."business_id" = "products"."business_id")',
      );
      expect(read?.text).toContain(
        'left join "suppliers" on ("suppliers"."id" = "batches"."supplier_id" and "suppliers"."business_id" = "batches"."business_id")',
      );
    });

    it('answers "" for no expiry date and no supplier', async () => {
      const { service } = setUp({
        select: [[batchRow({ expiryDate: null, supplierId: null, supplierName: null })]],
      });

      expect(await service.get(BUSINESS, BATCH)).toEqual({
        ...BATCH_RESPONSE,
        expiryDate: '',
        supplierId: '',
        supplierName: '',
      });
    });

    it('answers E_NOT_FOUND for a batch outside the business', async () => {
      const { service } = setUp({});

      await expect(service.get(BUSINESS, BATCH)).rejects.toMatchObject({
        code: 'E_NOT_FOUND',
        status: 404,
      });
    });
  });
});
