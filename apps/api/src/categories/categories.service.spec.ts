import type pg from 'pg';
import { AppException } from '../common/errors/index.js';
import { isUniqueViolation } from '../database/database-errors.js';
import { createDatabase } from '../database/database.module.js';
import { CategoriesService } from './categories.service.js';

const BUSINESS = '0190f1a2-7b3c-7d4e-8f50-123456789abd';
const CATEGORY = '0190f1a2-7b3c-7d4e-8f50-123456789ac5';
const CREATED = '2026-12-30T09:30:00.000Z';
const UPDATED = '2026-12-30T10:15:00.000Z';
const NAME_INDEX = 'categories_business_id_name_unique';
const SCOPED = '"categories"."id" = $3 and "categories"."business_id" = $4';

const STORED = {
  id: CATEGORY,
  name: 'Beverages',
  isActive: true,
  createdAt: CREATED,
  updatedAt: UPDATED,
};

const categoryRow = (change: Partial<typeof STORED> = {}) => {
  const row = { ...STORED, ...change };
  return [row.id, row.name, row.isActive, row.createdAt, row.updatedAt];
};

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
  const service = new CategoriesService(createDatabase({ query } as unknown as pg.Pool));
  const verbs = () => calls.map(({ text }) => text.split(' ')[0]);
  return { service, calls, verbs };
}

const failure = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);

describe('CategoriesService', () => {
  describe('list', () => {
    it('filters by the business, escapes the search, and counts with the same filters', async () => {
      const { service, calls } = setUp({ select: [[categoryRow()], [{ count: '8' }]] });

      const page = await service.list(BUSINESS, {
        page: 2,
        limit: 5,
        isActive: true,
        search: '50%_x\\',
      });

      expect(page).toEqual({ data: [STORED], meta: { page: 2, limit: 5, total: 8 } });
      const filters =
        '("categories"."business_id" = $1 and "categories"."is_active" = $2 and "categories"."name" ilike $3)';
      const pattern = '%50\\%\\_x\\\\%';
      expect(calls[0]?.text).toContain(`where ${filters}`);
      expect(calls[0]?.text).toContain(
        'order by lower("categories"."name") asc, "categories"."id" asc limit $4 offset $5',
      );
      expect(calls[0]?.values).toEqual([BUSINESS, true, pattern, 5, 5]);
      expect(calls[1]?.text).toBe(`select count(*) as count from "categories" where ${filters};`);
      expect(calls[1]?.values).toEqual([BUSINESS, true, pattern]);
    });

    it('filters by the business alone when no filter is sent', async () => {
      const { service, calls } = setUp({ select: [[], [{ count: '7' }]] });

      const page = await service.list(BUSINESS, { page: 9, limit: 20 });

      expect(page).toEqual({ data: [], meta: { page: 9, limit: 20, total: 7 } });
      expect(calls[1]?.text).toBe(
        'select count(*) as count from "categories" where "categories"."business_id" = $1;',
      );
    });
  });

  describe('get', () => {
    it('reads the category of the business', async () => {
      const { service, calls } = setUp({ select: [[categoryRow({ isActive: false })]] });

      const category = await service.get(BUSINESS, CATEGORY);

      expect(category).toEqual({ ...STORED, isActive: false });
      expect(calls[0]?.text).toContain(
        'where ("categories"."id" = $1 and "categories"."business_id" = $2)',
      );
      expect(calls[0]?.values).toEqual([CATEGORY, BUSINESS]);
    });

    it('answers E_NOT_FOUND for a category outside the business', async () => {
      const { service } = setUp({});

      await expect(service.get(BUSINESS, CATEGORY)).rejects.toMatchObject({
        code: 'E_NOT_FOUND',
      });
    });
  });

  describe('create', () => {
    it('inserts the category for the business with no read before the write', async () => {
      const { service, calls, verbs } = setUp({ insert: [[categoryRow()]] });

      const category = await service.create(BUSINESS, { name: 'Beverages' });

      expect(category).toEqual(STORED);
      expect(verbs()).toEqual(['insert']);
      expect(calls[0]?.values).toEqual([BUSINESS, 'Beverages']);
    });

    it('answers E_NAME_TAKEN when the name index refuses the row', async () => {
      const { service, verbs } = setUp({ insert: [uniqueViolation(NAME_INDEX)] });

      const error = await failure(service.create(BUSINESS, { name: 'beverages' }));

      expect(error).toBeInstanceOf(AppException);
      expect(error).toMatchObject({ code: 'E_NAME_TAKEN', status: 409 });
      expect(verbs()).toEqual(['insert']);
    });

    it('passes on a failure from any other constraint', async () => {
      const { service } = setUp({ insert: [uniqueViolation('categories_pkey')] });

      const error = await failure(service.create(BUSINESS, { name: 'Beverages' }));

      expect(error).not.toBeInstanceOf(AppException);
      expect(isUniqueViolation(error, 'categories_pkey')).toBe(true);
    });
  });

  describe('update', () => {
    it('sets the name, scoped to the business in the same statement', async () => {
      const { service, calls, verbs } = setUp({
        update: [[categoryRow({ name: 'Soft drinks' })]],
      });

      const category = await service.update(BUSINESS, CATEGORY, { name: 'Soft drinks' });

      expect(category).toEqual({ ...STORED, name: 'Soft drinks' });
      expect(verbs()).toEqual(['update']);
      expect(calls[0]?.text).toContain(`set "name" = $1, "updated_at" = $2 where (${SCOPED})`);
      expect(calls[0]?.values).toEqual(['Soft drinks', expect.any(String), CATEGORY, BUSINESS]);
    });

    it('answers E_NOT_FOUND for a category outside the business', async () => {
      const { service } = setUp({});

      await expect(service.update(BUSINESS, CATEGORY, { name: 'Snacks' })).rejects.toMatchObject({
        code: 'E_NOT_FOUND',
      });
    });

    it('answers E_NAME_TAKEN when the name index refuses the change', async () => {
      const { service, verbs } = setUp({ update: [uniqueViolation(NAME_INDEX)] });

      const error = await failure(service.update(BUSINESS, CATEGORY, { name: 'Snacks' }));

      expect(error).toMatchObject({ code: 'E_NAME_TAKEN', status: 409 });
      expect(verbs()).toEqual(['update']);
    });
  });

  describe('deactivate', () => {
    it('deactivates an active category of the business, then finds no product in it, in one transaction', async () => {
      const { service, calls, verbs } = setUp({
        update: [[categoryRow({ isActive: false })]],
        select: [[]],
      });

      const category = await service.deactivate(BUSINESS, CATEGORY);

      expect(category).toEqual({ ...STORED, isActive: false });
      expect(verbs()).toEqual(['begin', 'update', 'select', 'commit']);
      expect(calls[1]?.text).toContain(`where ((${SCOPED}) and "categories"."is_active" = $5)`);
      expect(calls[1]?.values).toEqual([false, expect.any(String), CATEGORY, BUSINESS, true]);
      expect(calls[2]?.text).toContain('from "products"');
      expect(calls[2]?.text).toContain(
        'where ("products"."business_id" = $1 and "products"."category_id" = $2) limit $3',
      );
      expect(calls[2]?.values).toEqual([BUSINESS, CATEGORY, 1]);
    });

    it('answers E_IN_USE and rolls the change back when a product is in the category', async () => {
      const { service, verbs } = setUp({
        update: [[categoryRow({ isActive: false })]],
        select: [[[1]]],
      });

      const error = await failure(service.deactivate(BUSINESS, CATEGORY));

      expect(error).toBeInstanceOf(AppException);
      expect(error).toMatchObject({ code: 'E_IN_USE', status: 409 });
      expect(verbs()).toEqual(['begin', 'update', 'select', 'rollback']);
    });

    it('answers a category already deactivated as stored, without looking at products', async () => {
      const { service, calls, verbs } = setUp({ select: [[categoryRow({ isActive: false })]] });

      const category = await service.deactivate(BUSINESS, CATEGORY);

      expect(category).toEqual({ ...STORED, isActive: false });
      expect(verbs()).toEqual(['begin', 'update', 'select', 'commit']);
      expect(calls[2]?.text).toContain('from "categories"');
      expect(calls[2]?.text).toContain(
        'where ("categories"."id" = $1 and "categories"."business_id" = $2)',
      );
      expect(calls[2]?.values).toEqual([CATEGORY, BUSINESS]);
    });

    it('answers E_NOT_FOUND for a category outside the business', async () => {
      const { service, verbs } = setUp({});

      await expect(service.deactivate(BUSINESS, CATEGORY)).rejects.toMatchObject({
        code: 'E_NOT_FOUND',
      });
      expect(verbs()).toEqual(['begin', 'update', 'select', 'rollback']);
    });
  });

  describe('activate', () => {
    it('writes only a deactivated category of the business, with no product check', async () => {
      const { service, calls, verbs } = setUp({ update: [[categoryRow()]] });

      const category = await service.activate(BUSINESS, CATEGORY);

      expect(category).toEqual(STORED);
      expect(verbs()).toEqual(['update']);
      expect(calls[0]?.text).toContain(`where ((${SCOPED}) and "categories"."is_active" = $5)`);
      expect(calls[0]?.values).toEqual([true, expect.any(String), CATEGORY, BUSINESS, false]);
    });

    it('answers a category already active as stored, read back within the business', async () => {
      const { service, calls, verbs } = setUp({ select: [[categoryRow()]] });

      const category = await service.activate(BUSINESS, CATEGORY);

      expect(category).toEqual(STORED);
      expect(verbs()).toEqual(['update', 'select']);
      expect(calls[1]?.text).toContain(
        'where ("categories"."id" = $1 and "categories"."business_id" = $2)',
      );
      expect(calls[1]?.values).toEqual([CATEGORY, BUSINESS]);
    });

    it('answers E_NOT_FOUND for a category outside the business', async () => {
      const { service } = setUp({});

      await expect(service.activate(BUSINESS, CATEGORY)).rejects.toMatchObject({
        code: 'E_NOT_FOUND',
      });
    });
  });
});
