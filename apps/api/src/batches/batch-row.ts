import { and, eq } from 'drizzle-orm';
import { AppException } from '../common/errors/index.js';
import type { Database, Transaction } from '../database/database.types.js';
import { batches, products, suppliers, units } from '../database/schema/index.js';
import type { Batch } from './index.js';

export const batchColumns = {
  id: batches.id,
  productId: batches.productId,
  productSku: products.sku,
  productName: products.name,
  unitAbbreviation: units.abbreviation,
  batchCode: batches.batchCode,
  quantityReceived: batches.quantityReceived,
  quantityRemaining: batches.quantityRemaining,
  unitCost: batches.unitCost,
  receivedDate: batches.receivedDate,
  expiryDate: batches.expiryDate,
  supplierId: batches.supplierId,
  supplierName: suppliers.name,
  createdAt: batches.createdAt,
};

export interface BatchRow {
  id: string;
  productId: string;
  productSku: string;
  productName: string;
  unitAbbreviation: string;
  batchCode: string;
  quantityReceived: number;
  quantityRemaining: number;
  unitCost: number;
  receivedDate: string;
  expiryDate: string | null;
  supplierId: string | null;
  supplierName: string | null;
  createdAt: Date;
}

export function toBatch(row: BatchRow): Batch {
  return {
    id: row.id,
    productId: row.productId,
    productSku: row.productSku,
    productName: row.productName,
    unitAbbreviation: row.unitAbbreviation,
    batchCode: row.batchCode,
    quantityReceived: row.quantityReceived,
    quantityRemaining: row.quantityRemaining,
    unitCost: row.unitCost,
    receivedDate: row.receivedDate,
    expiryDate: row.expiryDate ?? '',
    supplierId: row.supplierId ?? '',
    supplierName: row.supplierName ?? '',
    createdAt: row.createdAt.toISOString(),
  };
}

// The product and its unit joined and the supplier left joined, each on the batch's business.
export function selectBatches(db: Database | Transaction) {
  return db
    .select(batchColumns)
    .from(batches)
    .innerJoin(
      products,
      and(eq(products.id, batches.productId), eq(products.businessId, batches.businessId)),
    )
    .innerJoin(units, and(eq(units.id, products.unitId), eq(units.businessId, products.businessId)))
    .leftJoin(
      suppliers,
      and(eq(suppliers.id, batches.supplierId), eq(suppliers.businessId, batches.businessId)),
    );
}

export async function findBatch(
  db: Database | Transaction,
  businessId: string,
  id: string,
): Promise<Batch> {
  const [found] = await selectBatches(db).where(
    and(eq(batches.id, id), eq(batches.businessId, businessId)),
  );
  if (!found) {
    throw new AppException('E_NOT_FOUND');
  }
  return toBatch(found);
}
