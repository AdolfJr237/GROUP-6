import { sql } from 'drizzle-orm';
import { char, check, integer, pgTable, text } from 'drizzle-orm/pg-core';
import { primaryId, timestamps } from './columns.js';

export const MIN_EXPIRY_WARNING_DAYS = 1;
export const MAX_EXPIRY_WARNING_DAYS = 365;
export const DEFAULT_EXPIRY_WARNING_DAYS = 30;

export const businesses = pgTable(
  'businesses',
  {
    id: primaryId(),
    name: text().notNull(),
    currency: char({ length: 3 }).notNull(),
    timezone: text().notNull(),
    expiryWarningDays: integer().notNull().default(DEFAULT_EXPIRY_WARNING_DAYS),
    ...timestamps,
  },
  () => [
    // Inlined, because drizzle-kit would write a bound value in a check as $1.
    check(
      'businesses_expiry_warning_days_range',
      sql`expiry_warning_days between ${MIN_EXPIRY_WARNING_DAYS} and ${MAX_EXPIRY_WARNING_DAYS}`.inlineParams(),
    ),
  ],
);
