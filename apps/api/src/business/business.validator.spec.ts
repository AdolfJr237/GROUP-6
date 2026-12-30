import { toFieldErrors } from '../common/validation/index.js';
import { updateBusinessBody } from './index.js';

const TIME_ZONE_MESSAGE = 'Must be a current IANA time zone name, such as Africa/Lagos';

function details(value: unknown) {
  const result = updateBusinessBody.safeParse(value);
  return result.success ? [] : toFieldErrors(result.error.issues);
}

describe('updateBusinessBody', () => {
  it.each([
    { name: 'Corner Shop Ikeja' },
    { timezone: 'Europe/Berlin' },
    { expiryWarningDays: 45 },
    { name: 'Corner Shop Ikeja', timezone: 'UTC', expiryWarningDays: 7 },
  ])('accepts %j', (body) => {
    expect(updateBusinessBody.parse(body)).toEqual(body);
  });

  it('trims the name', () => {
    expect(updateBusinessBody.parse({ name: '  Corner Shop  ' })).toEqual({ name: 'Corner Shop' });
  });

  it.each([1, 365])('accepts %i expiry warning days, a bound of the range', (expiryWarningDays) => {
    expect(updateBusinessBody.parse({ expiryWarningDays })).toEqual({ expiryWarningDays });
  });

  it('rejects an empty body', () => {
    expect(details({})).toEqual([
      { field: '', message: 'Must include name, timezone or expiryWarningDays' },
    ]);
  });

  it.each([
    [{ name: '   ' }, 'name', 'Must not be blank'],
    [{ name: 'a'.repeat(121) }, 'name', 'Must be at most 120 characters'],
    [{ name: null }, 'name', 'Must be text'],
    [{ timezone: 'Mars/Olympus' }, 'timezone', TIME_ZONE_MESSAGE],
    [{ timezone: 'Asia/Tel_Aviv' }, 'timezone', TIME_ZONE_MESSAGE],
    [{ timezone: '' }, 'timezone', TIME_ZONE_MESSAGE],
    [{ expiryWarningDays: 0 }, 'expiryWarningDays', 'Must be at least 1'],
    [{ expiryWarningDays: -5 }, 'expiryWarningDays', 'Must be at least 1'],
    [{ expiryWarningDays: 366 }, 'expiryWarningDays', 'Must be at most 365'],
    [{ expiryWarningDays: 1e20 }, 'expiryWarningDays', 'Must be at most 365'],
    [{ expiryWarningDays: 1.5 }, 'expiryWarningDays', 'Must be a whole number'],
    [{ expiryWarningDays: '30' }, 'expiryWarningDays', 'Must be a whole number'],
    [{ expiryWarningDays: null }, 'expiryWarningDays', 'Must be a whole number'],
    [{ expiryWarningDays: true }, 'expiryWarningDays', 'Must be a whole number'],
  ])('rejects %j with one detail', (body, field, message) => {
    expect(details(body)).toEqual([{ field, message }]);
  });

  it('refuses the currency, which is fixed at sign up, as an unknown field', () => {
    expect(details({ name: 'Corner Shop', currency: 'USD' })).toEqual([
      { field: 'currency', message: 'Unknown field' },
    ]);
  });

  it('also reports a body that sends only the currency as changing nothing', () => {
    expect(details({ currency: 'USD' })).toEqual([
      { field: 'currency', message: 'Unknown field' },
      { field: '', message: 'Must include name, timezone or expiryWarningDays' },
    ]);
  });

  it('rejects other keys it does not change, such as id', () => {
    expect(details({ name: 'Corner Shop', id: '0190f1a2-7b3c-7d4e-8f50-123456789abd' })).toEqual([
      { field: 'id', message: 'Unknown field' },
    ]);
  });

  it('documents the body without a currency property and with no extra properties', () => {
    const document = updateBusinessBody['~standard'].jsonSchema.input({ target: 'openapi-3.0' });
    const schema = (document.definitions as Record<string, { properties: object }>)
      .UpdateBusinessBody;
    expect(Object.keys(schema?.properties ?? {})).toEqual([
      'name',
      'timezone',
      'expiryWarningDays',
    ]);
    expect(schema).toMatchObject({
      additionalProperties: false,
      properties: { expiryWarningDays: { type: 'integer', minimum: 1, maximum: 365 } },
    });
  });
});
