import type pg from 'pg';
import { AppException } from '../common/errors/index.js';
import { isUniqueViolation } from '../database/database-errors.js';
import { createDatabase } from '../database/database.module.js';
import { leadTimeInForce } from './product-row.js';
import { ProductsService } from './products.service.js';

const BUSINESS = '0190f1a2-7b3c-7d4e-8f50-123456789abd';
const PRODUCT = '0190f1a2-7b3c-7d4e-8f50-123456789ad1';
const CATEGORY = '0190f1a2-7b3c-7d4e-8f50-123456789ac5';
const UNIT = '0190f1a2-7b3c-7d4e-8f50-123456789ab7';
const OTHER_UNIT = '0190f1a2-7b3c-7d4e-8f50-123456789ab8';
const SUPPLIER = '0190f1a2-7b3c-7d4e-8f50-123456789ac1';
const CREATED = '2026-12-30T09:30:00.000Z';
const UPDATED = '2026-12-30T10:15:00.000Z';
const SKU_INDEX = 'products_business_id_sku_unique';
const CATEGORY_MESSAGE = 'Must be an active category of your business';
const UNIT_MESSAGE = 'Must be an active unit of your business';
const SUPPLIER_MESSAGE = 'Must be an active supplier of your business';

// The joined row as Postgres answers it: bigint prices and the summed onHand arrive as text.
const STORED = {
  id: PRODUCT,
  sku: 'NDL-CHK-70',
  name: 'Instant Noodles',
  description: 'Carton of 40.',
  categoryId: CATEGORY as string | null,
  categoryName: 'Dry Foods' as string | null,
  unitId: UNIT,
  unitName: 'Carton',
  unitAbbreviation: 'ctn',
  sellingPrice: '9007199254740991',
  costPrice: '0',
  preferredSupplierId: SUPPLIER as string | null,
  preferredSupplierName: 'Acme Foods' as string | null,
  ownLeadTimeDays: 3 as number | null,
  supplierLeadTimeDays: 5 as number | null,
  tracksExpiry: true,
  shelfLifeDays: 180,
  reorderLevel: 20,
  onHand: '12',
  isActive: true,
  createdAt: CREATED,
  updatedAt: UPDATED,
};

const PRODUCT_RESPONSE = {
  id: PRODUCT,
  sku: 'NDL-CHK-70',
  name: 'Instant Noodles',
  description: 'Carton of 40.',
  categoryId: CATEGORY,
  categoryName: 'Dry Foods',
  unitId: UNIT,
  unitName: 'Carton',
  unitAbbreviation: 'ctn',
  sellingPrice: Number.MAX_SAFE_INTEGER,
  costPrice: 0,
  preferredSupplierId: SUPPLIER,
  preferredSupplierName: 'Acme Foods',
  leadTimeDays: 3,
  leadTimeSource: 'product',
  tracksExpiry: true,
  shelfLifeDays: 180,
  reorderLevel: 20,
  onHand: 12,
  isActive: true,
  createdAt: CREATED,
  updatedAt: UPDATED,
};

const CREATE_BODY = {
  sku: 'NDL-CHK-70',
  name: 'Instant Noodles',
  description: 'Carton of 40.',
  categoryId: CATEGORY,
  unitId: UNIT,
  sellingPrice: Number.MAX_SAFE_INTEGER,
  costPrice: 0,
  preferredSupplierId: SUPPLIER,
  leadTimeDays: 3,
  tracksExpiry: true,
  shelfLifeDays: 180,
  reorderLevel: 20,
};

const productRow = (change: Partial<typeof STORED> = {}) => Object.values({ ...STORED, ...change });

const found = (id: string) => [[id]];

// The update answers the product id and, through Postgres 18's old, the unit it replaced.
const updated = (previousUnitId = UNIT) => [[PRODUCT, previousUnitId]];

const ON_HAND =
  /\(select coalesce\(sum\("batches"\."quantity_remaining"\), 0\) from "batches" where \("batches"\."business_id" = "products"\."business_id" and "batches"\."product_id" = "products"\."id"\)\)/;

const uniqueViolation = (constraint: string) =>
  Object.assign(new Error('duplicate key value violates unique constraint'), {
    code: '23505',
    constraint,
  });

interface Call {
  text: string;
  values: unknown[];
}

// Answers each statement with the next scripted rows, or fails with a scripted error, and logs it.
function setUp(script: Record<string, (unknown[] | Error)[]>) {
  const calls: Call[] = [];
  const query = vi.fn((config: { text: string }, values: unknown[] = []) => {
    calls.push({ text: config.text, values });
    const next = script[config.text.split(' ')[0] ?? '']?.shift();
    return next instanceof Error ? Promise.reject(next) : Promise.resolve({ rows: next ?? [] });
  });
  const service = new ProductsService(createDatabase({ query } as unknown as pg.Pool));
  const verbs = () => calls.map(({ text }) => text.split(' ')[0]);
  const ofVerb = (verb: string) => calls.filter(({ text }) => text.startsWith(verb));
  return { service, calls, verbs, ofVerb };
}

const failure = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);

const invalid = (...details: [string, string][]) => ({
  code: 'E_VALIDATION',
  status: 422,
  details: details.map(([field, message]) => ({ field, message })),
});

describe('leadTimeInForce', () => {
  it.each([
    [3, 5, { leadTimeDays: 3, leadTimeSource: 'product' }],
    [0, 5, { leadTimeDays: 0, leadTimeSource: 'product' }],
    [0, null, { leadTimeDays: 0, leadTimeSource: 'product' }],
    [null, 5, { leadTimeDays: 5, leadTimeSource: 'supplier' }],
    [null, 0, { leadTimeDays: 0, leadTimeSource: 'supplier' }],
    [null, null, { leadTimeDays: 7, leadTimeSource: 'default' }],
  ])('answers own %j and supplier %j as %j', (own, supplier, expected) => {
    expect(leadTimeInForce(own, supplier)).toEqual(expected);
  });
});

describe('ProductsService', () => {
  describe('list', () => {
    it('reads the page and the total in one read only snapshot, both with the business and every filter', async () => {
      const { service, verbs, ofVerb } = setUp({ select: [[productRow()], [{ count: '8' }]] });

      const page = await service.list(BUSINESS, {
        page: 2,
        limit: 5,
        isActive: true,
        categoryId: CATEGORY,
        supplierId: SUPPLIER,
        search: '50%_x\\',
        lowStock: true,
      });

      expect(page).toEqual({ data: [PRODUCT_RESPONSE], meta: { page: 2, limit: 5, total: 8 } });
      expect(verbs()).toEqual(['begin', 'select', 'select', 'commit']);
      expect(ofVerb('begin')[0]?.text).toBe('begin isolation level repeatable read read only');
      const filters = [BUSINESS, true, CATEGORY, SUPPLIER, '%50\\%\\_x\\\\%', '%50\\%\\_x\\\\%'];
      const [rows, count] = ofVerb('select');
      expect(rows?.values).toEqual([...filters, 5, 5]);
      expect(count?.values).toEqual(filters);
      const lowStock = new RegExp(`\\(${ON_HAND.source} <= "products"\\."reorder_level"\\)`);
      expect(rows?.text).toMatch(lowStock);
      expect(count?.text).toMatch(lowStock);
    });

    it('sums onHand in the same statement as the page, and filters lowStock false as above the reorder level', async () => {
      const { service, ofVerb } = setUp({
        select: [[productRow({ onHand: '0' })], [{ count: '1' }]],
      });

      const page = await service.list(BUSINESS, { page: 1, limit: 20, lowStock: false });

      expect(page.data).toEqual([{ ...PRODUCT_RESPONSE, onHand: 0 }]);
      const [rows, count] = ofVerb('select');
      expect(rows?.text).toMatch(
        new RegExp(`^select .*${ON_HAND.source}, "products"\\."is_active"`),
      );
      const above = new RegExp(`not \\(${ON_HAND.source} <= "products"\\."reorder_level"\\)`);
      expect(rows?.text).toMatch(above);
      expect(count?.text).toMatch(above);
      expect(count?.values).toEqual([BUSINESS]);
    });

    it('filters by the business alone when no filter is sent', async () => {
      const { service, ofVerb } = setUp({ select: [[], [{ count: '7' }]] });

      const page = await service.list(BUSINESS, { page: 9, limit: 20 });

      expect(page).toEqual({ data: [], meta: { page: 9, limit: 20, total: 7 } });
      const [rows, count] = ofVerb('select');
      expect(rows?.values).toEqual([BUSINESS, 20, 160]);
      expect(count?.values).toEqual([BUSINESS]);
    });
  });

  describe('get', () => {
    it('reads the product of the business in one statement, with the joined names', async () => {
      const { service, verbs, ofVerb } = setUp({ select: [[productRow({ isActive: false })]] });

      const product = await service.get(BUSINESS, PRODUCT);

      expect(product).toEqual({ ...PRODUCT_RESPONSE, isActive: false });
      expect(verbs()).toEqual(['select']);
      expect(ofVerb('select')[0]?.values).toEqual([PRODUCT, BUSINESS]);
    });

    it('answers "" for no category or supplier, and the default lead time without either', async () => {
      const { service } = setUp({
        select: [
          [
            productRow({
              categoryId: null,
              categoryName: null,
              preferredSupplierId: null,
              preferredSupplierName: null,
              ownLeadTimeDays: null,
              supplierLeadTimeDays: null,
            }),
          ],
        ],
      });

      expect(await service.get(BUSINESS, PRODUCT)).toEqual({
        ...PRODUCT_RESPONSE,
        categoryId: '',
        categoryName: '',
        preferredSupplierId: '',
        preferredSupplierName: '',
        leadTimeDays: 7,
        leadTimeSource: 'default',
      });
    });

    it("answers the supplier's lead time when the product has none of its own", async () => {
      const { service } = setUp({ select: [[productRow({ ownLeadTimeDays: null })]] });

      expect(await service.get(BUSINESS, PRODUCT)).toMatchObject({
        leadTimeDays: 5,
        leadTimeSource: 'supplier',
      });
    });

    it('answers E_NOT_FOUND for a product outside the business', async () => {
      const { service } = setUp({});

      await expect(service.get(BUSINESS, PRODUCT)).rejects.toMatchObject({
        code: 'E_NOT_FOUND',
      });
    });
  });

  describe('create', () => {
    it('locks each reference FOR SHARE, inserts with no read of the SKU, and reads back, all in one transaction', async () => {
      const { service, verbs, ofVerb } = setUp({
        select: [found(CATEGORY), found(UNIT), found(SUPPLIER), [productRow()]],
        insert: [found(PRODUCT)],
      });

      const product = await service.create(BUSINESS, CREATE_BODY);

      expect(product).toEqual(PRODUCT_RESPONSE);
      expect(verbs()).toEqual([
        'begin',
        'select',
        'select',
        'select',
        'insert',
        'select',
        'commit',
      ]);
      const [category, unit, supplier, readBack] = ofVerb('select');
      for (const [check, id] of [
        [category, CATEGORY],
        [unit, UNIT],
        [supplier, SUPPLIER],
      ] as const) {
        expect(check?.text).toMatch(/ for share$/);
        expect(check?.values).toEqual([id, BUSINESS, true]);
      }
      expect(ofVerb('insert')[0]?.values).toEqual(
        expect.arrayContaining([BUSINESS, CATEGORY, UNIT, SUPPLIER, Number.MAX_SAFE_INTEGER]),
      );
      expect(readBack?.text).not.toContain('for share');
      expect(readBack?.values).toEqual([PRODUCT, BUSINESS]);
    });

    it('checks only the unit, and stores no category, supplier or lead time as null', async () => {
      const { service, verbs, ofVerb } = setUp({
        select: [found(UNIT), [productRow()]],
        insert: [found(PRODUCT)],
      });

      await service.create(BUSINESS, {
        ...CREATE_BODY,
        categoryId: '',
        preferredSupplierId: '',
        leadTimeDays: undefined,
      });

      expect(verbs()).toEqual(['begin', 'select', 'insert', 'select', 'commit']);
      expect(ofVerb('select')[0]?.values).toEqual([UNIT, BUSINESS, true]);
      const insert = ofVerb('insert')[0];
      expect(insert?.values).not.toContain('');
      expect(insert?.values.filter((value) => value === null)).toHaveLength(2);
    });

    it('answers 422 naming every reference that is not active in the business, and writes nothing', async () => {
      const { service, verbs } = setUp({});

      const error = await failure(service.create(BUSINESS, CREATE_BODY));

      expect(error).toBeInstanceOf(AppException);
      expect(error).toMatchObject(
        invalid(
          ['categoryId', CATEGORY_MESSAGE],
          ['unitId', UNIT_MESSAGE],
          ['preferredSupplierId', SUPPLIER_MESSAGE],
        ),
      );
      expect(verbs()).toEqual(['begin', 'select', 'select', 'select', 'rollback']);
    });

    it('answers 422 on the unit alone when the others are active', async () => {
      const { service } = setUp({ select: [found(CATEGORY), [], found(SUPPLIER)] });

      const error = await failure(service.create(BUSINESS, CREATE_BODY));

      expect(error).toMatchObject(invalid(['unitId', UNIT_MESSAGE]));
    });

    it('answers E_SKU_TAKEN when the SKU index refuses the row, and rolls back', async () => {
      const { service, verbs } = setUp({
        select: [found(CATEGORY), found(UNIT), found(SUPPLIER)],
        insert: [uniqueViolation(SKU_INDEX)],
      });

      const error = await failure(service.create(BUSINESS, CREATE_BODY));

      expect(error).toBeInstanceOf(AppException);
      expect(error).toMatchObject({ code: 'E_SKU_TAKEN', status: 409 });
      expect(verbs()).toEqual(['begin', 'select', 'select', 'select', 'insert', 'rollback']);
    });

    it('passes on a failure from any other constraint', async () => {
      const { service } = setUp({
        select: [found(CATEGORY), found(UNIT), found(SUPPLIER)],
        insert: [uniqueViolation('products_pkey')],
      });

      const error = await failure(service.create(BUSINESS, CREATE_BODY));

      expect(error).not.toBeInstanceOf(AppException);
      expect(isUniqueViolation(error, 'products_pkey')).toBe(true);
    });
  });

  describe('update', () => {
    it('checks only the references sent, clears with "" and null, and reads back in one transaction', async () => {
      const { service, verbs, ofVerb } = setUp({
        select: [found(SUPPLIER), [productRow()]],
        update: [updated()],
      });

      const product = await service.update(BUSINESS, PRODUCT, {
        categoryId: '',
        preferredSupplierId: SUPPLIER,
        leadTimeDays: null,
      });

      expect(product).toEqual(PRODUCT_RESPONSE);
      expect(verbs()).toEqual(['begin', 'select', 'update', 'select', 'commit']);
      const [supplier, readBack] = ofVerb('select');
      expect(supplier?.text).toMatch(/ for share$/);
      expect(supplier?.values).toEqual([SUPPLIER, BUSINESS, true]);
      expect(ofVerb('update')[0]?.values).toEqual([
        null,
        SUPPLIER,
        null,
        expect.any(String),
        PRODUCT,
        BUSINESS,
      ]);
      expect(readBack?.values).toEqual([PRODUCT, BUSINESS]);
    });

    it('checks no reference when none is sent', async () => {
      const { service, verbs } = setUp({ select: [[productRow()]], update: [updated()] });

      await service.update(BUSINESS, PRODUCT, { name: 'Noodles', reorderLevel: 0 });

      expect(verbs()).toEqual(['begin', 'update', 'select', 'commit']);
    });

    it('answers 422 on a unit that is not active in the business, and writes nothing', async () => {
      const { service, verbs } = setUp({});

      const error = await failure(service.update(BUSINESS, PRODUCT, { unitId: UNIT }));

      expect(error).toMatchObject(invalid(['unitId', UNIT_MESSAGE]));
      expect(verbs()).toEqual(['begin', 'select', 'rollback']);
    });

    it('changes the unit of a product with no batch: checks batches after the update, in one transaction', async () => {
      const { service, verbs, ofVerb } = setUp({
        select: [found(OTHER_UNIT), [], [productRow({ unitId: OTHER_UNIT })]],
        update: [updated(UNIT)],
      });

      const product = await service.update(BUSINESS, PRODUCT, { unitId: OTHER_UNIT });

      expect(product).toEqual({ ...PRODUCT_RESPONSE, unitId: OTHER_UNIT });
      expect(verbs()).toEqual(['begin', 'select', 'update', 'select', 'select', 'commit']);
      const update = ofVerb('update')[0];
      expect(update?.text).toMatch(/ returning "id", old\.unit_id$/);
      expect(update?.values).toEqual([OTHER_UNIT, expect.any(String), PRODUCT, BUSINESS]);
      const [, batch] = ofVerb('select');
      expect(batch?.text).toMatch(/ from "batches" where /);
      expect(batch?.values).toEqual([BUSINESS, PRODUCT, 1]);
    });

    it('answers 409 E_PRODUCT_HAS_STOCK for a new unit once the product has a batch, and rolls back', async () => {
      const { service, verbs } = setUp({
        select: [found(OTHER_UNIT), [[1]]],
        update: [updated(UNIT)],
      });

      const error = await failure(
        service.update(BUSINESS, PRODUCT, { unitId: OTHER_UNIT, name: 'Noodles' }),
      );

      expect(error).toBeInstanceOf(AppException);
      expect(error).toMatchObject({ code: 'E_PRODUCT_HAS_STOCK', status: 409 });
      expect(verbs()).toEqual(['begin', 'select', 'update', 'select', 'rollback']);
    });

    it('checks no batch when the unit sent is the one the product already has', async () => {
      const { service, verbs } = setUp({
        select: [found(UNIT), [productRow()]],
        update: [updated(UNIT)],
      });

      await service.update(BUSINESS, PRODUCT, { unitId: UNIT });

      expect(verbs()).toEqual(['begin', 'select', 'update', 'select', 'commit']);
    });

    it('answers E_NOT_FOUND for a product outside the business', async () => {
      const { service, verbs } = setUp({});

      const error = await failure(service.update(BUSINESS, PRODUCT, { name: 'Noodles' }));

      expect(error).toMatchObject({ code: 'E_NOT_FOUND' });
      expect(verbs()).toEqual(['begin', 'update', 'rollback']);
    });

    it('answers E_SKU_TAKEN when the SKU index refuses the change', async () => {
      const { service, verbs } = setUp({ update: [uniqueViolation(SKU_INDEX)] });

      const error = await failure(service.update(BUSINESS, PRODUCT, { sku: 'RICE-50' }));

      expect(error).toMatchObject({ code: 'E_SKU_TAKEN', status: 409 });
      expect(verbs()).toEqual(['begin', 'update', 'rollback']);
    });
  });

  describe.each([
    ['deactivate', false],
    ['activate', true],
  ] as const)('%s', (method, isActive) => {
    it('writes only a product of the business in the other state, then reads it back', async () => {
      const { service, verbs, ofVerb } = setUp({ select: [[productRow({ isActive })]] });

      const product = await service[method](BUSINESS, PRODUCT);

      expect(product).toEqual({ ...PRODUCT_RESPONSE, isActive });
      expect(verbs()).toEqual(['update', 'select']);
      expect(ofVerb('update')[0]?.values).toEqual([
        isActive,
        expect.any(String),
        PRODUCT,
        BUSINESS,
        !isActive,
      ]);
      expect(ofVerb('select')[0]?.values).toEqual([PRODUCT, BUSINESS]);
    });

    it('answers E_NOT_FOUND for a product outside the business', async () => {
      const { service } = setUp({});

      await expect(service[method](BUSINESS, PRODUCT)).rejects.toMatchObject({
        code: 'E_NOT_FOUND',
      });
    });
  });
});
