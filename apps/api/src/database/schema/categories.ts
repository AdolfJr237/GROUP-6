import { sql } from 'drizzle-orm';
import { boolean, pgTable, text, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { businesses } from './businesses.js';
import { primaryId, timestamps } from './columns.js';

export const categories = pgTable(
  'categories',
  {
    id: primaryId(),
    businessId: uuid()
      .notNull()
      .references(() => businesses.id),
    name: text().notNull(),
    isActive: boolean().notNull().default(true),
    ...timestamps,
  },
  (table) => [
    uniqueIndex('categories_business_id_name_unique').on(
      table.businessId,
      sql`lower(${table.name})`,
    ),
    // Lets products reference a category together with its business.
    unique('categories_business_id_id_unique').on(table.businessId, table.id),
  ],
);
