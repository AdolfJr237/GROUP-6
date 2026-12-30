import type pg from 'pg';
import { AppException } from '../common/errors/index.js';
import { isUniqueViolation } from '../database/database-errors.js';
import { createDatabase } from '../database/database.module.js';
import { UnitsService } from './units.service.js';

const BUSINESS = '0190f1a2-7b3c-7d4e-8f50-123456789abd';
const UNIT = '0190f1a2-7b3c-7d4e-8f50-123456789ab5';
const CREATED = '2026-12-30T09:30:00.000Z';
const UPDATED = '2026-12-30T10:15:00.000Z';
const NAME_INDEX = 'units_business_id_name_unique';
const SCOPED = '"units"."id" = $3 and "units"."business_id" = $4';

const unitRow = (isActive: boolean, name = 'Bottle') => [
  UNIT,
  name,
  'btl',
  isActive,
  CREATED,
  UPDATED,
];

const uniqueViolation = (constraint: string) =>
  Object.assign(new Error('duplicate key value violates unique constraint'), {
    code: '23505',
    constraint,
  });

interface Call {
  text: string;
  values: unknown[];
}

// Answers each statement with the next scripted rows, or fails with a scripted error, and logs it.
function setUp(script: Record<string, (unknown[] | Error)[]>) {
  const calls: Call[] = [];
  const query = vi.fn((config: { text: string }, values: unknown[] = []) => {
    calls.push({ text: config.text, values });
    const next = script[config.text.split(' ')[0] ?? '']?.shift();
    return next instanceof Error ? Promise.reject(next) : Promise.resolve({ rows: next ?? [] });
  });
  const service = new UnitsService(createDatabase({ query } as unknown as pg.Pool));
  const verbs = () => calls.map(({ text }) => text.split(' ')[0]);
  return { service, calls, verbs };
}

const failure = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);

describe('UnitsService', () => {
  describe('list', () => {
    it('filters by the business, escapes the search, and counts with the same filters', async () => {
      const { service, calls } = setUp({ select: [[unitRow(true)], [{ count: '8' }]] });

      const page = await service.list(BUSINESS, {
        page: 2,
        limit: 5,
        isActive: true,
        search: '50%_x',
      });

      expect(page).toEqual({
        data: [
          {
            id: UNIT,
            name: 'Bottle',
            abbreviation: 'btl',
            isActive: true,
            createdAt: CREATED,
            updatedAt: UPDATED,
          },
        ],
        meta: { page: 2, limit: 5, total: 8 },
      });
      const filters =
        '("units"."business_id" = $1 and "units"."is_active" = $2 and ("units"."name" ilike $3 or "units"."abbreviation" ilike $4))';
      const pattern = '%50\\%\\_x%';
      expect(calls[0]?.text).toContain(`where ${filters}`);
      expect(calls[0]?.text).toContain(
        'order by lower("units"."name") asc, "units"."id" asc limit $5 offset $6',
      );
      expect(calls[0]?.values).toEqual([BUSINESS, true, pattern, pattern, 5, 5]);
      expect(calls[1]?.text).toBe(`select count(*) as count from "units" where ${filters};`);
      expect(calls[1]?.values).toEqual([BUSINESS, true, pattern, pattern]);
    });

    it('filters by the business alone when no filter is sent', async () => {
      const { service, calls } = setUp({ select: [[], [{ count: '7' }]] });

      const page = await service.list(BUSINESS, { page: 9, limit: 20 });

      expect(page).toEqual({ data: [], meta: { page: 9, limit: 20, total: 7 } });
      expect(calls[1]?.text).toBe(
        'select count(*) as count from "units" where "units"."business_id" = $1;',
      );
    });
  });

  describe('get', () => {
    it('reads the unit of the business', async () => {
      const { service, calls } = setUp({ select: [[unitRow(false)]] });

      const unit = await service.get(BUSINESS, UNIT);

      expect(unit).toMatchObject({ id: UNIT, isActive: false });
      expect(calls[0]?.text).toContain('where ("units"."id" = $1 and "units"."business_id" = $2)');
      expect(calls[0]?.values).toEqual([UNIT, BUSINESS]);
    });

    it('answers E_NOT_FOUND for a unit outside the business', async () => {
      const { service } = setUp({});

      await expect(service.get(BUSINESS, UNIT)).rejects.toMatchObject({ code: 'E_NOT_FOUND' });
    });
  });

  describe('create', () => {
    it('inserts the unit for the business with no read before the write', async () => {
      const { service, calls, verbs } = setUp({ insert: [[unitRow(true)]] });

      const unit = await service.create(BUSINESS, { name: 'Bottle', abbreviation: 'btl' });

      expect(unit).toMatchObject({ id: UNIT, name: 'Bottle', isActive: true });
      expect(verbs()).toEqual(['insert']);
      expect(calls[0]?.values).toEqual(expect.arrayContaining([BUSINESS, 'Bottle', 'btl']));
    });

    it('answers E_NAME_TAKEN when the name index refuses the row', async () => {
      const { service, verbs } = setUp({ insert: [uniqueViolation(NAME_INDEX)] });

      const error = await failure(service.create(BUSINESS, { name: 'bottle', abbreviation: 'b' }));

      expect(error).toBeInstanceOf(AppException);
      expect(error).toMatchObject({ code: 'E_NAME_TAKEN', status: 409 });
      expect(verbs()).toEqual(['insert']);
    });

    it('passes on a failure from any other constraint', async () => {
      const { service } = setUp({ insert: [uniqueViolation('units_pkey')] });

      const error = await failure(service.create(BUSINESS, { name: 'Bottle', abbreviation: 'b' }));

      expect(error).not.toBeInstanceOf(AppException);
      expect(isUniqueViolation(error, 'units_pkey')).toBe(true);
    });
  });

  describe('update', () => {
    it('sets only the fields sent, scoped to the business in the same statement', async () => {
      const { service, calls, verbs } = setUp({ update: [[unitRow(true, 'Crate')]] });

      const unit = await service.update(BUSINESS, UNIT, { name: 'Crate' });

      expect(unit).toMatchObject({ id: UNIT, name: 'Crate' });
      expect(verbs()).toEqual(['update']);
      expect(calls[0]?.text).toContain(`set "name" = $1, "updated_at" = $2 where (${SCOPED})`);
      expect(calls[0]?.values).toEqual(['Crate', expect.any(String), UNIT, BUSINESS]);
    });

    it('answers E_NOT_FOUND for a unit outside the business', async () => {
      const { service } = setUp({});

      await expect(service.update(BUSINESS, UNIT, { abbreviation: 'cr' })).rejects.toMatchObject({
        code: 'E_NOT_FOUND',
      });
    });

    it('answers E_NAME_TAKEN when the name index refuses the change', async () => {
      const { service, verbs } = setUp({ update: [uniqueViolation(NAME_INDEX)] });

      const error = await failure(service.update(BUSINESS, UNIT, { name: 'Piece' }));

      expect(error).toMatchObject({ code: 'E_NAME_TAKEN', status: 409 });
      expect(verbs()).toEqual(['update']);
    });
  });

  describe('deactivate', () => {
    it('deactivates an active unit of the business, then finds no product using it, in one transaction', async () => {
      const { service, calls, verbs } = setUp({ update: [[unitRow(false)]], select: [[]] });

      const unit = await service.deactivate(BUSINESS, UNIT);

      expect(unit).toMatchObject({ id: UNIT, isActive: false });
      expect(verbs()).toEqual(['begin', 'update', 'select', 'commit']);
      expect(calls[1]?.text).toContain(`where ((${SCOPED}) and "units"."is_active" = $5)`);
      expect(calls[1]?.values).toEqual([false, expect.any(String), UNIT, BUSINESS, true]);
      expect(calls[2]?.text).toContain('from "products"');
      expect(calls[2]?.text).toContain(
        'where ("products"."business_id" = $1 and "products"."unit_id" = $2) limit $3',
      );
      expect(calls[2]?.values).toEqual([BUSINESS, UNIT, 1]);
    });

    it('answers E_IN_USE and rolls the change back when a product uses the unit', async () => {
      const { service, verbs } = setUp({ update: [[unitRow(false)]], select: [[[1]]] });

      const error = await failure(service.deactivate(BUSINESS, UNIT));

      expect(error).toBeInstanceOf(AppException);
      expect(error).toMatchObject({ code: 'E_IN_USE', status: 409 });
      expect(verbs()).toEqual(['begin', 'update', 'select', 'rollback']);
    });

    it('answers a unit already deactivated as stored, without looking at products', async () => {
      const { service, calls, verbs } = setUp({ select: [[unitRow(false)]] });

      const unit = await service.deactivate(BUSINESS, UNIT);

      expect(unit).toEqual({
        id: UNIT,
        name: 'Bottle',
        abbreviation: 'btl',
        isActive: false,
        createdAt: CREATED,
        updatedAt: UPDATED,
      });
      expect(verbs()).toEqual(['begin', 'update', 'select', 'commit']);
      expect(calls[2]?.text).toContain('from "units"');
      expect(calls[2]?.text).toContain('where ("units"."id" = $1 and "units"."business_id" = $2)');
      expect(calls[2]?.values).toEqual([UNIT, BUSINESS]);
    });

    it('answers E_NOT_FOUND for a unit outside the business', async () => {
      const { service, verbs } = setUp({});

      await expect(service.deactivate(BUSINESS, UNIT)).rejects.toMatchObject({
        code: 'E_NOT_FOUND',
      });
      expect(verbs()).toEqual(['begin', 'update', 'select', 'rollback']);
    });
  });

  describe('activate', () => {
    it('writes only a deactivated unit of the business, with no product check', async () => {
      const { service, calls, verbs } = setUp({ update: [[unitRow(true)]] });

      const unit = await service.activate(BUSINESS, UNIT);

      expect(unit).toMatchObject({ id: UNIT, isActive: true });
      expect(verbs()).toEqual(['update']);
      expect(calls[0]?.text).toContain(`where ((${SCOPED}) and "units"."is_active" = $5)`);
      expect(calls[0]?.values).toEqual([true, expect.any(String), UNIT, BUSINESS, false]);
    });

    it('answers a unit already active as stored, read back within the business', async () => {
      const { service, calls, verbs } = setUp({ select: [[unitRow(true)]] });

      const unit = await service.activate(BUSINESS, UNIT);

      expect(unit).toMatchObject({ id: UNIT, isActive: true });
      expect(verbs()).toEqual(['update', 'select']);
      expect(calls[1]?.text).toContain('where ("units"."id" = $1 and "units"."business_id" = $2)');
      expect(calls[1]?.values).toEqual([UNIT, BUSINESS]);
    });

    it('answers E_NOT_FOUND for a unit outside the business', async () => {
      const { service } = setUp({});

      await expect(service.activate(BUSINESS, UNIT)).rejects.toMatchObject({
        code: 'E_NOT_FOUND',
      });
    });
  });
});
