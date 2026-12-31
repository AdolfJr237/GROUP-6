import type { z } from 'zod';
import {
  accountEmail,
  changePasswordBody,
  currencyCode,
  CURRENT_TIME_ZONE_NAMES,
  loginBody,
  newPassword,
  timeZone,
} from './auth.validator.js';

function messages(schema: z.ZodType, value: unknown): string[] {
  const result = schema.safeParse(value);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

describe('accountEmail', () => {
  it('trims and lowercases before checking the format', () => {
    expect(accountEmail().parse('  Ada.Obi@Example.COM\t')).toBe('ada.obi@example.com');
  });

  it.each([
    '',
    'ada',
    'ada@',
    '@example.com',
    'ada@example',
    'ada obi@example.com',
    'a\u0000@b.co',
  ])('rejects %j', (value) => {
    expect(messages(accountEmail(), value)).toEqual(['Must be an email address']);
  });

  it('rejects an address longer than 254 characters with one detail', () => {
    expect(messages(accountEmail(), `${'a'.repeat(250)}@example.com`)).toEqual([
      'Must be at most 254 characters',
    ]);
  });

  it('reports a missing value as required', () => {
    expect(messages(accountEmail(), undefined)).toEqual(['Required']);
  });
});

describe('newPassword', () => {
  it('keeps the password exactly as typed, spaces included', () => {
    expect(newPassword().parse('  twelve chars  ')).toBe('  twelve chars  ');
  });

  it('accepts 12 and 128 characters, with no rules about which kinds', () => {
    expect(newPassword().parse('a'.repeat(12))).toBe('a'.repeat(12));
    expect(newPassword().parse('é'.repeat(128))).toBe('é'.repeat(128));
  });

  it.each([
    ['x'.repeat(11), 'Must be at least 12 characters'],
    ['x'.repeat(129), 'Must be at most 128 characters'],
    [`${'x'.repeat(12)}\u0000`, 'Must not contain a null character'],
    [`${'x'.repeat(12)}\uD800`, 'Must be valid text'],
    [`\uDC00${'x'.repeat(12)}`, 'Must be valid text'],
    [`${'x'.repeat(6)}\uDE00\uD83D${'x'.repeat(6)}`, 'Must be valid text'],
    [12345678901234, 'Must be text'],
    [undefined, 'Required'],
  ])('rejects %j', (value, message) => {
    expect(messages(newPassword(), value)).toEqual([message]);
  });

  it('rejects 128 characters that NFKC makes longer than the 4096 bytes the hasher takes', () => {
    const ligatures = '\uFDFA'.repeat(128);
    expect(Buffer.byteLength(ligatures.normalize('NFKC'), 'utf8')).toBeGreaterThan(4096);
    expect(messages(newPassword(), ligatures)).toEqual(['Must be at most 128 characters']);
  });

  it('accepts exactly 4096 bytes after NFKC', () => {
    const password = '\uFDFA'.repeat(124) + 'x'.repeat(4);
    expect(Buffer.byteLength(password.normalize('NFKC'), 'utf8')).toBe(4096);
    expect(password).toHaveLength(128);
    expect(newPassword().parse(password)).toBe(password);
  });

  it('accepts characters outside the basic plane when their surrogates are paired', () => {
    const password = `${'x'.repeat(11)}\uD83D\uDE00`;
    expect(newPassword().parse(password)).toBe(password);
  });

  it('reports one detail for a password that is far too long', () => {
    expect(messages(newPassword(), '\uFDFA'.repeat(5000))).toEqual([
      'Must be at most 128 characters',
    ]);
  });
});

describe('loginBody', () => {
  it('only needs a password that is not blank, so older passwords still sign in', () => {
    expect(loginBody.parse({ email: 'ADA@example.com', password: 'short' })).toEqual({
      email: 'ada@example.com',
      password: 'short',
    });
    expect(messages(loginBody, { email: 'ada@example.com', password: '' })).toEqual([
      'Must not be blank',
    ]);
  });

  it('refuses a password longer than 128 characters', () => {
    expect(messages(loginBody, { email: 'ada@example.com', password: 'x'.repeat(129) })).toEqual([
      'Must be at most 128 characters',
    ]);
  });
});

describe('changePasswordBody', () => {
  const CURRENT = 'correct horse battery staple';
  const NEW = 'a whole new passphrase';

  function issues(value: unknown): Array<[string, string]> {
    const result = changePasswordBody.safeParse(value);
    return result.success
      ? []
      : result.error.issues.map((issue) => [issue.path.join('.'), issue.message]);
  }

  it('keeps both passwords exactly as typed, and takes a short current one', () => {
    expect(
      changePasswordBody.parse({ currentPassword: ' short ', newPassword: ` ${NEW} ` }),
    ).toEqual({ currentPassword: ' short ', newPassword: ` ${NEW} ` });
  });

  it.each<[string, Record<string, unknown>, Array<[string, string]>]>([
    [
      'missing fields',
      {},
      [
        ['currentPassword', 'Required'],
        ['newPassword', 'Required'],
      ],
    ],
    [
      'a blank current password',
      { currentPassword: '', newPassword: NEW },
      [['currentPassword', 'Must not be blank']],
    ],
    [
      'a current password over the cap',
      { currentPassword: 'x'.repeat(129), newPassword: NEW },
      [['currentPassword', 'Must be at most 128 characters']],
    ],
    [
      'a new password too short',
      { currentPassword: CURRENT, newPassword: 'short' },
      [['newPassword', 'Must be at least 12 characters']],
    ],
    [
      'the same password twice',
      { currentPassword: CURRENT, newPassword: CURRENT },
      [['newPassword', 'Must differ from the current password']],
    ],
    [
      'passwords that NFKC makes the same',
      { currentPassword: CURRENT, newPassword: 'correct horse bａttery staple' },
      [['newPassword', 'Must differ from the current password']],
    ],
  ])('refuses %s', (_case, value, expected) => {
    expect(issues(value)).toEqual(expected);
  });

  it('checks that the passwords differ only once both are otherwise valid', () => {
    expect(issues({ currentPassword: 'x'.repeat(11), newPassword: 'x'.repeat(11) })).toEqual([
      ['newPassword', 'Must be at least 12 characters'],
    ]);
  });

  it('refuses an unknown field', () => {
    expect(
      changePasswordBody.safeParse({ currentPassword: CURRENT, newPassword: NEW, userId: 'x' })
        .success,
    ).toBe(false);
  });
});

describe('currencyCode and timeZone', () => {
  it.each(['USD', 'NGN', 'EUR', 'XCG', 'SLE', 'ZWG'])('accepts the currency %s', (value) => {
    expect(currencyCode().parse(value)).toBe(value);
  });

  it.each(['usd', 'ABC', 'US', '', ' USD'])('rejects the currency %j', (value) => {
    expect(messages(currencyCode(), value)).toEqual([
      'Must be an ISO 4217 currency code, such as USD',
    ]);
  });

  it.each(['ANG', 'BGN', 'CUC', 'HRK', 'SLL', 'ZWL'])(
    'rejects %s, which Intl lists but ISO 4217 has withdrawn',
    (value) => {
      expect(Intl.supportedValuesOf('currency')).toContain(value);
      expect(messages(currencyCode(), value)).toEqual([
        'Must be an ISO 4217 currency code, such as USD',
      ]);
    },
  );

  it.each(['XDR', 'XSU'])(
    'rejects %s, which Intl lists but ISO 4217 gives no minor unit',
    (value) => {
      expect(Intl.supportedValuesOf('currency')).toContain(value);
      expect(messages(currencyCode(), value)).toEqual([
        'Must be an ISO 4217 currency code, such as USD',
      ]);
    },
  );

  it.each(['XAU', 'XAG', 'XPT', 'XPD', 'XTS', 'XXX'])(
    'rejects %s, which has no minor unit either',
    (value) => {
      expect(messages(currencyCode(), value)).toEqual([
        'Must be an ISO 4217 currency code, such as USD',
      ]);
    },
  );

  it.each(['UTC', 'Africa/Lagos', 'Europe/Berlin', 'America/New_York', 'Arctic/Longyearbyen'])(
    'accepts the time zone %s',
    (value) => {
      expect(timeZone().parse(value)).toBe(value);
    },
  );

  it.each([
    'Asia/Kolkata',
    'Europe/Kyiv',
    'America/Argentina/Buenos_Aires',
    'Antarctica/DumontDUrville',
    'America/Port-au-Prince',
    'America/North_Dakota/New_Salem',
    'America/Port_of_Spain',
  ])('accepts %s as sent, though Node may list it under an older name', (value) => {
    expect(timeZone().parse(value)).toBe(value);
  });

  it.each(CURRENT_TIME_ZONE_NAMES)('accepts %s, a zone Intl can format', (value) => {
    expect(() => new Intl.DateTimeFormat('en', { timeZone: value })).not.toThrow();
    expect(timeZone().parse(value)).toBe(value);
  });

  it('lists only current names that Node does not list, so an ICU upgrade that adds one fails here', () => {
    const nodeZones = new Set(Intl.supportedValuesOf('timeZone'));
    expect(CURRENT_TIME_ZONE_NAMES.filter((zone) => nodeZones.has(zone))).toEqual([]);
  });

  it.each([
    'America/Argentina/Buenos_aires',
    'America/Argentina/Comodrivadavia',
    'America/Fort_wayne',
    'America/Knox_In',
    'America/Knox_in',
    'America/Porto_acre',
    'America/Rainy_river',
    'America/Santa_isabel',
    'America/Thunder_bay',
    'Antarctica/South_pole',
    'Asia/Ho_Chi_minh',
    'Asia/Ho_chi_Minh',
    'Asia/Ho_chi_minh',
    'Asia/Tel_aviv',
    'Asia/Ujung_pandang',
    'Asia/Ulan_bator',
    'Atlantic/Jan_mayen',
    'Australia/Act',
    'Australia/Lhi',
    'Australia/Nsw',
  ])('rejects %s, a wrong spelling that Intl would still match', (value) => {
    expect(() => new Intl.DateTimeFormat('en', { timeZone: value })).not.toThrow();
    expect(messages(timeZone(), value)).toEqual([
      'Must be a current IANA time zone name, such as Africa/Lagos',
    ]);
  });

  it.each([
    'utc',
    'Mars/Olympus',
    'Asia/Atlantis',
    '+01:00',
    'EST',
    'US/Eastern',
    'Etc/GMT+5',
    'asia/kolkata',
    'africa/lagos',
    'Asia/Kolkata/',
    ' Asia/Kolkata',
    '',
    'Asia/KOLKATA',
    'America/NEW_YORK',
    'America/New_york',
    'AMERICA/New_York',
    'Europe/kyiv',
    'America/Argentina/ComodRivadavia',
    'America/Knox_IN',
    'Australia/ACT',
    'Australia/LHI',
    'Australia/NSW',
    'Asia/Tel_Aviv',
    'Europe/Belfast',
  ])('rejects the time zone %j', (value) => {
    expect(messages(timeZone(), value)).toEqual([
      'Must be a current IANA time zone name, such as Africa/Lagos',
    ]);
  });
});

describe('currencyCode when the runtime lists other currencies', () => {
  const supportedValuesOf = Intl.supportedValuesOf.bind(Intl);

  // The list is read once when the module loads, so each case loads it again over a changed Intl.
  async function currencyCodeOver(currencies: (listed: string[]) => string[]) {
    vi.spyOn(Intl, 'supportedValuesOf').mockImplementation((key) =>
      key === 'currency' ? currencies(supportedValuesOf('currency')) : supportedValuesOf(key),
    );
    vi.resetModules();
    const validator = await import('./auth.validator.js');
    return validator.currencyCode();
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects a code that a newer Intl lists before the ISO 4217 digits table has it', async () => {
    const schema = await currencyCodeOver((listed) => [...listed, 'XYZ']);

    expect(messages(schema, 'XYZ')).toEqual(['Must be an ISO 4217 currency code, such as USD']);
    expect(schema.parse('NGN')).toBe('NGN');
  });

  it('rejects a code in the digits table that Intl does not list', async () => {
    const schema = await currencyCodeOver((listed) => listed.filter((code) => code !== 'EUR'));

    expect(messages(schema, 'EUR')).toEqual(['Must be an ISO 4217 currency code, such as USD']);
    expect(schema.parse('USD')).toBe('USD');
  });
});
