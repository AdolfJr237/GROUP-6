import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  integer,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { businesses } from './businesses.js';
import { primaryId, timestamps } from './columns.js';

export const MIN_LEAD_TIME_DAYS = 0;
export const MAX_LEAD_TIME_DAYS = 365;
export const DEFAULT_LEAD_TIME_DAYS = 7;

export const suppliers = pgTable(
  'suppliers',
  {
    id: primaryId(),
    businessId: uuid()
      .notNull()
      .references(() => businesses.id),
    name: text().notNull(),
    contactName: text().notNull().default(''),
    phone: text().notNull().default(''),
    email: text().notNull().default(''),
    address: text().notNull().default(''),
    leadTimeDays: integer().notNull().default(DEFAULT_LEAD_TIME_DAYS),
    notes: text().notNull().default(''),
    isActive: boolean().notNull().default(true),
    ...timestamps,
  },
  (table) => [
    uniqueIndex('suppliers_business_id_name_unique').on(
      table.businessId,
      sql`lower(${table.name})`,
    ),
    // Lets products reference a supplier together with its business.
    unique('suppliers_business_id_id_unique').on(table.businessId, table.id),
    check(
      'suppliers_lead_time_days_range',
      sql`lead_time_days between ${MIN_LEAD_TIME_DAYS} and ${MAX_LEAD_TIME_DAYS}`.inlineParams(),
    ),
  ],
);
