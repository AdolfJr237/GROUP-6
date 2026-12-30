import type pg from 'pg';
import { AppException } from '../common/errors/index.js';
import { isUniqueViolation } from '../database/database-errors.js';
import { createDatabase } from '../database/database.module.js';
import { SuppliersService } from './suppliers.service.js';

const BUSINESS = '0190f1a2-7b3c-7d4e-8f50-123456789abd';
const SUPPLIER = '0190f1a2-7b3c-7d4e-8f50-123456789ac1';
const CREATED = '2026-12-30T09:30:00.000Z';
const UPDATED = '2026-12-30T10:15:00.000Z';
const NAME_INDEX = 'suppliers_business_id_name_unique';
const SCOPED = '"suppliers"."id" = $3 and "suppliers"."business_id" = $4';

const STORED = {
  id: SUPPLIER,
  name: 'Acme Foods',
  contactName: 'Ada Obi',
  phone: '+234 801 555 0100',
  email: 'orders@acme.example',
  address: '12 Marina Road, Lagos',
  leadTimeDays: 5,
  notes: 'Delivers on Mondays.',
  isActive: true,
  createdAt: CREATED,
  updatedAt: UPDATED,
};

const BODY = {
  name: STORED.name,
  contactName: STORED.contactName,
  phone: STORED.phone,
  email: STORED.email,
  address: STORED.address,
  leadTimeDays: STORED.leadTimeDays,
  notes: STORED.notes,
};

const supplierRow = (change: Partial<typeof STORED> = {}) => {
  const row = { ...STORED, ...change };
  return [
    row.id,
    row.name,
    row.contactName,
    row.phone,
    row.email,
    row.address,
    row.leadTimeDays,
    row.notes,
    row.isActive,
    row.createdAt,
    row.updatedAt,
  ];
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
  const service = new SuppliersService(createDatabase({ query } as unknown as pg.Pool));
  const verbs = () => calls.map(({ text }) => text.split(' ')[0]);
  return { service, calls, verbs };
}

const failure = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);

describe('SuppliersService', () => {
  describe('list', () => {
    it('filters by the business, escapes the search over three fields, and counts with the same filters', async () => {
      const { service, calls } = setUp({ select: [[supplierRow()], [{ count: '8' }]] });

      const page = await service.list(BUSINESS, {
        page: 2,
        limit: 5,
        isActive: true,
        search: '50%_x\\',
      });

      expect(page).toEqual({ data: [STORED], meta: { page: 2, limit: 5, total: 8 } });
      const filters =
        '("suppliers"."business_id" = $1 and "suppliers"."is_active" = $2 and ("suppliers"."name" ilike $3 or "suppliers"."contact_name" ilike $4 or "suppliers"."email" ilike $5))';
      const pattern = '%50\\%\\_x\\\\%';
      expect(calls[0]?.text).toContain(`where ${filters}`);
      expect(calls[0]?.text).toContain(
        'order by lower("suppliers"."name") asc, "suppliers"."id" asc limit $6 offset $7',
      );
      expect(calls[0]?.values).toEqual([BUSINESS, true, pattern, pattern, pattern, 5, 5]);
      expect(calls[1]?.text).toBe(`select count(*) as count from "suppliers" where ${filters};`);
      expect(calls[1]?.values).toEqual([BUSINESS, true, pattern, pattern, pattern]);
    });

    it('filters by the business alone when no filter is sent', async () => {
      const { service, calls } = setUp({ select: [[], [{ count: '7' }]] });

      const page = await service.list(BUSINESS, { page: 9, limit: 20 });

      expect(page).toEqual({ data: [], meta: { page: 9, limit: 20, total: 7 } });
      expect(calls[0]?.text).toContain(
        'where "suppliers"."business_id" = $1 order by lower("suppliers"."name") asc, "suppliers"."id" asc',
      );
      expect(calls[1]?.text).toBe(
        'select count(*) as count from "suppliers" where "suppliers"."business_id" = $1;',
      );
    });
  });

  describe('get', () => {
    it('reads the supplier of the business', async () => {
      const { service, calls } = setUp({ select: [[supplierRow({ isActive: false })]] });

      const supplier = await service.get(BUSINESS, SUPPLIER);

      expect(supplier).toEqual({ ...STORED, isActive: false });
      expect(calls[0]?.text).toContain(
        'where ("suppliers"."id" = $1 and "suppliers"."business_id" = $2)',
      );
      expect(calls[0]?.values).toEqual([SUPPLIER, BUSINESS]);
    });

    it('answers E_NOT_FOUND for a supplier outside the business', async () => {
      const { service } = setUp({});

      await expect(service.get(BUSINESS, SUPPLIER)).rejects.toMatchObject({
        code: 'E_NOT_FOUND',
      });
    });
  });

  describe('create', () => {
    it('inserts every field for the business with no read before the write', async () => {
      const { service, calls, verbs } = setUp({ insert: [[supplierRow()]] });

      const supplier = await service.create(BUSINESS, BODY);

      expect(supplier).toEqual(STORED);
      expect(verbs()).toEqual(['insert']);
      expect(calls[0]?.text).toContain(
        '("id", "business_id", "name", "contact_name", "phone", "email", "address", "lead_time_days", "notes", "is_active", "created_at", "updated_at") values (default, $1, $2, $3, $4, $5, $6, $7, $8, default, default, default)',
      );
      expect(calls[0]?.values).toEqual([
        BUSINESS,
        BODY.name,
        BODY.contactName,
        BODY.phone,
        BODY.email,
        BODY.address,
        BODY.leadTimeDays,
        BODY.notes,
      ]);
    });

    it('answers E_NAME_TAKEN when the name index refuses the row', async () => {
      const { service, verbs } = setUp({ insert: [uniqueViolation(NAME_INDEX)] });

      const error = await failure(service.create(BUSINESS, { ...BODY, name: 'acme foods' }));

      expect(error).toBeInstanceOf(AppException);
      expect(error).toMatchObject({ code: 'E_NAME_TAKEN', status: 409 });
      expect(verbs()).toEqual(['insert']);
    });

    it('passes on a failure from any other constraint', async () => {
      const { service } = setUp({ insert: [uniqueViolation('suppliers_pkey')] });

      const error = await failure(service.create(BUSINESS, BODY));

      expect(error).not.toBeInstanceOf(AppException);
      expect(isUniqueViolation(error, 'suppliers_pkey')).toBe(true);
    });
  });

  describe('update', () => {
    it('sets only the fields sent, "" included, scoped to the business in the same statement', async () => {
      const { service, calls, verbs } = setUp({
        update: [[supplierRow({ phone: '', leadTimeDays: 10 })]],
      });

      const supplier = await service.update(BUSINESS, SUPPLIER, { phone: '', leadTimeDays: 10 });

      expect(supplier).toEqual({ ...STORED, phone: '', leadTimeDays: 10 });
      expect(verbs()).toEqual(['update']);
      expect(calls[0]?.text).toContain(
        'set "phone" = $1, "lead_time_days" = $2, "updated_at" = $3 where ("suppliers"."id" = $4 and "suppliers"."business_id" = $5)',
      );
      expect(calls[0]?.values).toEqual(['', 10, expect.any(String), SUPPLIER, BUSINESS]);
    });

    it('answers E_NOT_FOUND for a supplier outside the business', async () => {
      const { service } = setUp({});

      await expect(
        service.update(BUSINESS, SUPPLIER, { notes: 'Closed on Sundays.' }),
      ).rejects.toMatchObject({ code: 'E_NOT_FOUND' });
    });

    it('answers E_NAME_TAKEN when the name index refuses the change', async () => {
      const { service, verbs } = setUp({ update: [uniqueViolation(NAME_INDEX)] });

      const error = await failure(service.update(BUSINESS, SUPPLIER, { name: 'Bolu Farms' }));

      expect(error).toMatchObject({ code: 'E_NAME_TAKEN', status: 409 });
      expect(verbs()).toEqual(['update']);
    });
  });

  describe.each([
    ['deactivate', false],
    ['activate', true],
  ] as const)('%s', (method, isActive) => {
    it('writes only a supplier of the business in the other state', async () => {
      const { service, calls, verbs } = setUp({ update: [[supplierRow({ isActive })]] });

      const supplier = await service[method](BUSINESS, SUPPLIER);

      expect(supplier).toMatchObject({ id: SUPPLIER, isActive });
      expect(verbs()).toEqual(['update']);
      expect(calls[0]?.text).toContain(`where ((${SCOPED}) and "suppliers"."is_active" = $5)`);
      expect(calls[0]?.values).toEqual([
        isActive,
        expect.any(String),
        SUPPLIER,
        BUSINESS,
        !isActive,
      ]);
    });

    it('answers a supplier already in that state as stored, read back within the business', async () => {
      const { service, calls, verbs } = setUp({ select: [[supplierRow({ isActive })]] });

      const supplier = await service[method](BUSINESS, SUPPLIER);

      expect(supplier).toEqual({ ...STORED, isActive });
      expect(verbs()).toEqual(['update', 'select']);
      expect(calls[1]?.text).toContain(
        'where ("suppliers"."id" = $1 and "suppliers"."business_id" = $2)',
      );
      expect(calls[1]?.values).toEqual([SUPPLIER, BUSINESS]);
    });

    it('answers E_NOT_FOUND for a supplier outside the business', async () => {
      const { service } = setUp({});

      await expect(service[method](BUSINESS, SUPPLIER)).rejects.toMatchObject({
        code: 'E_NOT_FOUND',
      });
    });
  });
});
