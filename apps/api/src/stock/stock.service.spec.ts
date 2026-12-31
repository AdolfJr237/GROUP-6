import type pg from 'pg';
import { createDatabase } from '../database/database.module.js';
import { StockService } from './stock.service.js';

const BUSINESS = '0190f1a2-7b3c-7d4e-8f50-123456789abd';
const PRODUCT = '0190f1a2-7b3c-7d4e-8f50-123456789ad1';
const CATEGORY = '0190f1a2-7b3c-7d4e-8f50-123456789ac5';

// The row as Postgres answers it: sums arrive as text, the date as YYYY-MM-DD, the comparison as a boolean.
const STORED = {
  productId: PRODUCT,
  sku: 'NDL-CHK-70',
  name: 'Instant Noodles',
  unitAbbreviation: 'ctn',
  reorderLevel: 20,
  onHand: '15',
  nearestExpiry: '2027-03-31' as string | null,
  stockValue: '9007199254740991',
  isLowStock: true,
};

const STOCK_ITEM = {
  productId: PRODUCT,
  sku: 'NDL-CHK-70',
  name: 'Instant Noodles',
  unitAbbreviation: 'ctn',
  reorderLevel: 20,
  onHand: 15,
  nearestExpiry: '2027-03-31',
  stockValue: Number.MAX_SAFE_INTEGER,
  isLowStock: true,
};

const stockRow = (change: Partial<typeof STORED> = {}) => Object.values({ ...STORED, ...change });

const OF_PRODUCT =
  '"batches"."business_id" = "products"."business_id" and "batches"."product_id" = "products"."id"';
const ON_HAND = `(select coalesce(sum("batches"."quantity_remaining"), 0) from "batches" where (${OF_PRODUCT}))`;
const NEAREST_EXPIRY = `(select min("batches"."expiry_date") from "batches" where (${OF_PRODUCT}) and "batches"."quantity_remaining" > 0)`;
const STOCK_VALUE = `(select coalesce(sum("batches"."quantity_remaining"::numeric * "batches"."unit_cost"), 0) from "batches" where (${OF_PRODUCT}))`;
const LOW_STOCK = `(${ON_HAND} <= "products"."reorder_level")`;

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
  const service = new StockService(createDatabase({ query } as unknown as pg.Pool));
  const verbs = () => calls.map(({ text }) => text.split(' ')[0]);
  const ofVerb = (verb: string) => calls.filter(({ text }) => text.startsWith(verb));
  return { service, verbs, ofVerb };
}

describe('StockService', () => {
  describe('list', () => {
    it('reads the page and the total in one read only snapshot, both with the business and every filter', async () => {
      const { service, verbs, ofVerb } = setUp({ select: [[stockRow()], [{ count: '6' }]] });

      const page = await service.list(BUSINESS, {
        page: 2,
        limit: 5,
        isActive: true,
        categoryId: CATEGORY,
        lowStock: true,
        search: '50%_x\\',
      });

      expect(page).toEqual({ data: [STOCK_ITEM], meta: { page: 2, limit: 5, total: 6 } });
      expect(verbs()).toEqual(['begin', 'select', 'select', 'commit']);
      expect(ofVerb('begin')[0]?.text).toBe('begin isolation level repeatable read read only');
      const filters = [BUSINESS, true, CATEGORY, '%50\\%\\_x\\\\%', '%50\\%\\_x\\\\%'];
      const [rows, count] = ofVerb('select');
      expect(rows?.values).toEqual([...filters, 5, 5]);
      expect(count?.values).toEqual(filters);
      for (const statement of [rows, count]) {
        expect(statement?.text).toContain(`and ${LOW_STOCK} and`);
      }
    });

    it('sums each stock figure from the batches of the product row in the same statement, ordered by name ignoring case', async () => {
      const { service, ofVerb } = setUp({ select: [[stockRow()], [{ count: '1' }]] });

      await service.list(BUSINESS, { page: 2, limit: 20 });

      const [rows, count] = ofVerb('select');
      expect(rows?.text).toBe(
        [
          'select "products"."id", "products"."sku", "products"."name", "units"."abbreviation", "products"."reorder_level",',
          `${ON_HAND}, ${NEAREST_EXPIRY}, ${STOCK_VALUE}, ${LOW_STOCK}`,
          'from "products" inner join "units" on ("units"."id" = "products"."unit_id" and "units"."business_id" = "products"."business_id")',
          'where "products"."business_id" = $1 order by lower("products"."name") asc, "products"."id" asc limit $2 offset $3',
        ].join(' '),
      );
      expect(rows?.values).toEqual([BUSINESS, 20, 20]);
      expect(count?.values).toEqual([BUSINESS]);
    });

    it('filters lowStock false as above the reorder level', async () => {
      const { service, ofVerb } = setUp({ select: [[], [{ count: '0' }]] });

      await service.list(BUSINESS, { page: 1, limit: 20, lowStock: false });

      for (const statement of ofVerb('select')) {
        expect(statement.text).toContain(`not ${LOW_STOCK}`);
      }
    });

    it('answers "" for no expiry, and zero stock as stored', async () => {
      const { service } = setUp({
        select: [
          [stockRow({ onHand: '0', nearestExpiry: null, stockValue: '0', isLowStock: false })],
          [{ count: '1' }],
        ],
      });

      const page = await service.list(BUSINESS, { page: 1, limit: 20 });

      expect(page.data).toEqual([
        { ...STOCK_ITEM, onHand: 0, nearestExpiry: '', stockValue: 0, isLowStock: false },
      ]);
    });

    it('answers an empty page with the real total past the end', async () => {
      const { service } = setUp({ select: [[], [{ count: '3' }]] });

      expect(await service.list(BUSINESS, { page: 9, limit: 20 })).toEqual({
        data: [],
        meta: { page: 9, limit: 20, total: 3 },
      });
    });
  });
});
