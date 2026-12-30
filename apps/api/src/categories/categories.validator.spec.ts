import type { z } from 'zod';
import { createCategoryBody, listCategoriesQuery, updateCategoryBody } from './index.js';

const BUSINESS = '0190f1a2-7b3c-7d4e-8f50-123456789abd';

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

const REJECTED: [Record<string, unknown>, string, string][] = [
  [{ name: '' }, 'name', 'Must not be blank'],
  [{ name: ' \t\n ' }, 'name', 'Must not be blank'],
  [{ name: '\u0085' }, 'name', 'Must not be blank'],
  [{ name: 'n'.repeat(121) }, 'name', 'Must be at most 120 characters'],
  [{ name: 'Drinks\u0000' }, 'name', 'Must not contain a null character'],
  [{ name: 7 }, 'name', 'Must be text'],
  [{ name: null }, 'name', 'Must be text'],
  [{}, 'name', 'Required'],
];

describe('listCategoriesQuery', () => {
  it('parses every filter with the paging defaults', () => {
    expect(listCategoriesQuery.parse({ isActive: 'false', search: '  DRINKS  ' })).toEqual({
      page: 1,
      limit: 20,
      isActive: false,
      search: 'DRINKS',
    });
    expect(listCategoriesQuery.parse({ isActive: 'true' }).isActive).toBe(true);
  });

  it('tidies the search like a name, so a double space or a decomposed accent still matches', () => {
    expect(listCategoriesQuery.parse({ search: ' café \t  drinks\u0085' }).search).toBe(
      'café drinks',
    );
  });

  it('leaves out filters that were not sent', () => {
    expect(listCategoriesQuery.parse({})).toEqual({ page: 1, limit: 20 });
  });

  it.each([
    [{ isActive: 'yes' }, 'isActive', 'Must be true or false'],
    [{ isActive: '' }, 'isActive', 'Must not be blank'],
    [{ isActive: ['true', 'false'] }, 'isActive', 'Must be a single value'],
    [{ search: '   ' }, 'search', 'Must not be blank'],
    [{ search: '\u0085' }, 'search', 'Must not be blank'],
    [{ search: 'a'.repeat(101) }, 'search', 'Must be at most 100 characters'],
    [{ search: ['tea', 'coffee'] }, 'search', 'Must be text'],
    [{ page: '0' }, 'page', 'Must be at least 1'],
    [{ limit: '101' }, 'limit', 'Must be at most 100'],
    [{ limit: '' }, 'limit', 'Must not be blank'],
  ])('rejects %j', (query, path, message) => {
    expect(issues(listCategoriesQuery, query)).toEqual([{ path, message }]);
  });

  it('counts the search after tidying', () => {
    const search = `${'a'.repeat(50)}     ${'a'.repeat(49)}`;
    expect(listCategoriesQuery.parse({ search }).search).toHaveLength(100);
  });

  it('stays strict after extending the pagination query', () => {
    expect(unknownKeys(listCategoriesQuery, { sort: 'name' })).toEqual([
      { code: 'unrecognized_keys', path: '', keys: ['sort'] },
    ]);
  });
});

describe.each([
  ['createCategoryBody', createCategoryBody],
  ['updateCategoryBody', updateCategoryBody],
])('%s', (_name, schema) => {
  it('tidies the name, composing accents and making each run of whitespace one space', () => {
    expect(schema.parse({ name: ' Soft \t\n drinks ' })).toEqual({ name: 'Soft drinks' });
    expect(schema.parse({ name: 'Café\u0085Snacks' })).toEqual({
      name: 'Café Snacks',
    });
  });

  it('accepts a name of 120 characters, counted after tidying', () => {
    expect(schema.parse({ name: 'n'.repeat(120) })).toEqual({ name: 'n'.repeat(120) });
    const name = `${'n'.repeat(60)}     ${'n'.repeat(59)}`;
    expect(schema.parse({ name }).name).toHaveLength(120);
  });

  it.each(REJECTED)('rejects %j', (body, path, message) => {
    expect(issues(schema, body)).toEqual([{ path, message }]);
  });

  it('rejects keys it does not set, such as isActive, businessId or id', () => {
    expect(
      unknownKeys(schema, { name: 'Snacks', isActive: false, businessId: BUSINESS, id: BUSINESS }),
    ).toEqual([{ code: 'unrecognized_keys', path: '', keys: ['isActive', 'businessId', 'id'] }]);
  });
});
