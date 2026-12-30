import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, ilike, sql } from 'drizzle-orm';
import { AppException } from '../common/errors/index.js';
import { type Paginated, pageOffset, toPaginated } from '../common/pagination/index.js';
import { isUniqueViolation } from '../database/database-errors.js';
import type { Database } from '../database/database.types.js';
import { escapeLike } from '../database/escape-like.js';
import { categories, products } from '../database/schema/index.js';
import { categoryColumns, type CategoryRow, toCategory } from './category-row.js';
import type {
  Category,
  CreateCategoryBody,
  ListCategoriesQuery,
  UpdateCategoryBody,
} from './index.js';

const CATEGORIES_NAME_UNIQUE = 'categories_business_id_name_unique';

@Injectable()
export class CategoriesService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async list(businessId: string, payload: ListCategoriesQuery): Promise<Paginated<Category>> {
    const where = and(
      eq(categories.businessId, businessId),
      payload.isActive === undefined ? undefined : eq(categories.isActive, payload.isActive),
      payload.search === undefined
        ? undefined
        : ilike(categories.name, `%${escapeLike(payload.search)}%`),
    );
    const rows = await this.db
      .select(categoryColumns)
      .from(categories)
      .where(where)
      .orderBy(asc(sql`lower(${categories.name})`), asc(categories.id))
      .limit(payload.limit)
      .offset(pageOffset(payload));
    const total = await this.db.$count(categories, where);
    return toPaginated(rows.map(toCategory), total, payload);
  }

  async get(businessId: string, id: string): Promise<Category> {
    return toCategory(await this.find(this.db, businessId, id));
  }

  async create(businessId: string, payload: CreateCategoryBody): Promise<Category> {
    const category = await this.writeName(() =>
      this.db
        .insert(categories)
        .values({ businessId, name: payload.name })
        .returning(categoryColumns),
    );
    if (!category) {
      throw new Error('Inserting the category returned no row');
    }
    return toCategory(category);
  }

  async update(businessId: string, id: string, payload: UpdateCategoryBody): Promise<Category> {
    const category = await this.writeName(() =>
      this.db
        .update(categories)
        .set({ name: payload.name })
        .where(this.scoped(businessId, id))
        .returning(categoryColumns),
    );
    if (!category) {
      throw new AppException('E_NOT_FOUND');
    }
    return toCategory(category);
  }

  // The update locks the row before the check, so a product saved meanwhile is seen or refused.
  async deactivate(businessId: string, id: string): Promise<Category> {
    return this.db.transaction(async (tx) => {
      const [changed] = await tx
        .update(categories)
        .set({ isActive: false })
        .where(and(this.scoped(businessId, id), eq(categories.isActive, true)))
        .returning(categoryColumns);
      if (!changed) {
        return toCategory(await this.find(tx, businessId, id));
      }
      const [used] = await tx
        .select({ used: sql<number>`1` })
        .from(products)
        .where(and(eq(products.businessId, businessId), eq(products.categoryId, id)))
        .limit(1);
      if (used) {
        throw new AppException('E_IN_USE');
      }
      return toCategory(changed);
    });
  }

  // Only a category in the other state is written, so a repeated call answers it as stored.
  async activate(businessId: string, id: string): Promise<Category> {
    const [changed] = await this.db
      .update(categories)
      .set({ isActive: true })
      .where(and(this.scoped(businessId, id), eq(categories.isActive, false)))
      .returning(categoryColumns);
    return toCategory(changed ?? (await this.find(this.db, businessId, id)));
  }

  // The unique index decides, so a duplicate and a race for the same name answer the same.
  private async writeName(write: () => Promise<CategoryRow[]>): Promise<CategoryRow | undefined> {
    try {
      const [category] = await write();
      return category;
    } catch (error) {
      if (isUniqueViolation(error, CATEGORIES_NAME_UNIQUE)) {
        throw new AppException('E_NAME_TAKEN');
      }
      throw error;
    }
  }

  private scoped(businessId: string, id: string) {
    return and(eq(categories.id, id), eq(categories.businessId, businessId));
  }

  private async find(
    db: Pick<Database, 'select'>,
    businessId: string,
    id: string,
  ): Promise<CategoryRow> {
    const [found] = await db
      .select(categoryColumns)
      .from(categories)
      .where(this.scoped(businessId, id));
    if (!found) {
      throw new AppException('E_NOT_FOUND');
    }
    return found;
  }
}
