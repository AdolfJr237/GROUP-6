import type { z } from 'zod';
import { listBatchesQuery } from './index.js';

const PRODUCT = '0190f1a2-7b3c-7d4e-8f50-123456789ad1';
const SUPPLIER = '0190f1a2-7b3c-7d4e-8f50-123456789ac1';
const ID_MESSAGE = 'Must be a UUID';

function issues(schema: z.ZodType, value: unknown) {
  const result = schema.safeParse(value);
  return result.success
    ? []
    : result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
}

describe('listBatchesQuery', () => {
  it('parses every filter with the paging defaults, lowercasing the ids', () => {
    expect(
      listBatchesQuery.parse({
        productId: PRODUCT.toUpperCase(),
        supplierId: SUPPLIER,
        inStock: 'true',
        expired: 'false',
        expiringWithinDays: '30',
      }),
    ).toEqual({
      page: 1,
      limit: 20,
      productId: PRODUCT,
      supplierId: SUPPLIER,
      inStock: true,
      expired: false,
      expiringWithinDays: 30,
    });
    expect(listBatchesQuery.parse({ inStock: 'false', expired: 'true' })).toMatchObject({
      inStock: false,
      expired: true,
    });
  });

  it('takes expiringWithinDays from 0 to 365', () => {
    expect(listBatchesQuery.parse({ expiringWithinDays: '0' }).expiringWithinDays).toBe(0);
    expect(listBatchesQuery.parse({ expiringWithinDays: '365' }).expiringWithinDays).toBe(365);
  });

  it('leaves out filters that were not sent', () => {
    expect(listBatchesQuery.parse({})).toEqual({ page: 1, limit: 20 });
  });

  it.each([
    [{ productId: 'rice' }, 'productId', ID_MESSAGE],
    [{ productId: '' }, 'productId', ID_MESSAGE],
    [{ productId: [PRODUCT, PRODUCT] }, 'productId', ID_MESSAGE],
    [{ supplierId: '00000000-0000-0000-0000-000000000000' }, 'supplierId', ID_MESSAGE],
    [{ supplierId: '' }, 'supplierId', ID_MESSAGE],
    [{ inStock: 'yes' }, 'inStock', 'Must be true or false'],
    [{ inStock: '' }, 'inStock', 'Must not be blank'],
    [{ inStock: ['true', 'false'] }, 'inStock', 'Must be a single value'],
    [{ expired: '1' }, 'expired', 'Must be true or false'],
    [{ expired: '' }, 'expired', 'Must not be blank'],
    [{ expiringWithinDays: '366' }, 'expiringWithinDays', 'Must be at most 365'],
    [{ expiringWithinDays: '-1' }, 'expiringWithinDays', 'Must be a whole number'],
    [{ expiringWithinDays: '1.5' }, 'expiringWithinDays', 'Must be a whole number'],
    [{ expiringWithinDays: '' }, 'expiringWithinDays', 'Must not be blank'],
    [{ expiringWithinDays: ['1', '2'] }, 'expiringWithinDays', 'Must be a single value'],
    [{ page: '0' }, 'page', 'Must be at least 1'],
    [{ limit: '101' }, 'limit', 'Must be at most 100'],
  ])('rejects %j', (query, path, message) => {
    expect(issues(listBatchesQuery, query)).toEqual([{ path, message }]);
  });

  it('stays strict after extending the pagination query', () => {
    const result = listBatchesQuery.safeParse({ search: 'rice', businessId: PRODUCT });

    expect(result.error?.issues).toEqual([
      expect.objectContaining({ code: 'unrecognized_keys', keys: ['search', 'businessId'] }),
    ]);
  });
});
