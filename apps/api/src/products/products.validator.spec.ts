import type { z } from 'zod';
import { createProductBody, listProductsQuery, updateProductBody } from './index.js';

const BUSINESS = '0190f1a2-7b3c-7d4e-8f50-123456789abd';
const CATEGORY = '0190f1a2-7b3c-7d4e-8f50-123456789ac5';
const UNIT = '0190f1a2-7b3c-7d4e-8f50-123456789ab7';
const SUPPLIER = '0190f1a2-7b3c-7d4e-8f50-123456789ac1';
const ID_MESSAGE = 'Must be a UUID';
const MAX_PRICE = Number.MAX_SAFE_INTEGER;

const REQUIRED = { sku: 'NDL-CHK-70', name: 'Instant Noodles', unitId: UNIT, sellingPrice: 1250 };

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

// Every rule of a field, the same on create and on update.
const REJECTED: [Record<string, unknown>, string, string][] = [
  [{ sku: '' }, 'sku', 'Must not be blank'],
  [{ sku: ' \t ' }, 'sku', 'Must not be blank'],
  [{ sku: '\u0085' }, 'sku', 'Must not be blank'],
  [{ sku: 's'.repeat(65) }, 'sku', 'Must be at most 64 characters'],
  [{ sku: 'NDL\u0000' }, 'sku', 'Must not contain a null character'],
  [{ sku: 70 }, 'sku', 'Must be text'],
  [{ sku: null }, 'sku', 'Must be text'],
  [{ name: '' }, 'name', 'Must not be blank'],
  [{ name: '   ' }, 'name', 'Must not be blank'],
  [{ name: '\u0085\t' }, 'name', 'Must not be blank'],
  [{ name: 'n'.repeat(121) }, 'name', 'Must be at most 120 characters'],
  [{ name: 'Rice\u0000' }, 'name', 'Must not contain a null character'],
  [{ name: null }, 'name', 'Must be text'],
  [{ description: 'd'.repeat(1001) }, 'description', 'Must be at most 1000 characters'],
  [{ description: 'Bag\u0000' }, 'description', 'Must not contain a null character'],
  [{ description: null }, 'description', 'Must be text'],
  [{ categoryId: 'grains' }, 'categoryId', ID_MESSAGE],
  [{ categoryId: '0190f1a2-7b3c-0d4e-8f50-123456789ac5' }, 'categoryId', ID_MESSAGE],
  [{ categoryId: '00000000-0000-0000-0000-000000000000' }, 'categoryId', ID_MESSAGE],
  [{ categoryId: ' ' }, 'categoryId', ID_MESSAGE],
  [{ categoryId: null }, 'categoryId', ID_MESSAGE],
  [{ categoryId: 5 }, 'categoryId', ID_MESSAGE],
  [{ unitId: '' }, 'unitId', ID_MESSAGE],
  [{ unitId: 'piece' }, 'unitId', ID_MESSAGE],
  [{ unitId: null }, 'unitId', ID_MESSAGE],
  [{ sellingPrice: -1 }, 'sellingPrice', 'Must be zero or more'],
  [{ sellingPrice: 12.5 }, 'sellingPrice', 'Must be a whole number'],
  [{ sellingPrice: '1250' }, 'sellingPrice', 'Must be a whole number'],
  [{ sellingPrice: MAX_PRICE + 2 }, 'sellingPrice', `Must be at most ${MAX_PRICE}`],
  [{ sellingPrice: null }, 'sellingPrice', 'Must be a whole number'],
  [{ costPrice: -1 }, 'costPrice', 'Must be zero or more'],
  [{ costPrice: 0.5 }, 'costPrice', 'Must be a whole number'],
  [{ costPrice: MAX_PRICE + 2 }, 'costPrice', `Must be at most ${MAX_PRICE}`],
  [{ costPrice: null }, 'costPrice', 'Must be a whole number'],
  [{ preferredSupplierId: 'acme' }, 'preferredSupplierId', ID_MESSAGE],
  [{ preferredSupplierId: null }, 'preferredSupplierId', ID_MESSAGE],
  [{ leadTimeDays: -1 }, 'leadTimeDays', 'Must be at least 0'],
  [{ leadTimeDays: 366 }, 'leadTimeDays', 'Must be at most 365'],
  [{ leadTimeDays: 1.5 }, 'leadTimeDays', 'Must be a whole number'],
  [{ leadTimeDays: '7' }, 'leadTimeDays', 'Must be a whole number'],
  [{ tracksExpiry: 'true' }, 'tracksExpiry', 'Must be true or false'],
  [{ tracksExpiry: 1 }, 'tracksExpiry', 'Must be true or false'],
  [{ tracksExpiry: null }, 'tracksExpiry', 'Must be true or false'],
  [{ shelfLifeDays: -1 }, 'shelfLifeDays', 'Must be at least 0'],
  [{ shelfLifeDays: 3651 }, 'shelfLifeDays', 'Must be at most 3650'],
  [{ shelfLifeDays: 2.5 }, 'shelfLifeDays', 'Must be a whole number'],
  [{ shelfLifeDays: null }, 'shelfLifeDays', 'Must be a whole number'],
  [{ reorderLevel: -1 }, 'reorderLevel', 'Must be zero or more'],
  [{ reorderLevel: 2_147_483_648 }, 'reorderLevel', 'Must be at most 2147483647'],
  [{ reorderLevel: 1.5 }, 'reorderLevel', 'Must be a whole number'],
  [{ reorderLevel: null }, 'reorderLevel', 'Must be a whole number'],
];

const LONGEST = {
  sku: 's'.repeat(64),
  name: 'n'.repeat(120),
  description: 'd'.repeat(1000),
  categoryId: CATEGORY,
  unitId: UNIT,
  sellingPrice: MAX_PRICE,
  costPrice: MAX_PRICE,
  preferredSupplierId: SUPPLIER,
  leadTimeDays: 365,
  tracksExpiry: true,
  shelfLifeDays: 3650,
  reorderLevel: 2_147_483_647,
};

describe('listProductsQuery', () => {
  it('parses every filter with the paging defaults, lowercasing the ids', () => {
    expect(
      listProductsQuery.parse({
        isActive: 'false',
        categoryId: CATEGORY.toUpperCase(),
        supplierId: SUPPLIER,
        search: '  RICE \t  bag ',
        lowStock: 'true',
      }),
    ).toEqual({
      page: 1,
      limit: 20,
      isActive: false,
      categoryId: CATEGORY,
      supplierId: SUPPLIER,
      search: 'RICE bag',
      lowStock: true,
    });
    expect(listProductsQuery.parse({ isActive: 'true' }).isActive).toBe(true);
    expect(listProductsQuery.parse({ lowStock: 'false' }).lowStock).toBe(false);
  });

  it('composes a decomposed accent in the search, as stored SKUs are', () => {
    expect(listProductsQuery.parse({ search: 'café' }).search).toBe('café');
  });

  it('leaves out filters that were not sent', () => {
    expect(listProductsQuery.parse({})).toEqual({ page: 1, limit: 20 });
  });

  it.each([
    [{ isActive: 'yes' }, 'isActive', 'Must be true or false'],
    [{ isActive: '' }, 'isActive', 'Must not be blank'],
    [{ categoryId: 'grains' }, 'categoryId', ID_MESSAGE],
    [{ categoryId: '' }, 'categoryId', ID_MESSAGE],
    [{ categoryId: [CATEGORY, CATEGORY] }, 'categoryId', ID_MESSAGE],
    [{ supplierId: '00000000-0000-0000-0000-000000000000' }, 'supplierId', ID_MESSAGE],
    [{ supplierId: '' }, 'supplierId', ID_MESSAGE],
    [{ search: '   ' }, 'search', 'Must not be blank'],
    [{ search: 'a'.repeat(101) }, 'search', 'Must be at most 100 characters'],
    [{ lowStock: 'yes' }, 'lowStock', 'Must be true or false'],
    [{ lowStock: '' }, 'lowStock', 'Must not be blank'],
    [{ lowStock: ['true', 'false'] }, 'lowStock', 'Must be a single value'],
    [{ page: '0' }, 'page', 'Must be at least 1'],
    [{ limit: '101' }, 'limit', 'Must be at most 100'],
  ])('rejects %j', (query, path, message) => {
    expect(issues(listProductsQuery, query)).toEqual([{ path, message }]);
  });

  it('stays strict after extending the pagination query', () => {
    expect(unknownKeys(listProductsQuery, { sort: 'name' })).toEqual([
      { code: 'unrecognized_keys', path: '', keys: ['sort'] },
    ]);
  });
});

describe('createProductBody', () => {
  it('needs only sku, name, unitId and sellingPrice, and leaves leadTimeDays out', () => {
    expect(createProductBody.parse(REQUIRED)).toEqual({
      ...REQUIRED,
      description: '',
      categoryId: '',
      costPrice: 0,
      preferredSupplierId: '',
      tracksExpiry: false,
      shelfLifeDays: 0,
      reorderLevel: 0,
    });
    expect(createProductBody.parse(REQUIRED)).not.toHaveProperty('leadTimeDays');
  });

  it('tidies the SKU and the name, and only trims the description', () => {
    expect(
      createProductBody.parse({
        ...REQUIRED,
        sku: ' ndl \t chk\u008570 ',
        name: ' Instant  Noodles\u0085\n Chicken ',
        description: '\n Carton  of 40. ',
      }),
    ).toMatchObject({
      sku: 'ndl chk 70',
      name: 'Instant Noodles Chicken',
      description: 'Carton  of 40.',
    });
    expect(createProductBody.parse({ ...REQUIRED, name: 'Cafe\u0301 Latte' }).name).toBe(
      'Caf\u00e9 Latte',
    );
    expect(createProductBody.parse({ ...REQUIRED, sku: 'café' }).sku).toBe('café');
  });

  it('lowercases every id', () => {
    expect(
      createProductBody.parse({
        ...REQUIRED,
        categoryId: CATEGORY.toUpperCase(),
        unitId: UNIT.toUpperCase(),
        preferredSupplierId: SUPPLIER.toUpperCase(),
      }),
    ).toMatchObject({ categoryId: CATEGORY, unitId: UNIT, preferredSupplierId: SUPPLIER });
  });

  it('accepts every field at its limit, and prices and levels at 0', () => {
    expect(createProductBody.parse(LONGEST)).toEqual(LONGEST);
    const lowest = { sellingPrice: 0, costPrice: 0, leadTimeDays: 0, reorderLevel: 0 };
    expect(createProductBody.parse({ ...REQUIRED, ...lowest })).toMatchObject(lowest);
  });

  it('takes "" as no category and no supplier', () => {
    expect(
      createProductBody.parse({ ...REQUIRED, categoryId: '', preferredSupplierId: '' }),
    ).toMatchObject({ categoryId: '', preferredSupplierId: '' });
  });

  it.each(REJECTED)('rejects %j', (change, path, message) => {
    expect(issues(createProductBody, { ...REQUIRED, ...change })).toEqual([{ path, message }]);
  });

  it('rejects null for leadTimeDays, which only PATCH takes', () => {
    expect(issues(createProductBody, { ...REQUIRED, leadTimeDays: null })).toEqual([
      { path: 'leadTimeDays', message: 'Must be a whole number' },
    ]);
  });

  it('reports each required field on an empty body', () => {
    expect(issues(createProductBody, {})).toEqual([
      { path: 'sku', message: 'Required' },
      { path: 'name', message: 'Required' },
      { path: 'unitId', message: 'Required' },
      { path: 'sellingPrice', message: 'Required' },
    ]);
  });

  it('rejects keys it does not set, such as isActive, businessId or id', () => {
    expect(
      unknownKeys(createProductBody, {
        ...REQUIRED,
        isActive: false,
        businessId: BUSINESS,
        id: BUSINESS,
      }),
    ).toEqual([{ code: 'unrecognized_keys', path: '', keys: ['isActive', 'businessId', 'id'] }]);
  });
});

describe('updateProductBody', () => {
  it.each([
    { sku: 'NDL-CHK-70' },
    { name: 'Instant Noodles' },
    { description: 'Carton of 40.' },
    { categoryId: CATEGORY },
    { unitId: UNIT },
    { sellingPrice: 0 },
    { costPrice: MAX_PRICE },
    { preferredSupplierId: SUPPLIER },
    { leadTimeDays: 0 },
    { tracksExpiry: false },
    { shelfLifeDays: 0 },
    { reorderLevel: 0 },
    LONGEST,
  ])('accepts %j and sets no defaults', (body) => {
    expect(updateProductBody.parse(body)).toEqual(body);
  });

  it('takes "" as clearing the description, the category and the supplier', () => {
    expect(
      updateProductBody.parse({ description: ' ', categoryId: '', preferredSupplierId: '' }),
    ).toEqual({ description: '', categoryId: '', preferredSupplierId: '' });
  });

  it('takes null for leadTimeDays alone as a change', () => {
    expect(updateProductBody.parse({ leadTimeDays: null })).toEqual({ leadTimeDays: null });
  });

  it('tidies the SKU and the name and lowercases the ids the same way as create', () => {
    expect(
      updateProductBody.parse({
        sku: ' ndl \n chk ',
        name: ' Palm \t Oil ',
        unitId: UNIT.toUpperCase(),
      }),
    ).toEqual({ sku: 'ndl chk', name: 'Palm Oil', unitId: UNIT });
  });

  it('rejects an empty body', () => {
    expect(issues(updateProductBody, {})).toEqual([
      { path: '', message: 'Must include at least one field' },
    ]);
  });

  it.each(REJECTED)('rejects %j', (body, path, message) => {
    expect(issues(updateProductBody, body)).toEqual([{ path, message }]);
  });

  it('rejects keys it does not change, such as isActive or businessId', () => {
    expect(
      unknownKeys(updateProductBody, { name: 'Rice', isActive: false, businessId: BUSINESS }),
    ).toEqual([{ code: 'unrecognized_keys', path: '', keys: ['isActive', 'businessId'] }]);
  });
});
