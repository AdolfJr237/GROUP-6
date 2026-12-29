import { char, pgTable, text } from 'drizzle-orm/pg-core';
import { primaryId, timestamps } from './columns.js';

export const businesses = pgTable('businesses', {
  id: primaryId(),
  name: text().notNull(),
  currency: char({ length: 3 }).notNull(),
  timezone: text().notNull(),
  ...timestamps,
});
