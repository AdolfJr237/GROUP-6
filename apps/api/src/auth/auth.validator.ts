import { z } from 'zod';
import { requiredOr, requiredText } from '../common/validation/index.js';

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;
const MAX_PASSWORD_BYTES = 4096;
export const MAX_EMAIL_LENGTH = 254;
export const MAX_NAME_LENGTH = 120;

// Intl still lists these, but ISO 4217 has withdrawn them, and a business's currency never changes.
const WITHDRAWN_CURRENCIES = ['ANG', 'BGN', 'CUC', 'HRK', 'SLL', 'ZWL'];
// ISO 4217 gives these no minor unit, and money is stored in integer minor units.
const NO_MINOR_UNIT_CURRENCIES = [
  'XAG',
  'XAU',
  'XBA',
  'XBB',
  'XBC',
  'XBD',
  'XDR',
  'XPD',
  'XPT',
  'XSU',
  'XTS',
  'XUA',
  'XXX',
];
const REFUSED_CURRENCIES = new Set([...WITHDRAWN_CURRENCIES, ...NO_MINOR_UNIT_CURRENCIES]);
const CURRENCIES = new Set(
  Intl.supportedValuesOf('currency').filter((code) => !REFUSED_CURRENCIES.has(code)),
);
// Current IANA names that Node lists only under an older one, such as Asia/Calcutta.
export const CURRENT_TIME_ZONE_NAMES = [
  'Africa/Asmara',
  'America/Argentina/Buenos_Aires',
  'America/Argentina/Catamarca',
  'America/Argentina/Cordoba',
  'America/Argentina/Jujuy',
  'America/Argentina/Mendoza',
  'America/Atikokan',
  'America/Indiana/Indianapolis',
  'America/Kentucky/Louisville',
  'America/Nuuk',
  'Asia/Ho_Chi_Minh',
  'Asia/Kathmandu',
  'Asia/Kolkata',
  'Asia/Yangon',
  'Atlantic/Faroe',
  'Europe/Kyiv',
  'Pacific/Chuuk',
  'Pacific/Kanton',
  'Pacific/Pohnpei',
];
// Node leaves UTC out of its list, though every IANA database has it.
const TIME_ZONES = new Set([
  ...Intl.supportedValuesOf('timeZone'),
  'UTC',
  ...CURRENT_TIME_ZONE_NAMES,
]);

const EMAIL_MESSAGE = 'Must be an email address';
const CURRENCY_MESSAGE = 'Must be an ISO 4217 currency code, such as USD';
const TIME_ZONE_MESSAGE = 'Must be a current IANA time zone name, such as Africa/Lagos';
const TOO_LONG_PASSWORD = `Must be at most ${MAX_PASSWORD_LENGTH} characters`;

// Trimmed and lowercased before the format check, so stored and looked up emails always match.
export function accountEmail() {
  return z
    .string({ error: requiredOr(EMAIL_MESSAGE) })
    .trim()
    .toLowerCase()
    .max(MAX_EMAIL_LENGTH, {
      message: `Must be at most ${MAX_EMAIL_LENGTH} characters`,
      abort: true,
    })
    .check(z.email({ error: EMAIL_MESSAGE }))
    .meta({
      description: 'Unique across every business. Case and surrounding spaces are ignored.',
    });
}

// Never trimmed: spaces are part of a passphrase.
export function newPassword() {
  return (
    z
      .string({ error: requiredOr('Must be text') })
      .min(MIN_PASSWORD_LENGTH, `Must be at least ${MIN_PASSWORD_LENGTH} characters`)
      .max(MAX_PASSWORD_LENGTH, { message: TOO_LONG_PASSWORD, abort: true })
      .refine((value) => !value.includes('\u0000'), 'Must not contain a null character')
      // A lone surrogate would hash as U+FFFD, so two different passwords would match.
      .refine(
        (value) => Buffer.from(value, 'utf8').toString('utf8') === value,
        'Must be valid text',
      )
      // The hasher refuses more than 4096 bytes after NFKC, which can make one character 18.
      .refine(
        (value) => Buffer.byteLength(value.normalize('NFKC'), 'utf8') <= MAX_PASSWORD_BYTES,
        TOO_LONG_PASSWORD,
      )
      .meta({
        description: `${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_LENGTH} characters, with no rules about which kinds.`,
      })
  );
}

export function currencyCode() {
  return z
    .string({ error: requiredOr(CURRENCY_MESSAGE) })
    .refine((value) => CURRENCIES.has(value), CURRENCY_MESSAGE)
    .meta({ description: 'ISO 4217 code in capitals. It cannot change after sign up.' });
}

export function timeZone() {
  return (
    z
      .string({ error: requiredOr(TIME_ZONE_MESSAGE) })
      // Exact spelling only, because the Python service's zoneinfo is case sensitive on Linux.
      .refine((value) => TIME_ZONES.has(value), TIME_ZONE_MESSAGE)
      .meta({
        description:
          'IANA time zone name, such as Africa/Lagos or UTC, spelled exactly. Old aliases such as Asia/Tel_Aviv are refused, so send the current name, Asia/Jerusalem.',
      })
  );
}

export const registerBody = z
  .strictObject({
    businessName: requiredText(MAX_NAME_LENGTH),
    currency: currencyCode(),
    timezone: timeZone(),
    fullName: requiredText(MAX_NAME_LENGTH),
    email: accountEmail(),
    password: newPassword(),
  })
  .meta({
    id: 'RegisterBody',
    example: {
      businessName: 'Corner Shop',
      currency: 'NGN',
      timezone: 'Africa/Lagos',
      fullName: 'Ada Obi',
      email: 'ada@example.com',
      password: 'correct horse battery staple',
    },
  });

// Only blank and over long values are refused, so passwords set under older rules still work.
export function currentPassword() {
  return z
    .string({ error: requiredOr('Must be text') })
    .min(1, 'Must not be blank')
    .max(MAX_PASSWORD_LENGTH, TOO_LONG_PASSWORD);
}

export const loginBody = z
  .strictObject({
    email: accountEmail(),
    password: currentPassword(),
  })
  .meta({
    id: 'LoginBody',
    example: { email: 'ada@example.com', password: 'correct horse battery staple' },
  });

export const changePasswordBody = z
  .strictObject({
    currentPassword: currentPassword(),
    newPassword: newPassword(),
  })
  // The hasher applies NFKC first, so two passwords equal after it are the same password.
  .refine((body) => body.newPassword.normalize('NFKC') !== body.currentPassword.normalize('NFKC'), {
    path: ['newPassword'],
    message: 'Must differ from the current password',
    when: (payload) => payload.issues.length === 0,
  })
  .meta({
    id: 'ChangePasswordBody',
    example: {
      currentPassword: 'correct horse battery staple',
      newPassword: 'a whole new passphrase',
    },
  });

export type RegisterBody = z.output<typeof registerBody>;
export type LoginBody = z.output<typeof loginBody>;
export type ChangePasswordBody = z.output<typeof changePasswordBody>;
