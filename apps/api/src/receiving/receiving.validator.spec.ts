import type { z } from 'zod';
import { createReceiptBody } from './index.js';

const PRODUCT = '0190f1a2-7b3c-7d4e-8f50-123456789ad1';
const SUPPLIER = '0190f1a2-7b3c-7d4e-8f50-123456789ac1';
const ID_MESSAGE = 'Must be a UUID';
const DATE_MESSAGE = 'Must be a real date in YYYY-MM-DD format';
const MAX_INT4 = 2_147_483_647;
const MAX_COST = Number.MAX_SAFE_INTEGER;

const REQUIRED = { productId: PRODUCT, quantity: 40 };

function issues(schema: z.ZodType, value: unknown) {
  const result = schema.safeParse(value);
  return result.success
    ? []
    : result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
}

const unknownKeys = (schema: z.ZodType, value: unknown) =>
  schema.safeParse(value).error?.issues.map(({ code, path, ...issue }) => ({
    code,
    path: path.join('.'),
    keys: 'keys' in issue ? issue.keys : [],
  }));

describe('createReceiptBody', () => {
  it('needs only productId and quantity, and sets no defaults, which depend on stored data', () => {
    expect(createReceiptBody.parse(REQUIRED)).toEqual(REQUIRED);
  });

  it('accepts every field, lowercasing the ids', () => {
    const full = {
      productId: PRODUCT.toUpperCase(),
      quantity: 40,
      unitCost: 1100000,
      batchCode: 'LOT-2412-A',
      receivedDate: '2026-12-31',
      expiryDate: '2027-06-29',
      supplierId: SUPPLIER.toUpperCase(),
    };

    expect(createReceiptBody.parse(full)).toEqual({
      ...full,
      productId: PRODUCT,
      supplierId: SUPPLIER,
    });
  });

  it('takes "" for the batch code, the expiry date and the supplier as none', () => {
    expect(
      createReceiptBody.parse({ ...REQUIRED, batchCode: '', expiryDate: '', supplierId: '' }),
    ).toEqual({ ...REQUIRED, batchCode: '', expiryDate: '', supplierId: '' });
  });

  it.each([
    [' LOT \t 24  A ', 'LOT 24 A'],
    ['LOT\u008524', 'LOT 24'],
    ['café', 'café'],
    ['  ', ''],
    ['\u0085', ''],
  ])('tidies the batch code %j to %j', (batchCode, tidied) => {
    expect(createReceiptBody.parse({ ...REQUIRED, batchCode }).batchCode).toBe(tidied);
  });

  it('accepts every field at its limit', () => {
    const limits = {
      ...REQUIRED,
      quantity: MAX_INT4,
      unitCost: MAX_COST,
      batchCode: 'b'.repeat(64),
      receivedDate: '0001-01-01',
      expiryDate: '9999-12-31',
    };

    expect(createReceiptBody.parse(limits)).toEqual(limits);
    expect(createReceiptBody.parse({ ...REQUIRED, quantity: 1, unitCost: 0 })).toMatchObject({
      quantity: 1,
      unitCost: 0,
    });
  });

  it.each<[Record<string, unknown>, string, string]>([
    [{ productId: '' }, 'productId', ID_MESSAGE],
    [{ productId: 'rice' }, 'productId', ID_MESSAGE],
    [{ productId: '00000000-0000-0000-0000-000000000000' }, 'productId', ID_MESSAGE],
    [{ productId: '0190f1a2-7b3c-0d4e-8f50-123456789ad1' }, 'productId', ID_MESSAGE],
    [{ productId: null }, 'productId', ID_MESSAGE],
    [{ quantity: 0 }, 'quantity', 'Must be at least 1'],
    [{ quantity: -5 }, 'quantity', 'Must be at least 1'],
    [{ quantity: 1.5 }, 'quantity', 'Must be a whole number'],
    [{ quantity: '40' }, 'quantity', 'Must be a whole number'],
    [{ quantity: null }, 'quantity', 'Must be a whole number'],
    [{ quantity: MAX_INT4 + 1 }, 'quantity', `Must be at most ${MAX_INT4}`],
    [{ unitCost: -1 }, 'unitCost', 'Must be zero or more'],
    [{ unitCost: 0.5 }, 'unitCost', 'Must be a whole number'],
    [{ unitCost: '1250' }, 'unitCost', 'Must be a whole number'],
    [{ unitCost: MAX_COST + 2 }, 'unitCost', `Must be at most ${MAX_COST}`],
    [{ unitCost: null }, 'unitCost', 'Must be a whole number'],
    [{ batchCode: 'b'.repeat(65) }, 'batchCode', 'Must be at most 64 characters'],
    [{ batchCode: 'LOT\u0000' }, 'batchCode', 'Must not contain a null character'],
    [{ batchCode: 7 }, 'batchCode', 'Must be text'],
    [{ batchCode: null }, 'batchCode', 'Must be text'],
    [{ receivedDate: '' }, 'receivedDate', DATE_MESSAGE],
    [{ receivedDate: '2026-02-30' }, 'receivedDate', DATE_MESSAGE],
    [{ receivedDate: '31/12/2026' }, 'receivedDate', DATE_MESSAGE],
    [{ receivedDate: '2026-12-31T00:00:00Z' }, 'receivedDate', DATE_MESSAGE],
    [{ receivedDate: '0000-01-01' }, 'receivedDate', DATE_MESSAGE],
    [{ receivedDate: null }, 'receivedDate', DATE_MESSAGE],
    [{ expiryDate: ' ' }, 'expiryDate', DATE_MESSAGE],
    [{ expiryDate: '2027-02-29' }, 'expiryDate', DATE_MESSAGE],
    [{ expiryDate: '2027-6-29' }, 'expiryDate', DATE_MESSAGE],
    [{ expiryDate: '0000-12-31' }, 'expiryDate', DATE_MESSAGE],
    [{ expiryDate: null }, 'expiryDate', DATE_MESSAGE],
    [{ expiryDate: 20270629 }, 'expiryDate', DATE_MESSAGE],
    [{ supplierId: 'acme' }, 'supplierId', ID_MESSAGE],
    [{ supplierId: ' ' }, 'supplierId', ID_MESSAGE],
    [{ supplierId: '00000000-0000-0000-0000-000000000000' }, 'supplierId', ID_MESSAGE],
    [{ supplierId: null }, 'supplierId', ID_MESSAGE],
  ])('rejects %j', (change, path, message) => {
    expect(issues(createReceiptBody, { ...REQUIRED, ...change })).toEqual([{ path, message }]);
  });

  it('reports each required field on an empty body', () => {
    expect(issues(createReceiptBody, {})).toEqual([
      { path: 'productId', message: 'Required' },
      { path: 'quantity', message: 'Required' },
    ]);
  });

  it('rejects keys it does not set, such as businessId, userId or quantityRemaining', () => {
    expect(
      unknownKeys(createReceiptBody, {
        ...REQUIRED,
        businessId: PRODUCT,
        userId: PRODUCT,
        quantityRemaining: 1,
      }),
    ).toEqual([
      {
        code: 'unrecognized_keys',
        path: '',
        keys: ['businessId', 'userId', 'quantityRemaining'],
      },
    ]);
  });
});
