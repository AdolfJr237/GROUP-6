import { z } from 'zod';
import {
  dateOnly,
  intRange,
  MAX_INT4,
  MAX_PAGE,
  nonNegativeInt,
  optionalText,
  optionalTidyText,
  paginationQuery,
  queryBoolean,
  queryInt,
  requiredText,
  searchText,
  tidyText,
  uniqueName,
  uuid,
} from './schemas.js';

function messages(schema: z.ZodType, value: unknown): string[] {
  const result = schema.safeParse(value);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

describe('uuid', () => {
  it.each([
    '0190f1a2-7b3c-7d4e-8f50-123456789abc',
    '0190F1A2-7B3C-7D4E-BF50-123456789ABC',
    'c9bf9e57-1685-4c89-bafb-ff5af830be8a',
  ])('accepts %s', (value) => {
    expect(uuid().parse(value)).toBe(value.toLowerCase());
  });

  it('turns a mixed case id into lowercase', () => {
    expect(uuid().parse('0190F1a2-7B3c-7D4e-bF50-123456789aBC')).toBe(
      '0190f1a2-7b3c-7d4e-bf50-123456789abc',
    );
  });

  // Swagger documents a parameter from the input form, so both forms must keep the format.
  it.each(['input', 'output'] as const)(
    'keeps the uuid format and the strict pattern in its %s JSON Schema',
    (io) => {
      expect(z.toJSONSchema(uuid(), { io })).toMatchObject({
        type: 'string',
        format: 'uuid',
        pattern:
          '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$',
      });
    },
  );

  it.each([
    ['a version 0 digit', '0190f1a2-7b3c-0d4e-8f50-123456789abc'],
    ['a version 9 digit', '0190f1a2-7b3c-9d4e-8f50-123456789abc'],
    ['a bad variant digit', '0190f1a2-7b3c-7d4e-cf50-123456789abc'],
    ['the nil UUID', '00000000-0000-0000-0000-000000000000'],
    ['the max UUID', 'ffffffff-ffff-ffff-ffff-ffffffffffff'],
    ['no dashes', '0190f1a27b3c7d4e8f50123456789abc'],
    ['a blank value', ''],
    ['a number', 42],
  ])('rejects %s', (_label, value) => {
    expect(messages(uuid(), value)).toEqual(['Must be a UUID']);
  });

  it('reports a missing value as required', () => {
    expect(messages(uuid(), undefined)).toEqual(['Required']);
  });
});

describe('dateOnly', () => {
  it.each(['2026-01-31', '2028-02-29', '2000-02-29', '0001-01-01', '9999-12-31'])(
    'keeps %s as the same string',
    (value) => {
      expect(dateOnly().parse(value)).toBe(value);
    },
  );

  it.each([
    '0000-01-01',
    '0000-02-29',
    '2026-02-30',
    '2026-02-29',
    '1900-02-29',
    '2026-04-31',
    '2026-13-01',
    '0000-13-01',
    '0000-00-00',
    '2026-1-05',
    '2026-01-31T00:00:00Z',
    ' 2026-01-31',
    '',
  ])('rejects %j', (value) => {
    expect(messages(dateOnly(), value)).toEqual(['Must be a real date in YYYY-MM-DD format']);
  });
});

describe('nonNegativeInt', () => {
  it.each([0, 1, 1250, MAX_INT4])('accepts %d', (value) => {
    expect(nonNegativeInt().parse(value)).toBe(value);
  });

  it.each([-1, -2_147_483_649, -1e20, Number.MIN_SAFE_INTEGER - 1])(
    'rejects the negative number %d as below zero, even past the safe range',
    (value) => {
      expect(messages(nonNegativeInt(), value)).toEqual(['Must be zero or more']);
      expect(messages(nonNegativeInt({ max: Number.MAX_SAFE_INTEGER }), value)).toEqual([
        'Must be zero or more',
      ]);
    },
  );

  it.each([1.5, '5', '', null])('rejects %j as not a whole number', (value) => {
    expect(messages(nonNegativeInt(), value)).toEqual(['Must be a whole number']);
  });

  it.each([MAX_INT4 + 1, 3_000_000_000, Number.MAX_SAFE_INTEGER + 2])(
    'keeps an integer column in range by default, rejecting %d',
    (value) => {
      expect(messages(nonNegativeInt(), value)).toEqual(['Must be at most 2147483647']);
    },
  );

  it('takes the safe integer range for bigint money', () => {
    const money = nonNegativeInt({ max: Number.MAX_SAFE_INTEGER });

    expect(money.parse(3_000_000_000)).toBe(3_000_000_000);
    expect(money.parse(Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER);
    expect(messages(money, Number.MAX_SAFE_INTEGER + 2)).toEqual([
      'Must be at most 9007199254740991',
    ]);
  });

  it('reports a missing value as required', () => {
    expect(messages(nonNegativeInt(), undefined)).toEqual(['Required']);
  });
});

describe('intRange', () => {
  const schema = intRange({ min: 0, max: 365 });

  it.each([0, 7, 365])('accepts %d', (value) => {
    expect(schema.parse(value)).toBe(value);
  });

  it.each([-1, -1e20, Number.MIN_SAFE_INTEGER - 1])('rejects %d as below the range', (value) => {
    expect(messages(schema, value)).toEqual(['Must be at least 0']);
  });

  it.each([366, 1e20, Number.MAX_SAFE_INTEGER + 2])('rejects %d as above the range', (value) => {
    expect(messages(schema, value)).toEqual(['Must be at most 365']);
  });

  it('names its own bounds', () => {
    expect(messages(intRange({ min: 1, max: 30 }), 0)).toEqual(['Must be at least 1']);
    expect(messages(intRange({ min: 1, max: 30 }), 31)).toEqual(['Must be at most 30']);
  });

  it.each([1.5, '30', '', null, true, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects %j as not a whole number',
    (value) => {
      expect(messages(schema, value)).toEqual(['Must be a whole number']);
    },
  );

  it('reports a missing value as required', () => {
    expect(messages(schema, undefined)).toEqual(['Required']);
  });

  it.each(['input', 'output'] as const)('documents the range in its %s JSON Schema', (io) => {
    expect(z.toJSONSchema(intRange({ min: 0, max: 365 }), { io })).toEqual({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'integer',
      minimum: 0,
      maximum: 365,
    });
  });
});

describe('optionalText', () => {
  it('trims the value', () => {
    expect(optionalText().parse('  Ada Obi  ')).toBe('Ada Obi');
  });

  it.each(['', '   ', '\t\n', '\u0085', '\u0085 \u0085'])('keeps %j as an empty value', (value) => {
    expect(optionalText().parse(value)).toBe('');
  });

  it('trims the next line character at the ends and keeps it inside', () => {
    expect(optionalText().parse('\u0085Ikeja\u0085')).toBe('Ikeja');
    expect(optionalText().parse('Ikeja\u0085Lagos')).toBe('Ikeja\u0085Lagos');
  });

  it('keeps line breaks and spacing inside the value', () => {
    expect(optionalText().parse(' Gate 2\n\nRing  twice ')).toBe('Gate 2\n\nRing  twice');
  });

  it('counts the length after trimming', () => {
    expect(optionalText(3).parse(' abc ')).toBe('abc');
    expect(messages(optionalText(3), 'abcd')).toEqual(['Must be at most 3 characters']);
  });

  it.each(['a\u0000b', '\u0000', 'Ikeja\u0000'])(
    'rejects %j, which Postgres cannot store',
    (value) => {
      expect(messages(optionalText(), value)).toEqual(['Must not contain a null character']);
    },
  );

  it.each([null, 5, true, ['a']])('rejects %j as not text', (value) => {
    expect(messages(optionalText(), value)).toEqual(['Must be text']);
  });

  it('reports a missing value as required when the caller does not make it optional', () => {
    expect(messages(optionalText(), undefined)).toEqual(['Required']);
  });

  it.each(['input', 'output'] as const)('stays a plain string in its %s JSON Schema', (io) => {
    expect(z.toJSONSchema(optionalText(30), { io })).toEqual({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'string',
      maxLength: 30,
    });
  });
});

describe('requiredText', () => {
  it('trims the value', () => {
    expect(requiredText().parse('  Rice 5kg  ')).toBe('Rice 5kg');
  });

  it.each(['', '   ', '\t\n', '\u0085', '\u0085\u00a0\u0085'])(
    'rejects the blank value %j',
    (value) => {
      expect(messages(requiredText(), value)).toEqual(['Must not be blank']);
    },
  );

  it('trims the next line character at the ends and keeps it inside', () => {
    expect(requiredText().parse('\u0085Rice\u0085')).toBe('Rice');
    expect(requiredText().parse('Rice\u00855kg')).toBe('Rice\u00855kg');
  });

  it('trims a value with a long run of inner spaces without backtracking', () => {
    const value = `a${' '.repeat(200_000)}b`;
    expect(requiredText(value.length).parse(` ${value} `)).toBe(value);
  });

  it('counts the length after trimming', () => {
    expect(requiredText(3).parse(' abc ')).toBe('abc');
    expect(messages(requiredText(3), 'abcd')).toEqual(['Must be at most 3 characters']);
  });

  it.each(['a\u0000b', '\u0000', 'Rice\u0000'])(
    'rejects %j, which Postgres cannot store',
    (value) => {
      expect(messages(requiredText(), value)).toEqual(['Must not contain a null character']);
    },
  );

  it('rejects a value that is not text and reports a missing one as required', () => {
    expect(messages(requiredText(), 5)).toEqual(['Must be text']);
    expect(messages(requiredText(), undefined)).toEqual(['Required']);
  });
});

describe('tidyText', () => {
  it('composes a decomposed accent, so both spellings of Café are stored the same', () => {
    expect(tidyText().parse('Cafe\u0301 Latte')).toBe('Caf\u00e9 Latte');
    expect(tidyText().parse('Caf\u00e9 Latte')).toBe('Caf\u00e9 Latte');
  });

  it.each([
    ' Rice   5kg ',
    'Rice\t5kg',
    'Rice\n\n5kg',
    '\u00a0Rice\u3000\n 5kg\u2028',
    'Rice\u00855kg',
    '\u0085Rice\u0085\u00855kg\u0085',
  ])('turns %j into "Rice 5kg"', (value) => {
    expect(tidyText().parse(value)).toBe('Rice 5kg');
  });

  it.each(['', '   ', '\t\n', '\u00a0\u3000\u2003', '\u0085', '\u0085 \u0085'])(
    'rejects %j, which is blank once tidied',
    (value) => {
      expect(messages(tidyText(), value)).toEqual(['Must not be blank']);
    },
  );

  it('counts the length after tidying', () => {
    expect(tidyText(8).parse('  Rice    5kg ')).toBe('Rice 5kg');
    expect(tidyText(4).parse('Cafe\u0301')).toBe('Caf\u00e9');
    expect(messages(tidyText(7), 'Rice 5kg')).toEqual(['Must be at most 7 characters']);
  });

  it('allows 255 characters by default', () => {
    expect(tidyText().parse('a'.repeat(255))).toBe('a'.repeat(255));
    expect(messages(tidyText(), 'a'.repeat(256))).toEqual(['Must be at most 255 characters']);
  });

  it('tidies a value with a long run of inner spaces', () => {
    expect(tidyText().parse(`a${' '.repeat(200_000)}b`)).toBe('a b');
  });

  it.each(['a\u0000b', '\u0000', 'Rice\u0000'])(
    'rejects %j, which Postgres cannot store',
    (value) => {
      expect(messages(tidyText(), value)).toEqual(['Must not contain a null character']);
    },
  );

  it.each([5, null, true, ['Rice']])('rejects %j as not text', (value) => {
    expect(messages(tidyText(), value)).toEqual(['Must be text']);
  });

  it('reports a missing value as required when the caller does not make it optional', () => {
    expect(messages(tidyText(), undefined)).toEqual(['Required']);
  });

  it('tidies exactly as uniqueName does', () => {
    const value = ' Cafe\u0301\u0085\u00a0 Latte ';
    expect(tidyText().parse(value)).toBe(uniqueName().parse(value));
  });

  it.each(['input', 'output'] as const)('stays a plain string in its %s JSON Schema', (io) => {
    expect(z.toJSONSchema(tidyText(120), { io })).toEqual({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'string',
      minLength: 1,
      maxLength: 120,
    });
  });
});

describe('optionalTidyText', () => {
  it('composes a decomposed accent', () => {
    expect(optionalTidyText().parse('Rene\u0301e Obi')).toBe('Ren\u00e9e Obi');
  });

  it.each([' Ada   Obi ', 'Ada\tObi', 'Ada\n\nObi', '\u00a0Ada\u3000\n Obi\u2028', 'Ada\u0085Obi'])(
    'turns %j into "Ada Obi"',
    (value) => {
      expect(optionalTidyText().parse(value)).toBe('Ada Obi');
    },
  );

  it.each(['', '   ', '\t\n', '\u00a0\u3000\u2003', '\u0085', '\u0085 \u0085'])(
    'keeps %j as an empty value',
    (value) => {
      expect(optionalTidyText().parse(value)).toBe('');
    },
  );

  it('counts the length after tidying', () => {
    expect(optionalTidyText(7).parse('  Ada    Obi ')).toBe('Ada Obi');
    expect(optionalTidyText(4).parse('Rene\u0301')).toBe('Ren\u00e9');
    expect(messages(optionalTidyText(6), 'Ada Obi')).toEqual(['Must be at most 6 characters']);
  });

  it.each(['a\u0000b', '\u0000', 'Ada\u0000'])(
    'rejects %j, which Postgres cannot store',
    (value) => {
      expect(messages(optionalTidyText(), value)).toEqual(['Must not contain a null character']);
    },
  );

  it.each([5, null, true, ['Ada']])('rejects %j as not text', (value) => {
    expect(messages(optionalTidyText(), value)).toEqual(['Must be text']);
  });

  it('reports a missing value as required when the caller does not make it optional', () => {
    expect(messages(optionalTidyText(), undefined)).toEqual(['Required']);
  });

  it.each(['input', 'output'] as const)('stays a plain string in its %s JSON Schema', (io) => {
    expect(z.toJSONSchema(optionalTidyText(120), { io })).toEqual({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'string',
      maxLength: 120,
    });
  });
});

describe('uniqueName', () => {
  it('composes a decomposed accent, so both spellings of Café are one name', () => {
    expect(uniqueName().parse('Cafe\u0301')).toBe('Caf\u00e9');
    expect(uniqueName().parse('Caf\u00e9')).toBe('Caf\u00e9');
  });

  it.each([
    ' Piece   Box ',
    'Piece Box',
    'Piece\tBox',
    '\u00a0Piece\u3000\n Box\u2028',
    'Piece\u0085Box',
  ])('turns %j into "Piece Box"', (value) => {
    expect(uniqueName().parse(value)).toBe('Piece Box');
  });

  it.each(['', '   ', '\t\n', '\u00a0\u3000\u2003', '\u0085'])(
    'rejects %j, which is blank once tidied',
    (value) => {
      expect(messages(uniqueName(), value)).toEqual(['Must not be blank']);
    },
  );

  it('counts the length after tidying', () => {
    expect(uniqueName(9).parse('  Piece    Box ')).toBe('Piece Box');
    expect(uniqueName(4).parse('Cafe\u0301')).toBe('Caf\u00e9');
    expect(messages(uniqueName(9), 'Piece Boxs')).toEqual(['Must be at most 9 characters']);
  });

  it.each(['a\u0000b', '\u0000', 'Piece\u0000'])(
    'rejects %j, which Postgres cannot store',
    (value) => {
      expect(messages(uniqueName(), value)).toEqual(['Must not contain a null character']);
    },
  );

  it('rejects a value that is not text and reports a missing one as required', () => {
    expect(messages(uniqueName(), 5)).toEqual(['Must be text']);
    expect(messages(uniqueName(), undefined)).toEqual(['Required']);
  });

  // Swagger documents a body from its input form, and the tidying must not hide it as a transform.
  it.each(['input', 'output'] as const)('stays a plain string in its %s JSON Schema', (io) => {
    expect(z.toJSONSchema(uniqueName(50), { io })).toEqual({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'string',
      minLength: 1,
      maxLength: 50,
    });
  });
});

describe('searchText', () => {
  it('composes a decomposed accent, so it matches the name as stored', () => {
    expect(searchText().parse('Cafe\u0301')).toBe('Caf\u00e9');
  });

  it.each([' Rice   5kg ', 'Rice\t5kg', '\u00a0Rice\u3000\n 5kg\u2028', 'Rice\u0085\u00855kg'])(
    'turns %j into "Rice 5kg"',
    (value) => {
      expect(searchText().parse(value)).toBe('Rice 5kg');
    },
  );

  it.each(['', '   ', '\t\n', '\u00a0\u3000\u2003', '\u0085'])(
    'rejects %j, which is blank once tidied',
    (value) => {
      expect(messages(searchText(), value)).toEqual(['Must not be blank']);
    },
  );

  it('allows 100 characters by default, counted after tidying', () => {
    expect(searchText().parse(` ${'a'.repeat(100)} `)).toBe('a'.repeat(100));
    expect(messages(searchText(), 'a'.repeat(101))).toEqual(['Must be at most 100 characters']);
  });

  it('takes its own maximum', () => {
    expect(searchText(8).parse('Rice   5kg')).toBe('Rice 5kg');
    expect(messages(searchText(7), 'Rice 5kg')).toEqual(['Must be at most 7 characters']);
  });

  it.each(['a\u0000b', '\u0000'])('rejects %j, which Postgres cannot compare', (value) => {
    expect(messages(searchText(), value)).toEqual(['Must not contain a null character']);
  });

  it.each([5, null, ['rice', 'beans']])('rejects %j as not text', (value) => {
    expect(messages(searchText(), value)).toEqual(['Must be text']);
  });

  it('reports a missing value as required when the caller does not make it optional', () => {
    expect(messages(searchText(), undefined)).toEqual(['Required']);
  });

  it.each(['input', 'output'] as const)('stays a plain string in its %s JSON Schema', (io) => {
    expect(z.toJSONSchema(searchText(), { io })).toEqual({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'string',
      minLength: 1,
      maxLength: 100,
    });
  });
});

describe('queryInt', () => {
  const schema = queryInt({ min: 0, max: 10 });

  it.each([
    ['0', 0],
    ['10', 10],
    ['007', 7],
  ])('turns %j into %d', (value, expected) => {
    expect(schema.parse(value)).toBe(expected);
  });

  it('rejects a blank value instead of turning it into 0', () => {
    expect(messages(schema, '')).toEqual(['Must not be blank']);
  });

  it.each([' 1', '1 ', '1.0', '-1', '+1', '1e2', '0x1', 'abc'])('rejects %j', (value) => {
    expect(messages(schema, value)).toEqual(['Must be a whole number']);
  });

  it('enforces the bounds', () => {
    expect(messages(schema, '11')).toEqual(['Must be at most 10']);
    expect(messages(queryInt({ min: 1 }), '0')).toEqual(['Must be at least 1']);
  });

  it.each(['9'.repeat(400), '9007199254740993'])(
    'answers a number too long for JavaScript with the range message',
    (value) => {
      expect(messages(schema, value)).toEqual(['Must be at most 10']);
    },
  );

  it('defaults to the integer column range', () => {
    expect(queryInt().parse(String(MAX_INT4))).toBe(MAX_INT4);
    expect(messages(queryInt(), String(MAX_INT4 + 1))).toEqual(['Must be at most 2147483647']);
  });

  it('rejects a repeated parameter', () => {
    expect(messages(schema, ['1', '2'])).toEqual(['Must be a single value']);
  });
});

describe('queryBoolean', () => {
  it.each([
    ['true', true],
    ['false', false],
  ])('turns %j into %s', (value, expected) => {
    expect(queryBoolean().parse(value)).toBe(expected);
  });

  it('rejects a blank value instead of turning it into false', () => {
    expect(messages(queryBoolean(), '')).toEqual(['Must not be blank']);
  });

  it.each(['1', '0', 'yes', 'no', 'TRUE', 'False', ' true', 'true ', 'on'])(
    'rejects %j',
    (value) => {
      expect(messages(queryBoolean(), value)).toEqual(['Must be true or false']);
    },
  );

  it('rejects a repeated parameter and reports a missing one as required', () => {
    expect(messages(queryBoolean(), ['true', 'false'])).toEqual(['Must be a single value']);
    expect(messages(queryBoolean(), undefined)).toEqual(['Required']);
  });
});

describe('paginationQuery', () => {
  it('defaults page to 1 and limit to 20 when they are absent', () => {
    expect(paginationQuery.parse({})).toEqual({ page: 1, limit: 20 });
  });

  it('accepts the bounds', () => {
    expect(paginationQuery.parse({ page: String(MAX_PAGE), limit: '100' })).toEqual({
      page: MAX_PAGE,
      limit: 100,
    });
    expect(paginationQuery.parse({ page: '1', limit: '1' })).toEqual({ page: 1, limit: 1 });
  });

  it.each([
    [{ page: '0' }, 'Must be at least 1'],
    [{ page: String(MAX_PAGE + 1) }, `Must be at most ${MAX_PAGE}`],
    [{ limit: '0' }, 'Must be at least 1'],
    [{ limit: '101' }, 'Must be at most 100'],
    [{ page: '' }, 'Must not be blank'],
    [{ limit: '' }, 'Must not be blank'],
  ])('rejects %j', (query, message) => {
    expect(messages(paginationQuery, query)).toEqual([message]);
  });

  it('rejects unknown keys', () => {
    const result = paginationQuery.safeParse({ page: '1', sort: 'name' });
    expect(result.success).toBe(false);
  });
});
