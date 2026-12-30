import type { PasswordHasher, TokenService } from '@nestjs/authentication';
import type pg from 'pg';
import { AppException } from '../common/errors/index.js';
import { createDatabase } from '../database/database.module.js';
import { UserAccessService } from './user-access.service.js';

const BUSINESS = '0190f1a2-7b3c-7d4e-8f50-123456789abd';
const OWNER = '0190f1a2-7b3c-7d4e-8f50-123456789ab1';
const STAFF = '0190f1a2-7b3c-7d4e-8f50-123456789ab3';
const CREATED = '2026-12-01T09:30:00.000Z';
const UPDATED = '2026-12-29T14:05:00.000Z';
const PAYLOAD = { password: 'temporary horse battery staple' };
const NEXT_VERSION = '"credentials_version" = "users"."credentials_version" + 1';

const staffRow = (isActive: boolean) => [
  STAFF,
  'bola@example.com',
  'Bola Ade',
  'staff',
  isActive,
  false,
  CREATED,
  UPDATED,
];

// The rows the Last Owner lock returns: [id, role, isActive].
const ownerLock = [OWNER, 'owner', true];
const staffLock = (isActive: boolean) => [STAFF, 'staff', isActive];

// Answers each statement with the next scripted rows and logs it, so the order can be checked.
function setUp(script: Record<string, unknown[][][]>) {
  const log: string[] = [];
  const query = vi.fn((config: { text: string }) => {
    const verb = config.text.split(' ')[0] ?? '';
    log.push(verb);
    return Promise.resolve({ rows: script[verb]?.shift() ?? [] });
  });
  const hash = vi.fn(() => {
    log.push('hash');
    return Promise.resolve('$scrypt$hash');
  });
  const revokeAll = vi.fn((userId: string) => {
    log.push(`revokeAll ${userId}`);
    return Promise.resolve();
  });
  const service = new UserAccessService(
    createDatabase({ query } as unknown as pg.Pool),
    { hash } as unknown as PasswordHasher,
    { revokeAll } as unknown as TokenService,
  );
  const updateText = () =>
    query.mock.calls.find(([config]) => config.text.startsWith('update'))?.[0].text;
  return { service, log, hash, revokeAll, updateText };
}

const failure = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);

describe('UserAccessService', () => {
  describe('deactivate', () => {
    it('locks the rows, changes the user, commits, and only then revokes their tokens', async () => {
      const { service, log } = setUp({
        select: [[ownerLock, staffLock(true)]],
        update: [[staffRow(false)]],
      });

      const user = await service.deactivate(BUSINESS, STAFF);

      expect(user).toEqual({
        id: STAFF,
        email: 'bola@example.com',
        fullName: 'Bola Ade',
        role: 'staff',
        isActive: false,
        passwordChangeRequired: false,
        createdAt: CREATED,
        updatedAt: UPDATED,
      });
      expect(log).toEqual(['begin', 'select', 'update', 'commit', `revokeAll ${STAFF}`]);
    });

    it('rolls back and revokes nothing when the user is the last active Owner', async () => {
      const { service, log, revokeAll } = setUp({ select: [[ownerLock]] });

      const error = await failure(service.deactivate(BUSINESS, OWNER));

      expect(error).toBeInstanceOf(AppException);
      expect(error).toMatchObject({ code: 'E_LAST_OWNER' });
      expect(log).toEqual(['begin', 'select', 'rollback']);
      expect(revokeAll).not.toHaveBeenCalled();
    });

    it('answers a user already deactivated as stored, and still revokes their tokens', async () => {
      const { service, log } = setUp({
        select: [[ownerLock, staffLock(false)], [staffRow(false)]],
      });

      const user = await service.deactivate(BUSINESS, STAFF);

      expect(user).toMatchObject({ id: STAFF, isActive: false, updatedAt: UPDATED });
      expect(log).toEqual(['begin', 'select', 'update', 'select', 'commit', `revokeAll ${STAFF}`]);
    });

    it('rolls back with E_NOT_FOUND for a user outside the business', async () => {
      const { service, log, revokeAll } = setUp({ select: [[ownerLock]] });

      const error = await failure(service.deactivate(BUSINESS, STAFF));

      expect(error).toMatchObject({ code: 'E_NOT_FOUND' });
      expect(log).toEqual(['begin', 'select', 'update', 'select', 'rollback']);
      expect(revokeAll).not.toHaveBeenCalled();
    });

    it('filters by the business and moves the credentials version on in the same statement', async () => {
      const { service, updateText } = setUp({
        select: [[ownerLock, staffLock(true)]],
        update: [[staffRow(false)]],
      });

      await service.deactivate(BUSINESS, STAFF);

      expect(updateText()).toContain(NEXT_VERSION);
      expect(updateText()).toContain(
        'where ("users"."id" = $3 and "users"."business_id" = $4 and "users"."is_active" = $5)',
      );
    });
  });

  describe('activate', () => {
    it('changes the user without a transaction, and keeps their tokens and credentials version', async () => {
      const { service, log, revokeAll, updateText } = setUp({ update: [[staffRow(true)]] });

      const user = await service.activate(BUSINESS, STAFF);

      expect(user).toMatchObject({ id: STAFF, isActive: true });
      expect(log).toEqual(['update']);
      expect(revokeAll).not.toHaveBeenCalled();
      expect(updateText()).not.toContain('credentials_version');
    });

    it('answers E_NOT_FOUND for a user outside the business', async () => {
      const { service } = setUp({});

      await expect(service.activate(BUSINESS, STAFF)).rejects.toMatchObject({
        code: 'E_NOT_FOUND',
      });
    });
  });

  describe('resetPassword', () => {
    it('hashes first, saves the hash with the next credentials version, and then revokes the tokens', async () => {
      const { service, log, updateText } = setUp({ update: [[[STAFF]]] });

      await service.resetPassword(BUSINESS, OWNER, STAFF, PAYLOAD);

      expect(log).toEqual(['hash', 'update', `revokeAll ${STAFF}`]);
      expect(updateText()).toContain(NEXT_VERSION);
    });

    it("refuses the caller's own account before hashing or writing anything", async () => {
      const { service, log, hash } = setUp({});

      const error = await failure(service.resetPassword(BUSINESS, OWNER, OWNER, PAYLOAD));

      expect(error).toBeInstanceOf(AppException);
      expect(error).toMatchObject({
        code: 'E_VALIDATION',
        status: 422,
        details: [
          { field: 'id', message: 'Must not be your own account. Use change password instead' },
        ],
      });
      expect(hash).not.toHaveBeenCalled();
      expect(log).toEqual([]);
    });

    it('answers E_NOT_FOUND and revokes nothing for a user outside the business', async () => {
      const { service, revokeAll } = setUp({});

      await expect(service.resetPassword(BUSINESS, OWNER, STAFF, PAYLOAD)).rejects.toMatchObject({
        code: 'E_NOT_FOUND',
      });
      expect(revokeAll).not.toHaveBeenCalled();
    });
  });
});
