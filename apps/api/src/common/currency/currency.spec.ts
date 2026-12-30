import { currencyCode } from '../../auth/auth.validator.js';
import { currencyDigits } from './currency.js';

const accepted = Intl.supportedValuesOf('currency').filter(
  (code) => currencyCode().safeParse(code).success,
);

function intlDigits(currency: string): number | undefined {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
    .maximumFractionDigits;
}

// ISO 4217 is the rule. These are the accepted codes where the runtime's Intl data disagrees.
const DIFFERS_FROM_INTL = [
  ['AFN', 2, 0],
  ['ALL', 2, 0],
  ['COP', 2, 0],
  ['HUF', 2, 0],
  ['IDR', 2, 0],
  ['IQD', 3, 0],
  ['IRR', 2, 0],
  ['KPW', 2, 0],
  ['LAK', 2, 0],
  ['LBP', 2, 0],
  ['MGA', 2, 0],
  ['MMK', 2, 0],
  ['PKR', 2, 0],
  ['SOS', 2, 0],
  ['SYP', 2, 0],
  ['YER', 2, 0],
] as const;

describe('currencyDigits', () => {
  it.each([
    ['USD', 2],
    ['NGN', 2],
    ['EUR', 2],
    ['JPY', 0],
    ['KRW', 0],
    ['XOF', 0],
    ['KWD', 3],
    ['BHD', 3],
    ['TND', 3],
    ['CLF', 4],
  ])('gives %s %d decimal places', (code, digits) => {
    expect(currencyDigits(code)).toBe(digits);
  });

  it('has an entry for every currency that sign up accepts', () => {
    expect(accepted.length).toBeGreaterThan(100);
    for (const code of accepted) {
      expect([0, 2, 3, 4], code).toContain(currencyDigits(code));
    }
  });

  it.each(DIFFERS_FROM_INTL)(
    'follows ISO 4217 for %s: %d, where Intl says %d',
    (code, iso, intl) => {
      expect(currencyDigits(code)).toBe(iso);
      expect(intlDigits(code)).toBe(intl);
    },
  );

  it('differs from Intl on no other accepted currency', () => {
    const differing = accepted.filter((code) => currencyDigits(code) !== intlDigits(code));
    expect(differing).toEqual(DIFFERS_FROM_INTL.map(([code]) => code));
  });

  it.each(['ABC', 'usd', '', 'XAU', 'XXX', 'constructor', 'toString'])(
    'throws for %j, which has no ISO 4217 minor unit',
    (code) => {
      expect(() => currencyDigits(code)).toThrow(
        `ISO 4217 gives no minor unit for the currency ${code}`,
      );
    },
  );
});
