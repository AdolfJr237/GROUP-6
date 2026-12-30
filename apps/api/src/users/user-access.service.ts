import { Injectable } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, sql } from 'drizzle-orm';
import { AppException } from '../common/errors/index.js';
import type { Database } from '../database/database.types.js';
import { users } from '../database/schema/index.js';
import type { ResetPasswordBody, User } from './index.js';
import { assertOtherActiveOwner } from './last-owner.js';
import { toUser, type UserRow, userColumns } from './user-row.js';

const OWN_ACCOUNT = {
  field: 'id',
  message: 'Must not be your own account. Use change password instead',
};

const nextCredentialsVersion = sql`${users.credentialsVersion} + 1`;

@Injectable()
export class UserAccessService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokens: TokenService,
  ) {}

  async deactivate(businessId: string, userId: string): Promise<User> {
    const user = await this.db.transaction(async (tx) => {
      // Always first, so the target is locked in id order with the Owners before anything else.
      await assertOtherActiveOwner(tx, businessId, userId);
      const [changed] = await tx
        .update(users)
        .set({ isActive: false, credentialsVersion: nextCredentialsVersion })
        .where(this.scoped(businessId, userId, true))
        .returning(userColumns);
      return changed ?? (await this.find(tx, businessId, userId));
    });
    await this.tokens.revokeAll(userId);
    return toUser(user);
  }

  async activate(businessId: string, userId: string): Promise<User> {
    const [changed] = await this.db
      .update(users)
      .set({ isActive: true })
      .where(this.scoped(businessId, userId, false))
      .returning(userColumns);
    return toUser(changed ?? (await this.find(this.db, businessId, userId)));
  }

  async resetPassword(
    businessId: string,
    callerId: string,
    userId: string,
    payload: ResetPasswordBody,
  ): Promise<void> {
    if (userId === callerId) {
      throw new AppException('E_VALIDATION', { details: [OWN_ACCOUNT] });
    }
    const passwordHash = await this.passwordHasher.hash(payload.password);
    const changed = await this.db
      .update(users)
      .set({
        passwordHash,
        passwordChangeRequired: true,
        credentialsVersion: nextCredentialsVersion,
      })
      .where(this.scoped(businessId, userId))
      .returning({ id: users.id });
    if (changed.length === 0) {
      throw new AppException('E_NOT_FOUND');
    }
    await this.tokens.revokeAll(userId);
  }

  private scoped(businessId: string, userId: string, isActive?: boolean) {
    return and(
      eq(users.id, userId),
      eq(users.businessId, businessId),
      isActive === undefined ? undefined : eq(users.isActive, isActive),
    );
  }

  private async find(
    db: Pick<Database, 'select'>,
    businessId: string,
    userId: string,
  ): Promise<UserRow> {
    const [found] = await db.select(userColumns).from(users).where(this.scoped(businessId, userId));
    if (!found) {
      throw new AppException('E_NOT_FOUND');
    }
    return found;
  }
}
