import type pg from 'pg';
import { AppException } from '../common/errors/index.js';
import { isUniqueViolation } from '../database/database-errors.js';
import { createDatabase } from '../database/database.module.js';
import { EXPIRY_MESSAGES } from './receipt-rules.js';
import { ReceivingService } from './receiving.service.js';

const BUSINESS = '0190f1a2-7b3c-7d4e-8f50-123456789abd';
const USER = '0190f1a2-7b3c-7d4e-8f50-123456789abe';
const PRODUCT = '0190f1a2-7b3c-7d4e-8f50-123456789ad1';
const SUPPLIER = '0190f1a2-7b3c-7d4e-8f50-123456789ac1';
const PREFERRED = '0190f1a2-7b3c-7d4e-8f50-123456789ac2';
const BATCH = '0190f1a2-7b3c-7d4e-8f50-123456789ae1';
const TODAY = '2026-12-31';
const CREATED = '2026-12-31T09:30:00.000Z';
const CODE_INDEX = 'batches_business_id_product_id_batch_code_unique';
const GENERATED_CODE = /^B-20261231-[0-9A-HJKMNP-TV-Z]{4}$/;
const PRODUCT_MESSAGE = 'Must be an active product of your business';
const SUPPLIER_MESSAGE = 'Must be an active supplier of your business';

// The product as the FOR SHARE read answers it: bigint cost arrives as text.
const PRODUCT_ROW = {
  costPrice: '1100000',
  tracksExpiry: true,
  shelfLifeDays: 180,
  preferredSupplierId: PREFERRED as string | null,
};

const BATCH_ROW = {
  id: BATCH,
  productId: PRODUCT,
  productSku: 'NDL-CHK-70',
  productName: 'Instant Noodles',
  unitAbbreviation: 'ctn',
  batchCode: 'LOT-1',
  quantityReceived: 40,
  quantityRemaining: 40,
  unitCost: '9007199254740991',
  receivedDate: '2026-12-30',
  expiryDate: '2027-01-15' as string | null,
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
  batchCode: 'LOT-1',
  quantityReceived: 40,
  quantityRemaining: 40,
  unitCost: Number.MAX_SAFE_INTEGER,
  receivedDate: '2026-12-30',
  expiryDate: '2027-01-15',
  supplierId: SUPPLIER,
  supplierName: 'Acme Foods',
  createdAt: CREATED,
};

const FULL_RECEIPT = {
  productId: PRODUCT,
  quantity: 40,
  unitCost: Number.MAX_SAFE_INTEGER,
  batchCode: 'LOT-1',
  receivedDate: '2026-12-30',
  expiryDate: '2027-01-15',
  supplierId: SUPPLIER,
};

const productRow = (change: Partial<typeof PRODUCT_ROW> = {}) =>
  Object.values({ ...PRODUCT_ROW, ...change });
const batchRow = (change: Partial<typeof BATCH_ROW> = {}) =>
  Object.values({ ...BATCH_ROW, ...change });
const today = (date: string | null = TODAY) => [{ today: date }];
const found = (id: string) => [[id]];

const uniqueViolation = (constraint: string) =>
  Object.assign(new Error('duplicate key value violates unique constraint'), {
    code: '23505',
    constraint,
  });

interface Call {
  text: string;
  values: unknown[];
}

type Script = Record<string, (unknown[] | Error)[]>;

// Names each statement, so a test reads as the steps of the write.
function stepOf(text: string): string {
  if (text.startsWith('select (select')) return 'today';
  if (/from "products" .* for share$/.test(text)) return 'lock product';
  if (/from "suppliers" .* for share$/.test(text)) return 'lock supplier';
  if (text.startsWith('insert into "batches"')) return 'insert batch';
  if (text.startsWith('insert into "stock_movements"')) return 'insert movement';
  if (/^select .* from "batches"/.test(text)) return 'read batch';
  return text;
}

// Answers each statement with the next scripted rows for its first word, or fails with a scripted error, and logs it.
function fakePool(script: Script) {
  const calls: Call[] = [];
  const query = vi.fn((config: { text: string }, values: unknown[] = []) => {
    calls.push({ text: config.text, values });
    const next = script[config.text.split(' ')[0] ?? '']?.shift();
    return next instanceof Error ? Promise.reject(next) : Promise.resolve({ rows: next ?? [] });
  });
  const db = createDatabase({ query } as unknown as pg.Pool);
  const steps = () => calls.map(({ text }) => stepOf(text));
  const ofVerb = (verb: string) => calls.filter(({ text }) => text.startsWith(verb));
  return { db, calls, steps, ofVerb };
}

function setUp(script: Script) {
  const pool = fakePool(script);
  return { ...pool, service: new ReceivingService(pool.db) };
}

const failure = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);

const invalid = (...details: [string, string][]) => ({
  code: 'E_VALIDATION',
  status: 422,
  details: details.map(([field, message]) => ({ field, message })),
});

const WRITE_STEPS = [
  'savepoint sp1',
  'insert batch',
  'release savepoint sp1',
  'insert movement',
  'read batch',
];

describe('ReceivingService', () => {
  describe('receive', () => {
    it('reads today, locks the product and supplier FOR SHARE, writes the batch in a savepoint and the movement, and reads back, in one transaction', async () => {
      const { service, steps, ofVerb } = setUp({
        select: [today(), [productRow()], found(SUPPLIER), [batchRow()]],
        insert: [found(BATCH), []],
      });

      const batch = await service.receive(BUSINESS, USER, FULL_RECEIPT);

      expect(batch).toEqual(BATCH_RESPONSE);
      expect(steps()).toEqual([
        'begin',
        'today',
        'lock product',
        'lock supplier',
        ...WRITE_STEPS,
        'commit',
      ]);
      const [todayRead, product, supplier, readBack] = ofVerb('select');
      expect(todayRead?.text).toContain('(now() at time zone b.timezone)::date');
      expect(todayRead?.values).toEqual([BUSINESS]);
      for (const [check, id] of [
        [product, PRODUCT],
        [supplier, SUPPLIER],
      ] as const) {
        expect(check?.text).toMatch(/ for share$/);
        expect(check?.values).toEqual([id, BUSINESS, true]);
      }
      const [batchInsert, movementInsert] = ofVerb('insert');
      expect(batchInsert?.text).toMatch(/^insert into "batches"/);
      expect(batchInsert?.values).toEqual([
        BUSINESS,
        PRODUCT,
        'LOT-1',
        40,
        40,
        Number.MAX_SAFE_INTEGER,
        '2026-12-30',
        '2027-01-15',
        SUPPLIER,
      ]);
      expect(movementInsert?.text).toMatch(/^insert into "stock_movements"/);
      expect(movementInsert?.values).toEqual([BUSINESS, PRODUCT, BATCH, 'receipt', 40, USER]);
      expect(readBack?.text).not.toContain('for share');
      expect(readBack?.values).toEqual([BATCH, BUSINESS]);
    });

    it('defaults the cost, today, a generated code, the expiry from the shelf life and the active preferred supplier', async () => {
      const { service, ofVerb } = setUp({
        select: [today(), [productRow()], found(PREFERRED), [batchRow()]],
        insert: [found(BATCH), []],
      });

      await service.receive(BUSINESS, USER, { productId: PRODUCT, quantity: 5 });

      const [, , supplier] = ofVerb('select');
      expect(supplier?.text).toMatch(/ for share$/);
      expect(supplier?.values).toEqual([PREFERRED, BUSINESS, true]);
      expect(ofVerb('insert')[0]?.values).toEqual([
        BUSINESS,
        PRODUCT,
        expect.stringMatching(GENERATED_CODE),
        5,
        5,
        1100000,
        TODAY,
        '2027-06-29',
        PREFERRED,
      ]);
      expect(ofVerb('insert')[1]?.values).toEqual([BUSINESS, PRODUCT, BATCH, 'receipt', 5, USER]);
    });

    it('generates a code for "" and builds it from the received date sent', async () => {
      const { service, ofVerb } = setUp({
        select: [today(), [productRow()], found(SUPPLIER), [batchRow()]],
        insert: [found(BATCH), []],
      });

      await service.receive(BUSINESS, USER, {
        ...FULL_RECEIPT,
        batchCode: '',
        receivedDate: '2026-02-03',
      });

      expect(ofVerb('insert')[0]?.values[2]).toMatch(/^B-20260203-[0-9A-HJKMNP-TV-Z]{4}$/);
    });

    it('stores no supplier when the preferred supplier is no longer active', async () => {
      const { service, ofVerb } = setUp({
        select: [today(), [productRow()], [], [batchRow({ supplierId: null, supplierName: null })]],
        insert: [found(BATCH), []],
      });

      const batch = await service.receive(BUSINESS, USER, { productId: PRODUCT, quantity: 5 });

      expect(batch).toMatchObject({ supplierId: '', supplierName: '' });
      expect(ofVerb('select')[2]?.values).toEqual([PREFERRED, BUSINESS, true]);
      expect(ofVerb('insert')[0]?.values.at(-1)).toBeNull();
    });

    it('reads no supplier for a product with no preferred supplier, or when "" is sent', async () => {
      for (const [preferredSupplierId, supplierId] of [
        [null, undefined],
        [PREFERRED, ''],
      ] as const) {
        const { service, steps, ofVerb } = setUp({
          select: [today(), [productRow({ preferredSupplierId })], [batchRow()]],
          insert: [found(BATCH), []],
        });

        await service.receive(BUSINESS, USER, { productId: PRODUCT, quantity: 5, supplierId });

        expect(steps()).toEqual(['begin', 'today', 'lock product', ...WRITE_STEPS, 'commit']);
        expect(ofVerb('insert')[0]?.values.at(-1)).toBeNull();
      }
    });

    it('stores no expiry for a product that does not track expiry', async () => {
      const { service, ofVerb } = setUp({
        select: [today(), [productRow({ tracksExpiry: false })], [batchRow({ expiryDate: null })]],
        insert: [found(BATCH), []],
      });

      const batch = await service.receive(BUSINESS, USER, {
        ...FULL_RECEIPT,
        expiryDate: '',
        supplierId: '',
      });

      expect(batch.expiryDate).toBe('');
      expect(ofVerb('insert')[0]?.values.slice(-2)).toEqual([null, null]);
    });

    it('accepts a received date of today', async () => {
      const { service, ofVerb } = setUp({
        select: [today(), [productRow()], [batchRow()]],
        insert: [found(BATCH), []],
      });

      await service.receive(BUSINESS, USER, {
        ...FULL_RECEIPT,
        receivedDate: TODAY,
        supplierId: '',
      });

      expect(ofVerb('insert')[0]?.values[6]).toBe(TODAY);
    });

    it('answers 422 on productId for a product that is not active in the business, and writes nothing', async () => {
      const { service, steps } = setUp({ select: [today(), [], found(SUPPLIER)] });

      const error = await failure(service.receive(BUSINESS, USER, FULL_RECEIPT));

      expect(error).toBeInstanceOf(AppException);
      expect(error).toMatchObject(invalid(['productId', PRODUCT_MESSAGE]));
      expect(steps()).toEqual(['begin', 'today', 'lock product', 'lock supplier', 'rollback']);
    });

    it('answers 422 on supplierId for a supplier sent that is not active in the business', async () => {
      const { service, steps } = setUp({ select: [today(), [productRow()], []] });

      const error = await failure(service.receive(BUSINESS, USER, FULL_RECEIPT));

      expect(error).toMatchObject(invalid(['supplierId', SUPPLIER_MESSAGE]));
      expect(steps().at(-1)).toBe('rollback');
    });

    it('answers 422 on a received date after today', async () => {
      const { service } = setUp({ select: [today(), [productRow()], found(SUPPLIER)] });

      const error = await failure(
        service.receive(BUSINESS, USER, {
          ...FULL_RECEIPT,
          receivedDate: '2027-01-01',
          expiryDate: '2027-01-15',
        }),
      );

      expect(error).toMatchObject(invalid(['receivedDate', 'Must not be in the future']));
    });

    it.each([
      [
        'no expiry for a product with no shelf life',
        { shelfLifeDays: 0 },
        undefined,
        EXPIRY_MESSAGES.required,
      ],
      ['"" for a product with no shelf life', { shelfLifeDays: 0 }, '', EXPIRY_MESSAGES.required],
      ['an expiry before the received date', {}, '2026-12-29', EXPIRY_MESSAGES.beforeReceived],
      [
        'an expiry for a product that does not track expiry',
        { tracksExpiry: false },
        '2027-01-15',
        EXPIRY_MESSAGES.notTracked,
      ],
    ])('answers 422 on expiryDate for %s', async (_label, product, expiryDate, message) => {
      const { service } = setUp({ select: [today(), [productRow(product)], found(SUPPLIER)] });

      const error = await failure(service.receive(BUSINESS, USER, { ...FULL_RECEIPT, expiryDate }));

      expect(error).toMatchObject(invalid(['expiryDate', message]));
    });

    it('answers 422 naming every problem in field order', async () => {
      const { service } = setUp({ select: [today(), [], []] });

      const error = await failure(
        service.receive(BUSINESS, USER, { ...FULL_RECEIPT, receivedDate: '2027-01-01' }),
      );

      expect(error).toMatchObject(
        invalid(
          ['productId', PRODUCT_MESSAGE],
          ['receivedDate', 'Must not be in the future'],
          ['supplierId', SUPPLIER_MESSAGE],
        ),
      );
    });

    it('compares the received date with the expiry date it defaulted to today', async () => {
      const { service } = setUp({ select: [today(), [productRow()], found(SUPPLIER)] });

      const error = await failure(
        service.receive(BUSINESS, USER, {
          ...FULL_RECEIPT,
          receivedDate: undefined,
          expiryDate: '2026-12-30',
        }),
      );

      expect(error).toMatchObject(invalid(['expiryDate', EXPIRY_MESSAGES.beforeReceived]));
    });

    it('retries a generated code the index refuses, each in its own savepoint', async () => {
      const { service, steps, ofVerb } = setUp({
        select: [today(), [productRow()], found(SUPPLIER), [batchRow()]],
        insert: [uniqueViolation(CODE_INDEX), uniqueViolation(CODE_INDEX), found(BATCH), []],
      });

      const batch = await service.receive(BUSINESS, USER, {
        ...FULL_RECEIPT,
        batchCode: undefined,
      });

      expect(batch).toEqual(BATCH_RESPONSE);
      expect(steps().slice(4)).toEqual([
        'savepoint sp1',
        'insert batch',
        'rollback to savepoint sp1',
        'savepoint sp1',
        'insert batch',
        'rollback to savepoint sp1',
        ...WRITE_STEPS,
        'commit',
      ]);
      const codes = ofVerb('insert')
        .slice(0, 3)
        .map(({ values }) => values[2]);
      for (const code of codes) expect(code).toMatch(/^B-20261230-[0-9A-HJKMNP-TV-Z]{4}$/);
    });

    it('gives up after three refused generated codes and passes the violation on', async () => {
      const { service, steps } = setUp({
        select: [today(), [productRow()], found(SUPPLIER)],
        insert: [
          uniqueViolation(CODE_INDEX),
          uniqueViolation(CODE_INDEX),
          uniqueViolation(CODE_INDEX),
        ],
      });

      const error = await failure(
        service.receive(BUSINESS, USER, { ...FULL_RECEIPT, batchCode: '' }),
      );

      expect(error).not.toBeInstanceOf(AppException);
      expect(isUniqueViolation(error, CODE_INDEX)).toBe(true);
      expect(steps().filter((step) => step === 'insert batch')).toHaveLength(3);
      expect(steps().at(-1)).toBe('rollback');
    });

    it('answers E_BATCH_CODE_TAKEN for a code sent that the index refuses, without a retry, and rolls back', async () => {
      const { service, steps } = setUp({
        select: [today(), [productRow()], found(SUPPLIER)],
        insert: [uniqueViolation(CODE_INDEX)],
      });

      const error = await failure(service.receive(BUSINESS, USER, FULL_RECEIPT));

      expect(error).toBeInstanceOf(AppException);
      expect(error).toMatchObject({ code: 'E_BATCH_CODE_TAKEN', status: 409 });
      expect(steps().slice(4)).toEqual([
        'savepoint sp1',
        'insert batch',
        'rollback to savepoint sp1',
        'rollback',
      ]);
    });

    it('passes on a failure from any other constraint', async () => {
      const { service } = setUp({
        select: [today(), [productRow()], found(SUPPLIER)],
        insert: [uniqueViolation('batches_pkey')],
      });

      const error = await failure(service.receive(BUSINESS, USER, FULL_RECEIPT));

      expect(error).not.toBeInstanceOf(AppException);
      expect(isUniqueViolation(error, 'batches_pkey')).toBe(true);
    });

    it('rolls the batch back with the transaction when the movement cannot be written', async () => {
      const broken = new Error('insert into stock_movements failed');
      const { service, steps } = setUp({
        select: [today(), [productRow()], found(SUPPLIER)],
        insert: [found(BATCH), broken],
      });

      const error = await failure(service.receive(BUSINESS, USER, FULL_RECEIPT));

      expect((error as Error).cause).toBe(broken);
      expect(steps().slice(4)).toEqual([
        'savepoint sp1',
        'insert batch',
        'release savepoint sp1',
        'insert movement',
        'rollback',
      ]);
    });

    it("writes inside the caller's transaction when given one, opening none of its own", async () => {
      const own = fakePool({});
      const caller = fakePool({
        select: [today(), [productRow()], found(SUPPLIER), [batchRow()]],
        insert: [found(BATCH), []],
      });
      const service = new ReceivingService(own.db);

      const batch = await caller.db.transaction((tx) =>
        service.receive(BUSINESS, USER, FULL_RECEIPT, tx),
      );

      expect(batch).toEqual(BATCH_RESPONSE);
      expect(own.calls).toEqual([]);
      expect(caller.steps()).toEqual([
        'begin',
        'today',
        'lock product',
        'lock supplier',
        ...WRITE_STEPS,
        'commit',
      ]);
    });
  });
});
