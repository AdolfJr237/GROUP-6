import { randomInt } from 'node:crypto';

// Crockford base32: no I, L, O or U, so a code read aloud or handwritten is not misread.
export const BATCH_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const BATCH_CODE_SUFFIX_LENGTH = 4;

export const EXPIRY_MESSAGES = {
  required: 'Required because the product tracks expiry',
  beforeReceived: 'Must be on or after receivedDate',
  notTracked: 'Must be empty because the product does not track expiry',
} as const;

export interface ExpiryRules {
  tracksExpiry: boolean;
  shelfLifeDays: number;
}

export type Expiry = { expiryDate: string | null } | { message: string };

export function generateBatchCode(receivedDate: string): string {
  let suffix = '';
  for (let index = 0; index < BATCH_CODE_SUFFIX_LENGTH; index += 1) {
    suffix += BATCH_CODE_ALPHABET.charAt(randomInt(BATCH_CODE_ALPHABET.length));
  }
  return `B-${receivedDate.replaceAll('-', '')}-${suffix}`;
}

// Counted in UTC, where every day is 24 hours. setUTCFullYear, unlike Date.UTC, keeps years below 100.
export function addDays(date: string, days: number): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  const result = new Date(0);
  result.setUTCFullYear(year, month - 1, day + days);
  return result.toISOString().slice(0, 10);
}

// The expiry date to store, null for none, or why the one sent is refused. "" counts as none sent.
export function expiryFor(
  product: ExpiryRules,
  sent: string | undefined,
  receivedDate: string,
): Expiry {
  const given = sent === '' ? undefined : sent;
  if (!product.tracksExpiry) {
    return given === undefined ? { expiryDate: null } : { message: EXPIRY_MESSAGES.notTracked };
  }
  if (given === undefined) {
    return product.shelfLifeDays > 0
      ? { expiryDate: addDays(receivedDate, product.shelfLifeDays) }
      : { message: EXPIRY_MESSAGES.required };
  }
  // YYYY-MM-DD strings with four digit years sort in date order.
  return given < receivedDate ? { message: EXPIRY_MESSAGES.beforeReceived } : { expiryDate: given };
}
