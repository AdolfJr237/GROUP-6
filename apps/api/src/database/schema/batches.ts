import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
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
import { primaryId, timestamps } from './columns.js';
import { products } from './products.js';
import { suppliers } from './suppliers.js';

export const MAX_BATCH_CODE_LENGTH = 64;

export const batches = pgTable(
  'batches',
  {
    id: primaryId(),
    businessId: uuid()
      .notNull()
      .references(() => businesses.id),
    productId: uuid().notNull(),
    batchCode: text().notNull(),
    quantityReceived: integer().notNull(),
    quantityRemaining: integer().notNull(),
    unitCost: bigint({ mode: 'number' }).notNull(),
    receivedDate: date({ mode: 'string' }).notNull(),
    // Null means the product does not track expiry.
    expiryDate: date({ mode: 'string' }),
    // Null means no supplier.
    supplierId: uuid(),
    ...timestamps,
  },
  (table) => [
    uniqueIndex('batches_business_id_product_id_batch_code_unique').on(
      table.businessId,
      table.productId,
      sql`lower(${table.batchCode})`,
    ),
    // Lets stock movements reference a batch together with its business.
    unique('batches_business_id_id_unique').on(table.businessId, table.id),
    foreignKey({
      name: 'batches_business_id_product_id_products_fk',
      columns: [table.businessId, table.productId],
      foreignColumns: [products.businessId, products.id],
    }),
    foreignKey({
      name: 'batches_business_id_supplier_id_suppliers_fk',
      columns: [table.businessId, table.supplierId],
      foreignColumns: [suppliers.businessId, suppliers.id],
    }),
    index().on(table.businessId, table.productId, table.expiryDate),
    index().on(table.businessId, table.expiryDate),
    index().on(table.businessId, table.supplierId),
    check('batches_quantity_received_positive', sql`quantity_received > 0`.inlineParams()),
    check('batches_quantity_remaining_non_negative', sql`quantity_remaining >= 0`.inlineParams()),
    check('batches_unit_cost_non_negative', sql`unit_cost >= 0`.inlineParams()),
    check(
      'batches_expiry_date_not_before_received_date',
      sql`expiry_date is null or expiry_date >= received_date`.inlineParams(),
    ),
  ],
);
