import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, ilike, or, sql } from 'drizzle-orm';
import { AppException } from '../common/errors/index.js';
import { type Paginated, pageOffset, toPaginated } from '../common/pagination/index.js';
import { isUniqueViolation } from '../database/database-errors.js';
import type { Database } from '../database/database.types.js';
import { escapeLike } from '../database/escape-like.js';
import { suppliers } from '../database/schema/index.js';
import type {
  CreateSupplierBody,
  ListSuppliersQuery,
  Supplier,
  UpdateSupplierBody,
} from './index.js';
import { supplierColumns, type SupplierRow, toSupplier } from './supplier-row.js';

const SUPPLIERS_NAME_UNIQUE = 'suppliers_business_id_name_unique';

@Injectable()
export class SuppliersService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async list(businessId: string, payload: ListSuppliersQuery): Promise<Paginated<Supplier>> {
    const pattern = payload.search === undefined ? undefined : `%${escapeLike(payload.search)}%`;
    const where = and(
      eq(suppliers.businessId, businessId),
      payload.isActive === undefined ? undefined : eq(suppliers.isActive, payload.isActive),
      pattern === undefined
        ? undefined
        : or(
            ilike(suppliers.name, pattern),
            ilike(suppliers.contactName, pattern),
            ilike(suppliers.email, pattern),
          ),
    );
    const rows = await this.db
      .select(supplierColumns)
      .from(suppliers)
      .where(where)
      .orderBy(asc(sql`lower(${suppliers.name})`), asc(suppliers.id))
      .limit(payload.limit)
      .offset(pageOffset(payload));
    const total = await this.db.$count(suppliers, where);
    return toPaginated(rows.map(toSupplier), total, payload);
  }

  async get(businessId: string, id: string): Promise<Supplier> {
    return toSupplier(await this.find(businessId, id));
  }

  async create(businessId: string, payload: CreateSupplierBody): Promise<Supplier> {
    const supplier = await this.writeName(() =>
      this.db
        .insert(suppliers)
        .values({ ...payload, businessId })
        .returning(supplierColumns),
    );
    if (!supplier) {
      throw new Error('Inserting the supplier returned no row');
    }
    return toSupplier(supplier);
  }

  async update(businessId: string, id: string, payload: UpdateSupplierBody): Promise<Supplier> {
    const supplier = await this.writeName(() =>
      this.db
        .update(suppliers)
        .set(payload)
        .where(this.scoped(businessId, id))
        .returning(supplierColumns),
    );
    if (!supplier) {
      throw new AppException('E_NOT_FOUND');
    }
    return toSupplier(supplier);
  }

  async deactivate(businessId: string, id: string): Promise<Supplier> {
    return this.setActive(businessId, id, false);
  }

  async activate(businessId: string, id: string): Promise<Supplier> {
    return this.setActive(businessId, id, true);
  }

  // Only a supplier in the other state is written, so a repeated call answers the supplier as stored.
  private async setActive(businessId: string, id: string, isActive: boolean): Promise<Supplier> {
    const [changed] = await this.db
      .update(suppliers)
      .set({ isActive })
      .where(and(this.scoped(businessId, id), eq(suppliers.isActive, !isActive)))
      .returning(supplierColumns);
    return toSupplier(changed ?? (await this.find(businessId, id)));
  }

  // The unique index decides, so a duplicate and a race for the same name answer the same.
  private async writeName(write: () => Promise<SupplierRow[]>): Promise<SupplierRow | undefined> {
    try {
      const [supplier] = await write();
      return supplier;
    } catch (error) {
      if (isUniqueViolation(error, SUPPLIERS_NAME_UNIQUE)) {
        throw new AppException('E_NAME_TAKEN');
      }
      throw error;
    }
  }

  private scoped(businessId: string, id: string) {
    return and(eq(suppliers.id, id), eq(suppliers.businessId, businessId));
  }

  private async find(businessId: string, id: string): Promise<SupplierRow> {
    const [found] = await this.db
      .select(supplierColumns)
      .from(suppliers)
      .where(this.scoped(businessId, id));
    if (!found) {
      throw new AppException('E_NOT_FOUND');
    }
    return found;
  }
}
