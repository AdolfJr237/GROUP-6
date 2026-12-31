import type { z } from 'zod';
import { createSupplierBody, listSuppliersQuery, updateSupplierBody } from './index.js';

const PHONE_MESSAGE = 'Must contain only digits, spaces and + ( ) -';
const PHONE_DIGIT_MESSAGE = 'Must contain at least one digit';
const EMAIL_MESSAGE = 'Must be an email address';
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

// Every rule of a field, the same on create and on update.
const REJECTED: [Record<string, unknown>, string, string][] = [
  [{ name: '' }, 'name', 'Must not be blank'],
  [{ name: '   ' }, 'name', 'Must not be blank'],
  [{ name: '\u0085' }, 'name', 'Must not be blank'],
  [{ name: 'n'.repeat(121) }, 'name', 'Must be at most 120 characters'],
  [{ name: 'Acme\u0000' }, 'name', 'Must not contain a null character'],
  [{ name: 7 }, 'name', 'Must be text'],
  [{ name: null }, 'name', 'Must be text'],
  [{ contactName: 'c'.repeat(121) }, 'contactName', 'Must be at most 120 characters'],
  [{ contactName: 'Ada\u0000' }, 'contactName', 'Must not contain a null character'],
  [{ contactName: 42 }, 'contactName', 'Must be text'],
  [{ contactName: null }, 'contactName', 'Must be text'],
  [{ phone: '1'.repeat(31) }, 'phone', 'Must be at most 30 characters'],
  [{ phone: 'call me' }, 'phone', PHONE_MESSAGE],
  [{ phone: '0801.555.0100' }, 'phone', PHONE_MESSAGE],
  [{ phone: '0801\t555' }, 'phone', PHONE_MESSAGE],
  [{ phone: '١٢' }, 'phone', PHONE_MESSAGE],
  [{ phone: '()' }, 'phone', PHONE_DIGIT_MESSAGE],
  [{ phone: ' + ( ) - ' }, 'phone', PHONE_DIGIT_MESSAGE],
  [{ phone: '+' }, 'phone', PHONE_DIGIT_MESSAGE],
  [{ phone: 801 }, 'phone', 'Must be text'],
  [{ phone: null }, 'phone', 'Must be text'],
  [{ email: 'not-an-email' }, 'email', EMAIL_MESSAGE],
  [{ email: 'ada@' }, 'email', EMAIL_MESSAGE],
  [{ email: 'ada obi@example.com' }, 'email', EMAIL_MESSAGE],
  [{ email: 'ada@example.com\u0000' }, 'email', EMAIL_MESSAGE],
  [{ email: 7 }, 'email', EMAIL_MESSAGE],
  [{ email: null }, 'email', EMAIL_MESSAGE],
  [{ email: `${'a'.repeat(243)}@example.com` }, 'email', 'Must be at most 254 characters'],
  [{ address: 'a'.repeat(501) }, 'address', 'Must be at most 500 characters'],
  [{ address: 'Marina\u0000' }, 'address', 'Must not contain a null character'],
  [{ address: null }, 'address', 'Must be text'],
  [{ notes: 'n'.repeat(1001) }, 'notes', 'Must be at most 1000 characters'],
  [{ notes: 'Call\u0000' }, 'notes', 'Must not contain a null character'],
  [{ notes: null }, 'notes', 'Must be text'],
  [{ leadTimeDays: -1 }, 'leadTimeDays', 'Must be at least 0'],
  [{ leadTimeDays: 366 }, 'leadTimeDays', 'Must be at most 365'],
  [{ leadTimeDays: 1.5 }, 'leadTimeDays', 'Must be a whole number'],
  [{ leadTimeDays: '7' }, 'leadTimeDays', 'Must be a whole number'],
  [{ leadTimeDays: Number.MAX_SAFE_INTEGER + 2 }, 'leadTimeDays', 'Must be at most 365'],
  [{ leadTimeDays: null }, 'leadTimeDays', 'Must be a whole number'],
];

const LONGEST = {
  name: 'n'.repeat(120),
  contactName: 'c'.repeat(120),
  phone: '1'.repeat(30),
  email: `${'a'.repeat(242)}@example.com`,
  address: 'a'.repeat(500),
  leadTimeDays: 365,
  notes: 'n'.repeat(1000),
};

describe('listSuppliersQuery', () => {
  it('parses every filter with the paging defaults', () => {
    expect(listSuppliersQuery.parse({ isActive: 'false', search: '  ACME  ' })).toEqual({
      page: 1,
      limit: 20,
      isActive: false,
      search: 'ACME',
    });
    expect(listSuppliersQuery.parse({ isActive: 'true' }).isActive).toBe(true);
  });

  it('tidies the search like a name, so a double space or a decomposed accent still matches', () => {
    expect(listSuppliersQuery.parse({ search: ' cafe\u0301 \t  foods\u0085' }).search).toBe(
      'caf\u00e9 foods',
    );
  });

  it('leaves out filters that were not sent', () => {
    expect(listSuppliersQuery.parse({})).toEqual({ page: 1, limit: 20 });
  });

  it.each([
    [{ isActive: 'yes' }, 'isActive', 'Must be true or false'],
    [{ isActive: '' }, 'isActive', 'Must not be blank'],
    [{ isActive: ['true', 'false'] }, 'isActive', 'Must be a single value'],
    [{ search: '   ' }, 'search', 'Must not be blank'],
    [{ search: '\u0085' }, 'search', 'Must not be blank'],
    [{ search: 'a'.repeat(101) }, 'search', 'Must be at most 100 characters'],
    [{ search: ['acme', 'bolu'] }, 'search', 'Must be text'],
    [{ page: '0' }, 'page', 'Must be at least 1'],
    [{ limit: '101' }, 'limit', 'Must be at most 100'],
    [{ limit: '' }, 'limit', 'Must not be blank'],
  ])('rejects %j', (query, path, message) => {
    expect(issues(listSuppliersQuery, query)).toEqual([{ path, message }]);
  });

  it('stays strict after extending the pagination query', () => {
    expect(unknownKeys(listSuppliersQuery, { sort: 'name' })).toEqual([
      { code: 'unrecognized_keys', path: '', keys: ['sort'] },
    ]);
  });
});

describe('createSupplierBody', () => {
  it('needs only a name, storing "" for the text fields and 7 lead time days', () => {
    expect(createSupplierBody.parse({ name: 'Acme Foods' })).toEqual({
      name: 'Acme Foods',
      contactName: '',
      phone: '',
      email: '',
      address: '',
      leadTimeDays: 7,
      notes: '',
    });
  });

  it('trims every text field, tidies the contact name and lowercases the email', () => {
    expect(
      createSupplierBody.parse({
        name: ' Acme   Foods ',
        contactName: ' Ada  Obi ',
        phone: ' +234 (801) 555-0100 ',
        email: ' Orders@ACME.Example ',
        address: '\n12 Marina Road, Lagos\t',
        leadTimeDays: 0,
        notes: ' Delivers on Mondays. ',
      }),
    ).toEqual({
      name: 'Acme Foods',
      contactName: 'Ada Obi',
      phone: '+234 (801) 555-0100',
      email: 'orders@acme.example',
      address: '12 Marina Road, Lagos',
      leadTimeDays: 0,
      notes: 'Delivers on Mondays.',
    });
  });

  it('tidies the name, composing accents and making each run of spaces one', () => {
    expect(createSupplierBody.parse({ name: 'Café \t Supplies' }).name).toBe('Café Supplies');
    expect(createSupplierBody.parse({ name: 'Acme\u0085Foods' }).name).toBe('Acme Foods');
  });

  it.each([
    [' Ada \t\n Obi ', 'Ada Obi'],
    ['Ada\u0085Obi', 'Ada Obi'],
    ['Adé Obi', 'Adé Obi'],
    ['\u0085 \t', ''],
  ])('tidies the contact name %j to %j', (contactName, tidied) => {
    expect(createSupplierBody.parse({ name: 'Acme Foods', contactName }).contactName).toBe(tidied);
    expect(updateSupplierBody.parse({ contactName }).contactName).toBe(tidied);
  });

  it('counts the contact name after tidying', () => {
    const contactName = `${'c'.repeat(60)}     ${'c'.repeat(59)}`;
    expect(createSupplierBody.parse({ name: 'Acme Foods', contactName }).contactName).toHaveLength(
      120,
    );
  });

  it('accepts every field at its longest, and counts the name after tidying', () => {
    expect(createSupplierBody.parse(LONGEST)).toEqual(LONGEST);
    const name = `${'n'.repeat(60)}     ${'n'.repeat(59)}`;
    expect(createSupplierBody.parse({ name }).name).toHaveLength(120);
  });

  it('accepts a phone with a single digit among the other characters', () => {
    expect(createSupplierBody.parse({ name: 'Acme Foods', phone: ' (0) ' }).phone).toBe('(0)');
    expect(createSupplierBody.parse({ name: 'Acme Foods', phone: '+1' }).phone).toBe('+1');
  });

  it('takes "" or spaces as no value for every optional text field', () => {
    const blank = { contactName: ' ', phone: '  ', email: ' ', address: '', notes: '\t' };
    expect(createSupplierBody.parse({ name: 'Acme Foods', ...blank })).toMatchObject({
      contactName: '',
      phone: '',
      email: '',
      address: '',
      notes: '',
    });
  });

  it.each(REJECTED)('rejects %j', (change, path, message) => {
    expect(issues(createSupplierBody, { name: 'Acme Foods', ...change })).toEqual([
      { path, message },
    ]);
  });

  it('reports only the name as required on an empty body', () => {
    expect(issues(createSupplierBody, {})).toEqual([{ path: 'name', message: 'Required' }]);
  });

  it('rejects keys it does not set, such as isActive, businessId or id', () => {
    expect(
      unknownKeys(createSupplierBody, {
        name: 'Acme Foods',
        isActive: false,
        businessId: BUSINESS,
        id: BUSINESS,
      }),
    ).toEqual([{ code: 'unrecognized_keys', path: '', keys: ['isActive', 'businessId', 'id'] }]);
  });
});

describe('updateSupplierBody', () => {
  it.each([
    { name: 'Acme Foods' },
    { contactName: 'Bola Ade' },
    { phone: '0801 555 0100' },
    { email: 'buyer@acme.example' },
    { address: '3 Broad Street' },
    { leadTimeDays: 0 },
    { notes: 'Closed on Sundays.' },
    LONGEST,
  ])('accepts %j and sets no defaults', (body) => {
    expect(updateSupplierBody.parse(body)).toEqual(body);
  });

  it('tidies the name and email the same way as create', () => {
    expect(
      updateSupplierBody.parse({ name: ' Acme \n  Foods ', email: ' Buyer@Acme.Example ' }),
    ).toEqual({ name: 'Acme Foods', email: 'buyer@acme.example' });
  });

  it('takes "" as clearing an optional text field', () => {
    const cleared = { contactName: '', phone: ' ', email: '', address: '  ', notes: '' };
    expect(updateSupplierBody.parse(cleared)).toEqual({
      contactName: '',
      phone: '',
      email: '',
      address: '',
      notes: '',
    });
  });

  it('rejects an empty body', () => {
    expect(issues(updateSupplierBody, {})).toEqual([
      { path: '', message: 'Must include at least one field' },
    ]);
  });

  it.each(REJECTED)('rejects %j', (body, path, message) => {
    expect(issues(updateSupplierBody, body)).toEqual([{ path, message }]);
  });

  it('rejects keys it does not change, such as isActive or businessId', () => {
    expect(
      unknownKeys(updateSupplierBody, {
        name: 'Acme Foods',
        isActive: false,
        businessId: BUSINESS,
      }),
    ).toEqual([{ code: 'unrecognized_keys', path: '', keys: ['isActive', 'businessId'] }]);
  });
});
