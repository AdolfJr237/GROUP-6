import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, gt, gte, isNull, lt, lte, or, type SQL, sql } from 'drizzle-orm';
import { type Paginated, pageOffset, toPaginated } from '../common/pagination/index.js';
import { businessToday } from '../database/business-today.js';
import type { Database } from '../database/database.types.js';
import { batches } from '../database/schema/index.js';
import { findBatch, selectBatches, toBatch } from './batch-row.js';
import type { Batch, ListBatchesQuery } from './index.js';

function inStockFilter(inStock: boolean | undefined): SQL | undefined {
  if (inStock === undefined) return undefined;
  return inStock ? gt(batches.quantityRemaining, 0) : eq(batches.quantityRemaining, 0);
}

function expiredFilter(expired: boolean | undefined, today: SQL): SQL | undefined {
  if (expired === undefined) return undefined;
  return expired
    ? lt(batches.expiryDate, today)
    : or(isNull(batches.expiryDate), gte(batches.expiryDate, today));
}

function expiringWithinFilter(days: number | undefined, today: SQL): SQL | undefined {
  if (days === undefined) return undefined;
  return and(
    gte(batches.expiryDate, today),
    lte(batches.expiryDate, sql`${today} + ${days}::integer`),
  );
}

@Injectable()
export class BatchesService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  // One read only snapshot, so the page, the total and today agree while other requests write.
  async list(businessId: string, payload: ListBatchesQuery): Promise<Paginated<Batch>> {
    const today = businessToday(businessId);
    const where = and(
      eq(batches.businessId, businessId),
      payload.productId === undefined ? undefined : eq(batches.productId, payload.productId),
      payload.supplierId === undefined ? undefined : eq(batches.supplierId, payload.supplierId),
      inStockFilter(payload.inStock),
      expiredFilter(payload.expired, today),
      expiringWithinFilter(payload.expiringWithinDays, today),
    );
    return this.db.transaction(
      async (tx) => {
        const rows = await selectBatches(tx)
          .where(where)
          .orderBy(
            sql`${batches.expiryDate} asc nulls last`,
            asc(batches.receivedDate),
            asc(batches.id),
          )
          .limit(payload.limit)
          .offset(pageOffset(payload));
        const total = await tx.$count(batches, where);
        return toPaginated(rows.map(toBatch), total, payload);
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async get(businessId: string, id: string): Promise<Batch> {
    return findBatch(this.db, businessId, id);
  }
}
