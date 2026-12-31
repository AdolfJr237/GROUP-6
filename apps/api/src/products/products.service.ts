import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, ilike, or, sql } from 'drizzle-orm';
import { AppException, type ErrorDetail } from '../common/errors/index.js';
import { type Paginated, pageOffset, toPaginated } from '../common/pagination/index.js';
import { isUniqueViolation } from '../database/database-errors.js';
import type { Database, Transaction } from '../database/database.types.js';
import { escapeLike } from '../database/escape-like.js';
import { batches, categories, products, suppliers, units } from '../database/schema/index.js';
import { lowStockFilter } from '../stock/stock-levels.js';
import type { CreateProductBody, ListProductsQuery, Product, UpdateProductBody } from './index.js';
import { productColumns, toProduct } from './product-row.js';

const PRODUCTS_SKU_UNIQUE = 'products_business_id_sku_unique';

const REFERENCES = [
  {
    field: 'categoryId',
    table: categories,
    message: 'Must be an active category of your business',
  },
  { field: 'unitId', table: units, message: 'Must be an active unit of your business' },
  {
    field: 'preferredSupplierId',
    table: suppliers,
    message: 'Must be an active supplier of your business',
  },
] as const;

type References = Partial<Record<(typeof REFERENCES)[number]['field'], string>>;

// "" in a request means none, stored as null; undefined leaves the column out of the write.
const noneAsNull = (id: string | undefined) => (id === '' ? null : id);

@Injectable()
export class ProductsService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  // One read only snapshot, so the page and the total agree while other requests write.
  async list(businessId: string, payload: ListProductsQuery): Promise<Paginated<Product>> {
    const pattern = payload.search === undefined ? undefined : `%${escapeLike(payload.search)}%`;
    const where = and(
      eq(products.businessId, businessId),
      payload.isActive === undefined ? undefined : eq(products.isActive, payload.isActive),
      payload.categoryId === undefined ? undefined : eq(products.categoryId, payload.categoryId),
      payload.supplierId === undefined
        ? undefined
        : eq(products.preferredSupplierId, payload.supplierId),
      lowStockFilter(payload.lowStock),
      pattern === undefined
        ? undefined
        : or(ilike(products.name, pattern), ilike(products.sku, pattern)),
    );
    return this.db.transaction(
      async (tx) => {
        const rows = await this.select(tx)
          .where(where)
          .orderBy(asc(sql`lower(${products.name})`), asc(products.id))
          .limit(payload.limit)
          .offset(pageOffset(payload));
        const total = await tx.$count(products, where);
        return toPaginated(rows.map(toProduct), total, payload);
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async get(businessId: string, id: string): Promise<Product> {
    return this.find(this.db, businessId, id);
  }

  async create(businessId: string, payload: CreateProductBody): Promise<Product> {
    return this.db.transaction(async (tx) => {
      await this.assertActiveReferences(tx, businessId, payload);
      const [created] = await this.writeSku(() =>
        tx
          .insert(products)
          .values({
            businessId,
            sku: payload.sku,
            name: payload.name,
            description: payload.description,
            categoryId: noneAsNull(payload.categoryId),
            unitId: payload.unitId,
            sellingPrice: payload.sellingPrice,
            costPrice: payload.costPrice,
            preferredSupplierId: noneAsNull(payload.preferredSupplierId),
            leadTimeDays: payload.leadTimeDays,
            tracksExpiry: payload.tracksExpiry,
            shelfLifeDays: payload.shelfLifeDays,
            reorderLevel: payload.reorderLevel,
          })
          .returning({ id: products.id }),
      );
      if (!created) {
        throw new Error('Inserting the product returned no row');
      }
      return this.find(tx, businessId, created.id);
    });
  }

  async update(businessId: string, id: string, payload: UpdateProductBody): Promise<Product> {
    return this.db.transaction(async (tx) => {
      await this.assertActiveReferences(tx, businessId, payload);
      const [updated] = await this.writeSku(() =>
        tx
          .update(products)
          .set({
            sku: payload.sku,
            name: payload.name,
            description: payload.description,
            categoryId: noneAsNull(payload.categoryId),
            unitId: payload.unitId,
            sellingPrice: payload.sellingPrice,
            costPrice: payload.costPrice,
            preferredSupplierId: noneAsNull(payload.preferredSupplierId),
            leadTimeDays: payload.leadTimeDays,
            tracksExpiry: payload.tracksExpiry,
            shelfLifeDays: payload.shelfLifeDays,
            reorderLevel: payload.reorderLevel,
          })
          .where(this.scoped(businessId, id))
          // Postgres 18's old is the row this update replaced, read under its lock, so no write slips between.
          .returning({ id: products.id, previousUnitId: sql<string>`old.unit_id` }),
      );
      if (!updated) {
        throw new AppException('E_NOT_FOUND');
      }
      if (payload.unitId !== undefined && payload.unitId !== updated.previousUnitId) {
        await this.assertNoBatches(tx, businessId, id);
      }
      return this.find(tx, businessId, updated.id);
    });
  }

  async deactivate(businessId: string, id: string): Promise<Product> {
    return this.setActive(businessId, id, false);
  }

  async activate(businessId: string, id: string): Promise<Product> {
    return this.setActive(businessId, id, true);
  }

  // Only a product in the other state is written, so a repeated call answers the product as stored.
  private async setActive(businessId: string, id: string, isActive: boolean): Promise<Product> {
    await this.db
      .update(products)
      .set({ isActive })
      .where(and(this.scoped(businessId, id), eq(products.isActive, !isActive)));
    return this.find(this.db, businessId, id);
  }

  // FOR SHARE rather than the foreign key's FOR KEY SHARE, which does not wait for a deactivate's
  // FOR NO KEY UPDATE: a deactivate running at the same moment either sees this product or is seen.
  private async assertActiveReferences(
    tx: Transaction,
    businessId: string,
    references: References,
  ): Promise<void> {
    const details: ErrorDetail[] = [];
    for (const { field, table, message } of REFERENCES) {
      const id = references[field];
      if (!id) continue;
      const [found] = await tx
        .select({ id: table.id })
        .from(table)
        .where(and(eq(table.id, id), eq(table.businessId, businessId), eq(table.isActive, true)))
        .for('share');
      if (!found) details.push({ field, message });
    }
    if (details.length > 0) {
      throw new AppException('E_VALIDATION', { details });
    }
  }

  // After the update's lock, which a receipt's FOR SHARE waits on: a batch saved meanwhile is seen here,
  // or its receipt waits and reads the new unit.
  private async assertNoBatches(tx: Transaction, businessId: string, id: string): Promise<void> {
    const [batch] = await tx
      .select({ found: sql<number>`1` })
      .from(batches)
      .where(and(eq(batches.businessId, businessId), eq(batches.productId, id)))
      .limit(1);
    if (batch) {
      throw new AppException('E_PRODUCT_HAS_STOCK');
    }
  }

  // The unique index decides, so a duplicate and a race for the same SKU answer the same.
  private async writeSku<T>(write: () => Promise<T[]>): Promise<T[]> {
    try {
      return await write();
    } catch (error) {
      if (isUniqueViolation(error, PRODUCTS_SKU_UNIQUE)) {
        throw new AppException('E_SKU_TAKEN');
      }
      throw error;
    }
  }

  private select(db: Database | Transaction) {
    return db
      .select(productColumns)
      .from(products)
      .innerJoin(
        units,
        and(eq(units.id, products.unitId), eq(units.businessId, products.businessId)),
      )
      .leftJoin(
        categories,
        and(eq(categories.id, products.categoryId), eq(categories.businessId, products.businessId)),
      )
      .leftJoin(
        suppliers,
        and(
          eq(suppliers.id, products.preferredSupplierId),
          eq(suppliers.businessId, products.businessId),
        ),
      );
  }

  private scoped(businessId: string, id: string) {
    return and(eq(products.id, id), eq(products.businessId, businessId));
  }

  private async find(db: Database | Transaction, businessId: string, id: string): Promise<Product> {
    const [found] = await this.select(db).where(this.scoped(businessId, id));
    if (!found) {
      throw new AppException('E_NOT_FOUND');
    }
    return toProduct(found);
  }
}
