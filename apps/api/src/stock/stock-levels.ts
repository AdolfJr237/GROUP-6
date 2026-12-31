import { and, eq, not, type SQL, sql } from 'drizzle-orm';
import { batches, products } from '../database/schema/index.js';

// Subqueries on the outer query's product row, so each works in a select, a where and a count alike.
const ofProduct = and(
  eq(batches.businessId, products.businessId),
  eq(batches.productId, products.id),
);

// sum() of an integer column answers bigint, which the driver returns as text.
export const onHand =
  sql<number>`(select coalesce(sum(${batches.quantityRemaining}), 0) from ${batches} where ${ofProduct})`.mapWith(
    Number,
  );

export const isLowStock = sql<boolean>`(${onHand} <= ${products.reorderLevel})`;

// Null when no batch with stock left has an expiry date.
export const nearestExpiry = sql<
  string | null
>`(select min(${batches.expiryDate}) from ${batches} where ${ofProduct} and ${batches.quantityRemaining} > 0)`;

// Multiplied as numeric, so a large quantity times a large bigint cost cannot overflow.
export const stockValue =
  sql<number>`(select coalesce(sum(${batches.quantityRemaining}::numeric * ${batches.unitCost}), 0) from ${batches} where ${ofProduct})`.mapWith(
    Number,
  );

export function lowStockFilter(lowStock: boolean | undefined): SQL | undefined {
  if (lowStock === undefined) return undefined;
  return lowStock ? isLowStock : not(isLowStock);
}
