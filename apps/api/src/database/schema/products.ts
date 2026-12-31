import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { businesses } from './businesses.js';
import { categories } from './categories.js';
import { primaryId, timestamps } from './columns.js';
import { MAX_LEAD_TIME_DAYS, MIN_LEAD_TIME_DAYS, suppliers } from './suppliers.js';
import { units } from './units.js';

export const MAX_SKU_LENGTH = 64;
export const MAX_SHELF_LIFE_DAYS = 3650;

export const products = pgTable(
  'products',
  {
    id: primaryId(),
    businessId: uuid()
      .notNull()
      .references(() => businesses.id),
    sku: text().notNull(),
    name: text().notNull(),
    description: text().notNull().default(''),
    // Null means no category.
    categoryId: uuid(),
    unitId: uuid().notNull(),
    sellingPrice: bigint({ mode: 'number' }).notNull(),
    costPrice: bigint({ mode: 'number' }).notNull().default(0),
    // Null means no preferred supplier.
    preferredSupplierId: uuid(),
    // Null means the product follows its preferred supplier's lead time.
    leadTimeDays: integer(),
    tracksExpiry: boolean().notNull().default(false),
    // 0 means not set.
    shelfLifeDays: integer().notNull().default(0),
    reorderLevel: integer().notNull().default(0),
    isActive: boolean().notNull().default(true),
    ...timestamps,
  },
  (table) => [
    uniqueIndex('products_business_id_sku_unique').on(table.businessId, sql`lower(${table.sku})`),
    // Lets batches and stock movements reference a product together with its business.
    unique('products_business_id_id_unique').on(table.businessId, table.id),
    // Each reference carries the business id, so the database refuses another business's record.
    foreignKey({
      name: 'products_business_id_unit_id_units_fk',
      columns: [table.businessId, table.unitId],
      foreignColumns: [units.businessId, units.id],
    }),
    foreignKey({
      name: 'products_business_id_category_id_categories_fk',
      columns: [table.businessId, table.categoryId],
      foreignColumns: [categories.businessId, categories.id],
    }),
    foreignKey({
      name: 'products_business_id_preferred_supplier_id_suppliers_fk',
      columns: [table.businessId, table.preferredSupplierId],
      foreignColumns: [suppliers.businessId, suppliers.id],
    }),
    index().on(table.businessId, table.categoryId),
    index().on(table.businessId, table.unitId),
    index().on(table.businessId, table.preferredSupplierId),
    check('products_selling_price_non_negative', sql`selling_price >= 0`.inlineParams()),
    check('products_cost_price_non_negative', sql`cost_price >= 0`.inlineParams()),
    check('products_reorder_level_non_negative', sql`reorder_level >= 0`.inlineParams()),
    check(
      'products_shelf_life_days_range',
      sql`shelf_life_days between 0 and ${MAX_SHELF_LIFE_DAYS}`.inlineParams(),
    ),
    check(
      'products_lead_time_days_range',
      sql`lead_time_days is null or lead_time_days between ${MIN_LEAD_TIME_DAYS} and ${MAX_LEAD_TIME_DAYS}`.inlineParams(),
    ),
  ],
);
