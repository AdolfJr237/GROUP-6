import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, ilike, or, sql } from 'drizzle-orm';
import { type Paginated, pageOffset, toPaginated } from '../common/pagination/index.js';
import type { Database } from '../database/database.types.js';
import { escapeLike } from '../database/escape-like.js';
import { products, units } from '../database/schema/index.js';
import type { ListStockQuery, StockItem } from './index.js';
import { lowStockFilter } from './stock-levels.js';
import { stockColumns, toStockItem } from './stock-row.js';

@Injectable()
export class StockService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  // One read only snapshot, so the page and the total agree while receipts and sales write.
  async list(businessId: string, payload: ListStockQuery): Promise<Paginated<StockItem>> {
    const pattern = payload.search === undefined ? undefined : `%${escapeLike(payload.search)}%`;
    const where = and(
      eq(products.businessId, businessId),
      payload.isActive === undefined ? undefined : eq(products.isActive, payload.isActive),
      payload.categoryId === undefined ? undefined : eq(products.categoryId, payload.categoryId),
      lowStockFilter(payload.lowStock),
      pattern === undefined
        ? undefined
        : or(ilike(products.name, pattern), ilike(products.sku, pattern)),
    );
    return this.db.transaction(
      async (tx) => {
        const rows = await tx
          .select(stockColumns)
          .from(products)
          .innerJoin(
            units,
            and(eq(units.id, products.unitId), eq(units.businessId, products.businessId)),
          )
          .where(where)
          .orderBy(asc(sql`lower(${products.name})`), asc(products.id))
          .limit(payload.limit)
          .offset(pageOffset(payload));
        const total = await tx.$count(products, where);
        return toPaginated(rows.map(toStockItem), total, payload);
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }
}
