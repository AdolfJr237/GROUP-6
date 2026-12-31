import { z } from 'zod';

// (MAX_PAGE - 1) * MAX_LIMIT = 99,999,900: an exact integer that also fits a 32 bit offset.
export const MAX_PAGE = 1_000_000;
export const MAX_LIMIT = 100;
export const DEFAULT_LIMIT = 20;
export const MAX_INT4 = 2_147_483_647;

// Spelled without the i flag because JSON Schema patterns, and so Swagger, have no flags.
const STRICT_UUID =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/;
const WHOLE_NUMBER = /^\d+$/;

export const requiredOr =
  (message: string) =>
  (issue: { input?: unknown }): string =>
    issue.input === undefined ? 'Required' : message;

// Lowercased because Postgres matches a uuid in any case but JavaScript compares the strings.
export function uuid() {
  return z
    .string({ error: requiredOr('Must be a UUID') })
    .regex(STRICT_UUID, 'Must be a UUID')
    .toLowerCase()
    .meta({ format: 'uuid' });
}

export function dateOnly() {
  const message = 'Must be a real date in YYYY-MM-DD format';
  // Postgres has no year 0000.
  return z.iso
    .date({ error: requiredOr(message), abort: true })
    .refine((value) => !value.startsWith('0000'), message);
}

// The default fits an integer column. Bigint money passes { max: Number.MAX_SAFE_INTEGER }.
export function nonNegativeInt({ max = MAX_INT4 } = {}) {
  const tooBig = `Must be at most ${max}`;
  return z
    .int({
      abort: true,
      error: (issue) => {
        if (issue.input === undefined) return 'Required';
        if (issue.code === 'too_big') return tooBig;
        return issue.code === 'too_small' ? 'Must be zero or more' : 'Must be a whole number';
      },
    })
    .min(0, 'Must be zero or more')
    .max(max, tooBig);
}

export function intRange({ min, max }: { min: number; max: number }) {
  const tooSmall = `Must be at least ${min}`;
  const tooBig = `Must be at most ${max}`;
  return z
    .int({
      abort: true,
      // z.int() refuses numbers past the safe range itself, so its own bounds get our words too.
      error: (issue) => {
        if (issue.input === undefined) return 'Required';
        if (issue.code === 'too_big') return tooBig;
        return issue.code === 'too_small' ? tooSmall : 'Must be a whole number';
      },
    })
    .min(min, tooSmall)
    .max(max, tooBig);
}

// \s and String.prototype.trim() both miss U+0085, the next line character.
const SPACE = /[\s\u0085]/;

// A loop rather than a regex anchored at the end, which backtracks on long runs of inner spaces.
function trimSpace(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && SPACE.test(value.charAt(start))) start += 1;
  while (end > start && SPACE.test(value.charAt(end - 1))) end -= 1;
  return value.slice(start, end);
}

export function requiredText(maxLength = 255) {
  return z
    .string({ error: requiredOr('Must be text') })
    .overwrite(trimSpace)
    .min(1, 'Must not be blank')
    .max(maxLength, `Must be at most ${maxLength} characters`)
    .refine((value) => !value.includes('\u0000'), 'Must not contain a null character');
}

// "" means no value, so the column stays not null.
export function optionalText(maxLength = 255) {
  return z
    .string({ error: requiredOr('Must be text') })
    .overwrite(trimSpace)
    .max(maxLength, `Must be at most ${maxLength} characters`)
    .refine((value) => !value.includes('\u0000'), 'Must not contain a null character');
}

function tidy(value: string): string {
  return value.replace(/[\s\u0085]+/g, ' ').trim();
}

// For text that is not unique but must still compare the same as it looks, such as a product name.
export function tidyText(maxLength = 255) {
  return z
    .string({ error: requiredOr('Must be text') })
    .normalize('NFC')
    .overwrite(tidy)
    .min(1, 'Must not be blank')
    .max(maxLength, `Must be at most ${maxLength} characters`)
    .refine((value) => !value.includes('\u0000'), 'Must not contain a null character');
}

// Tidied like tidyText, but "" means no value, so the column stays not null.
export function optionalTidyText(maxLength = 255) {
  return z
    .string({ error: requiredOr('Must be text') })
    .normalize('NFC')
    .overwrite(tidy)
    .max(maxLength, `Must be at most ${maxLength} characters`)
    .refine((value) => !value.includes('\u0000'), 'Must not contain a null character');
}

// Two names that look the same must compare the same, so composed characters and spacing are tidied first.
export function uniqueName(maxLength = 255) {
  return tidyText(maxLength);
}

// Tidied like a stored name, so a search typed with a double space or a decomposed accent still matches.
export function searchText(maxLength = 100) {
  return tidyText(maxLength);
}

// Query values are strings and z.coerce.number() turns "" into 0, so blanks fail first.
export function queryInt({ min = 0, max = MAX_INT4 } = {}) {
  const tooBig = `Must be at most ${max}`;
  return z
    .string({ error: requiredOr('Must be a single value') })
    .refine((value) => value !== '', { message: 'Must not be blank', abort: true })
    .refine((value) => WHOLE_NUMBER.test(value), { message: 'Must be a whole number', abort: true })
    .refine((value) => Number.isSafeInteger(Number(value)), { message: tooBig, abort: true })
    .transform(Number)
    .pipe(z.number().min(min, `Must be at least ${min}`).max(max, tooBig))
    .meta({ type: 'integer', minimum: min, maximum: max });
}

// Only the exact words, because z.coerce.boolean() turns "false" into true.
export function queryBoolean() {
  return z
    .string({ error: requiredOr('Must be a single value') })
    .refine((value) => value !== '', { message: 'Must not be blank', abort: true })
    .refine((value) => value === 'true' || value === 'false', {
      message: 'Must be true or false',
      abort: true,
    })
    .transform((value) => value === 'true')
    .meta({ type: 'boolean' });
}

export const paginationQuery = z.strictObject({
  page: queryInt({ min: 1, max: MAX_PAGE })
    .default(1)
    .meta({ description: `Page number, from 1 to ${MAX_PAGE}. Defaults to 1.` }),
  limit: queryInt({ min: 1, max: MAX_LIMIT })
    .default(DEFAULT_LIMIT)
    .meta({ description: `Items per page, from 1 to ${MAX_LIMIT}. Defaults to ${DEFAULT_LIMIT}.` }),
});

export type PaginationQuery = z.output<typeof paginationQuery>;
