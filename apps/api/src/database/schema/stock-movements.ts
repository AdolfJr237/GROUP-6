import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { batches } from './batches.js';
import { businesses } from './businesses.js';
import { primaryId } from './columns.js';
import { products } from './products.js';
import { users } from './users.js';

export const STOCK_MOVEMENT_TYPES = ['receipt', 'adjustment', 'sale'] as const;

export const stockMovementType = pgEnum('stock_movement_type', STOCK_MOVEMENT_TYPES);

// The stock ledger: rows are only ever inserted, never updated or deleted.
export const stockMovements = pgTable(
  'stock_movements',
  {
    id: primaryId(),
    businessId: uuid()
      .notNull()
      .references(() => businesses.id),
    productId: uuid().notNull(),
    batchId: uuid().notNull(),
    type: stockMovementType().notNull(),
    // Signed: stock coming in is positive and stock going out is negative.
    quantity: integer().notNull(),
    reason: text().notNull().default(''),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'stock_movements_business_id_product_id_products_fk',
      columns: [table.businessId, table.productId],
      foreignColumns: [products.businessId, products.id],
    }),
    foreignKey({
      name: 'stock_movements_business_id_batch_id_batches_fk',
      columns: [table.businessId, table.batchId],
      foreignColumns: [batches.businessId, batches.id],
    }),
    index().on(table.businessId, table.productId, table.occurredAt),
    index().on(table.businessId, table.batchId),
    check('stock_movements_quantity_not_zero', sql`quantity <> 0`.inlineParams()),
  ],
);
