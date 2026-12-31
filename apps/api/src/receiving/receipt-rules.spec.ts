import {
  addDays,
  BATCH_CODE_ALPHABET,
  EXPIRY_MESSAGES,
  expiryFor,
  generateBatchCode,
} from './receipt-rules.js';

const TRACKED = { tracksExpiry: true, shelfLifeDays: 180 };
const TRACKED_NO_SHELF_LIFE = { tracksExpiry: true, shelfLifeDays: 0 };
const UNTRACKED = { tracksExpiry: false, shelfLifeDays: 30 };

describe('generateBatchCode', () => {
  it('builds B-, the received date without dashes, and four Crockford base32 characters', () => {
    expect(generateBatchCode('2026-12-31')).toMatch(/^B-20261231-[0-9A-HJKMNP-TV-Z]{4}$/);
  });

  it('draws from the whole alphabet and never from I, L, O or U', () => {
    const seen = new Set<string>();
    for (let draw = 0; draw < 2000; draw += 1) {
      for (const character of generateBatchCode('2026-01-02').slice(-4)) seen.add(character);
    }

    expect([...seen].sort().join('')).toBe(BATCH_CODE_ALPHABET.split('').sort().join(''));
    expect(BATCH_CODE_ALPHABET).toHaveLength(32);
    expect(BATCH_CODE_ALPHABET).not.toMatch(/[ILOU]/);
  });
});

describe('addDays', () => {
  it.each([
    ['2026-12-31', 0, '2026-12-31'],
    ['2026-12-31', 1, '2027-01-01'],
    ['2026-12-31', 180, '2027-06-29'],
    ['2027-02-28', 1, '2027-03-01'],
    ['2028-02-28', 1, '2028-02-29'],
    ['2028-02-29', 365, '2029-02-28'],
    ['2026-03-28', 2, '2026-03-30'],
    ['2026-10-24', 2, '2026-10-26'],
    ['2026-01-01', 3650, '2035-12-30'],
    ['0001-01-01', 1, '0001-01-02'],
    ['0099-12-31', 1, '0100-01-01'],
  ])('answers %s plus %i days as %s', (date, days, expected) => {
    expect(addDays(date, days)).toBe(expected);
  });
});

describe('expiryFor', () => {
  it('keeps an expiry date sent for a product that tracks expiry, on or after the received date', () => {
    expect(expiryFor(TRACKED, '2027-01-15', '2026-12-31')).toEqual({ expiryDate: '2027-01-15' });
    expect(expiryFor(TRACKED, '2026-12-31', '2026-12-31')).toEqual({ expiryDate: '2026-12-31' });
    expect(expiryFor(TRACKED_NO_SHELF_LIFE, '2027-01-15', '2026-12-31')).toEqual({
      expiryDate: '2027-01-15',
    });
  });

  it.each([undefined, ''])(
    'answers the received date plus the shelf life when %j is sent',
    (sent) => {
      expect(expiryFor(TRACKED, sent, '2026-12-31')).toEqual({ expiryDate: '2027-06-29' });
    },
  );

  it.each([undefined, ''])(
    'needs an expiry date when %j is sent and the product has no shelf life',
    (sent) => {
      expect(expiryFor(TRACKED_NO_SHELF_LIFE, sent, '2026-12-31')).toEqual({
        message: EXPIRY_MESSAGES.required,
      });
    },
  );

  it('refuses an expiry date before the received date', () => {
    expect(expiryFor(TRACKED, '2026-12-30', '2026-12-31')).toEqual({
      message: EXPIRY_MESSAGES.beforeReceived,
    });
    expect(expiryFor(TRACKED, '2025-12-31', '2026-01-01')).toEqual({
      message: EXPIRY_MESSAGES.beforeReceived,
    });
  });

  it.each([undefined, ''])(
    'stores no expiry when %j is sent for a product that does not track expiry',
    (sent) => {
      expect(expiryFor(UNTRACKED, sent, '2026-12-31')).toEqual({ expiryDate: null });
    },
  );

  it('refuses any expiry date for a product that does not track expiry, even a valid one', () => {
    expect(expiryFor(UNTRACKED, '2027-01-15', '2026-12-31')).toEqual({
      message: EXPIRY_MESSAGES.notTracked,
    });
    expect(expiryFor(UNTRACKED, '2026-12-30', '2026-12-31')).toEqual({
      message: EXPIRY_MESSAGES.notTracked,
    });
  });
});
