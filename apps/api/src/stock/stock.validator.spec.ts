import type { z } from 'zod';
import { listStockQuery } from './index.js';

const CATEGORY = '0190f1a2-7b3c-7d4e-8f50-123456789ac5';
const ID_MESSAGE = 'Must be a UUID';

function issues(schema: z.ZodType, value: unknown) {
  const result = schema.safeParse(value);
  return result.success
    ? []
    : result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
}

describe('listStockQuery', () => {
  it('parses every filter with the paging defaults, lowercasing the category id', () => {
    expect(
      listStockQuery.parse({
        search: '  RICE \t  bag ',
        categoryId: CATEGORY.toUpperCase(),
        isActive: 'false',
        lowStock: 'true',
      }),
    ).toEqual({
      page: 1,
      limit: 20,
      search: 'RICE bag',
      categoryId: CATEGORY,
      isActive: false,
      lowStock: true,
    });
    expect(listStockQuery.parse({ isActive: 'true', lowStock: 'false' })).toMatchObject({
      isActive: true,
      lowStock: false,
    });
  });

  it('composes a decomposed accent in the search, as stored names are', () => {
    expect(listStockQuery.parse({ search: 'café' }).search).toBe('café');
  });

  it('leaves out filters that were not sent', () => {
    expect(listStockQuery.parse({})).toEqual({ page: 1, limit: 20 });
  });

  it.each([
    [{ lowStock: 'yes' }, 'lowStock', 'Must be true or false'],
    [{ lowStock: '' }, 'lowStock', 'Must not be blank'],
    [{ lowStock: ['true', 'false'] }, 'lowStock', 'Must be a single value'],
    [{ isActive: '1' }, 'isActive', 'Must be true or false'],
    [{ isActive: '' }, 'isActive', 'Must not be blank'],
    [{ categoryId: 'grains' }, 'categoryId', ID_MESSAGE],
    [{ categoryId: '' }, 'categoryId', ID_MESSAGE],
    [{ categoryId: '00000000-0000-0000-0000-000000000000' }, 'categoryId', ID_MESSAGE],
    [{ search: '   ' }, 'search', 'Must not be blank'],
    [{ search: '\u0085' }, 'search', 'Must not be blank'],
    [{ search: 'a'.repeat(101) }, 'search', 'Must be at most 100 characters'],
    [{ search: ['rice', 'oil'] }, 'search', 'Must be text'],
    [{ page: '0' }, 'page', 'Must be at least 1'],
    [{ limit: '101' }, 'limit', 'Must be at most 100'],
  ])('rejects %j', (query, path, message) => {
    expect(issues(listStockQuery, query)).toEqual([{ path, message }]);
  });

  it('stays strict after extending the pagination query, so a supplierId filter is refused', () => {
    expect(issues(listStockQuery, { supplierId: CATEGORY })).toEqual([
      { path: '', message: expect.any(String) },
    ]);
  });
});
