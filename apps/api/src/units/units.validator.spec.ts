import type { z } from 'zod';
import { createUnitBody, listUnitsQuery, updateUnitBody } from './index.js';

function issues(schema: z.ZodType, value: unknown) {
  const result = schema.safeParse(value);
  return result.success
    ? []
    : result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
}

describe('listUnitsQuery', () => {
  it('parses every filter with the paging defaults', () => {
    expect(listUnitsQuery.parse({ isActive: 'false', search: '  KG  ' })).toEqual({
      page: 1,
      limit: 20,
      isActive: false,
      search: 'KG',
    });
    expect(listUnitsQuery.parse({ isActive: 'true' }).isActive).toBe(true);
  });

  it('tidies the search like a name, so a double space or a decomposed accent still matches', () => {
    expect(listUnitsQuery.parse({ search: ' cafe\u0301 \t  box\u0085' }).search).toBe(
      'caf\u00e9 box',
    );
  });

  it('leaves out filters that were not sent', () => {
    expect(listUnitsQuery.parse({})).toEqual({ page: 1, limit: 20 });
  });

  it.each([
    [{ isActive: 'yes' }, 'isActive', 'Must be true or false'],
    [{ isActive: '' }, 'isActive', 'Must not be blank'],
    [{ search: '   ' }, 'search', 'Must not be blank'],
    [{ search: '\u0085' }, 'search', 'Must not be blank'],
    [{ search: 'a'.repeat(101) }, 'search', 'Must be at most 100 characters'],
    [{ search: ['kg', 'g'] }, 'search', 'Must be text'],
    [{ page: '0' }, 'page', 'Must be at least 1'],
    [{ limit: '101' }, 'limit', 'Must be at most 100'],
  ])('rejects %j', (query, path, message) => {
    expect(issues(listUnitsQuery, query)).toEqual([{ path, message }]);
  });

  it('stays strict after extending the pagination query', () => {
    expect(issues(listUnitsQuery, { sort: 'name' })).toEqual([
      { path: '', message: expect.any(String) },
    ]);
  });
});

describe('createUnitBody', () => {
  const valid = { name: ' Bottle ', abbreviation: ' btl ' };

  it('trims both values', () => {
    expect(createUnitBody.parse(valid)).toEqual({ name: 'Bottle', abbreviation: 'btl' });
  });

  it('tidies the name and the abbreviation, composing accents and making each run of spaces one', () => {
    expect(
      createUnitBody.parse({ name: ' Piece \t  Box ', abbreviation: ' p \n b\u0085' }),
    ).toEqual({
      name: 'Piece Box',
      abbreviation: 'p b',
    });
    expect(createUnitBody.parse({ name: 'Crate', abbreviation: 'café' }).abbreviation).toBe('café');
    expect(createUnitBody.parse({ name: 'Café', abbreviation: 'c' }).name).toBe('Café');
  });

  it('accepts a name of 50 characters and an abbreviation of 10', () => {
    const body = { name: 'n'.repeat(50), abbreviation: 'a'.repeat(10) };
    expect(createUnitBody.parse(body)).toEqual(body);
  });

  it('counts the abbreviation after tidying', () => {
    const abbreviation = ` ${'a'.repeat(5)}    ${'a'.repeat(4)} `;
    expect(createUnitBody.parse({ name: 'Crate', abbreviation }).abbreviation).toHaveLength(10);
  });

  it('counts the name after tidying', () => {
    const name = `${'n'.repeat(25)}     ${'n'.repeat(24)}`;
    expect(createUnitBody.parse({ name, abbreviation: 'n' }).name).toHaveLength(50);
  });

  it.each([
    [{ name: '  ' }, 'name', 'Must not be blank'],
    [{ name: 'n'.repeat(51) }, 'name', 'Must be at most 50 characters'],
    [{ name: 'Bot\u0000tle' }, 'name', 'Must not contain a null character'],
    [{ name: 7 }, 'name', 'Must be text'],
    [{ abbreviation: '' }, 'abbreviation', 'Must not be blank'],
    [{ abbreviation: '\u0085' }, 'abbreviation', 'Must not be blank'],
    [{ abbreviation: 'a'.repeat(11) }, 'abbreviation', 'Must be at most 10 characters'],
    [{ abbreviation: 'k\u0000g' }, 'abbreviation', 'Must not contain a null character'],
    [{ abbreviation: 7 }, 'abbreviation', 'Must be text'],
  ])('rejects %j', (change, path, message) => {
    expect(issues(createUnitBody, { ...valid, ...change })).toEqual([{ path, message }]);
  });

  it('reports each missing field as required', () => {
    expect(issues(createUnitBody, {})).toEqual([
      { path: 'name', message: 'Required' },
      { path: 'abbreviation', message: 'Required' },
    ]);
  });

  it('rejects keys it does not set, such as isActive or businessId', () => {
    expect(createUnitBody.safeParse({ ...valid, isActive: false }).success).toBe(false);
    expect(
      createUnitBody.safeParse({ ...valid, businessId: '0190f1a2-7b3c-7d4e-8f50-123456789abd' })
        .success,
    ).toBe(false);
  });
});

describe('updateUnitBody', () => {
  it.each([{ name: 'Crate' }, { abbreviation: 'cr' }, { name: 'Crate', abbreviation: 'cr' }])(
    'accepts %j',
    (body) => {
      expect(updateUnitBody.parse(body)).toEqual(body);
    },
  );

  it('tidies the name and the abbreviation the same way as create', () => {
    expect(updateUnitBody.parse({ name: ' Glass \n  Bottle ', abbreviation: ' g \t b ' })).toEqual({
      name: 'Glass Bottle',
      abbreviation: 'g b',
    });
  });

  it('rejects an empty body', () => {
    expect(issues(updateUnitBody, {})).toEqual([
      { path: '', message: 'Must include name or abbreviation' },
    ]);
  });

  it.each([
    [{ name: '' }, 'name', 'Must not be blank'],
    [{ name: 'n'.repeat(51) }, 'name', 'Must be at most 50 characters'],
    [{ abbreviation: ' ' }, 'abbreviation', 'Must not be blank'],
    [{ abbreviation: 'a'.repeat(11) }, 'abbreviation', 'Must be at most 10 characters'],
    [{ abbreviation: 'k\u0000g' }, 'abbreviation', 'Must not contain a null character'],
  ])('rejects %j', (body, path, message) => {
    expect(issues(updateUnitBody, body)).toEqual([{ path, message }]);
  });

  it('rejects keys it does not change, such as isActive', () => {
    expect(updateUnitBody.safeParse({ name: 'Crate', isActive: false }).success).toBe(false);
  });
});
