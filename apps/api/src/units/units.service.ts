import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, ilike, or, sql } from 'drizzle-orm';
import { AppException } from '../common/errors/index.js';
import { type Paginated, pageOffset, toPaginated } from '../common/pagination/index.js';
import { isUniqueViolation } from '../database/database-errors.js';
import type { Database } from '../database/database.types.js';
import { escapeLike } from '../database/escape-like.js';
import { products, units } from '../database/schema/index.js';
import type { CreateUnitBody, ListUnitsQuery, Unit, UpdateUnitBody } from './index.js';
import { toUnit, type UnitRow, unitColumns } from './unit-row.js';

const UNITS_NAME_UNIQUE = 'units_business_id_name_unique';

@Injectable()
export class UnitsService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async list(businessId: string, payload: ListUnitsQuery): Promise<Paginated<Unit>> {
    const pattern = payload.search === undefined ? undefined : `%${escapeLike(payload.search)}%`;
    const where = and(
      eq(units.businessId, businessId),
      payload.isActive === undefined ? undefined : eq(units.isActive, payload.isActive),
      pattern === undefined
        ? undefined
        : or(ilike(units.name, pattern), ilike(units.abbreviation, pattern)),
    );
    const rows = await this.db
      .select(unitColumns)
      .from(units)
      .where(where)
      .orderBy(asc(sql`lower(${units.name})`), asc(units.id))
      .limit(payload.limit)
      .offset(pageOffset(payload));
    const total = await this.db.$count(units, where);
    return toPaginated(rows.map(toUnit), total, payload);
  }

  async get(businessId: string, id: string): Promise<Unit> {
    return toUnit(await this.find(this.db, businessId, id));
  }

  async create(businessId: string, payload: CreateUnitBody): Promise<Unit> {
    const unit = await this.writeName(() =>
      this.db
        .insert(units)
        .values({ businessId, name: payload.name, abbreviation: payload.abbreviation })
        .returning(unitColumns),
    );
    if (!unit) {
      throw new Error('Inserting the unit returned no row');
    }
    return toUnit(unit);
  }

  async update(businessId: string, id: string, payload: UpdateUnitBody): Promise<Unit> {
    const unit = await this.writeName(() =>
      this.db
        .update(units)
        .set({ name: payload.name, abbreviation: payload.abbreviation })
        .where(this.scoped(businessId, id))
        .returning(unitColumns),
    );
    if (!unit) {
      throw new AppException('E_NOT_FOUND');
    }
    return toUnit(unit);
  }

  // The update locks the row before the check, so a product saved meanwhile is seen or refused.
  async deactivate(businessId: string, id: string): Promise<Unit> {
    return this.db.transaction(async (tx) => {
      const [changed] = await tx
        .update(units)
        .set({ isActive: false })
        .where(and(this.scoped(businessId, id), eq(units.isActive, true)))
        .returning(unitColumns);
      if (!changed) {
        return toUnit(await this.find(tx, businessId, id));
      }
      const [used] = await tx
        .select({ used: sql<number>`1` })
        .from(products)
        .where(and(eq(products.businessId, businessId), eq(products.unitId, id)))
        .limit(1);
      if (used) {
        throw new AppException('E_IN_USE');
      }
      return toUnit(changed);
    });
  }

  // Only a unit in the other state is written, so a repeated call answers the unit as stored.
  async activate(businessId: string, id: string): Promise<Unit> {
    const [changed] = await this.db
      .update(units)
      .set({ isActive: true })
      .where(and(this.scoped(businessId, id), eq(units.isActive, false)))
      .returning(unitColumns);
    return toUnit(changed ?? (await this.find(this.db, businessId, id)));
  }

  // The unique index decides, so a duplicate and a race for the same name answer the same.
  private async writeName(write: () => Promise<UnitRow[]>): Promise<UnitRow | undefined> {
    try {
      const [unit] = await write();
      return unit;
    } catch (error) {
      if (isUniqueViolation(error, UNITS_NAME_UNIQUE)) {
        throw new AppException('E_NAME_TAKEN');
      }
      throw error;
    }
  }

  private scoped(businessId: string, id: string) {
    return and(eq(units.id, id), eq(units.businessId, businessId));
  }

  private async find(
    db: Pick<Database, 'select'>,
    businessId: string,
    id: string,
  ): Promise<UnitRow> {
    const [found] = await db.select(unitColumns).from(units).where(this.scoped(businessId, id));
    if (!found) {
      throw new AppException('E_NOT_FOUND');
    }
    return found;
  }
}
