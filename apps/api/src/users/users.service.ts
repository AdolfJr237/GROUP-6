import { Injectable } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, ilike, or, sql } from 'drizzle-orm';
import { AppException } from '../common/errors/index.js';
import { type Paginated, pageOffset, toPaginated } from '../common/pagination/index.js';
import { isUniqueViolation } from '../database/database-errors.js';
import type { Database } from '../database/database.types.js';
import { escapeLike } from '../database/escape-like.js';
import { users } from '../database/schema/index.js';
import type { CreateUserBody, ListUsersQuery, UpdateUserBody, User } from './index.js';
import { assertOtherActiveOwner } from './last-owner.js';
import { toUser, userColumns } from './user-row.js';

const USERS_EMAIL_UNIQUE = 'users_email_unique';

@Injectable()
export class UsersService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  async list(businessId: string, payload: ListUsersQuery): Promise<Paginated<User>> {
    const pattern = payload.search === undefined ? undefined : `%${escapeLike(payload.search)}%`;
    const where = and(
      eq(users.businessId, businessId),
      payload.role === undefined ? undefined : eq(users.role, payload.role),
      payload.isActive === undefined ? undefined : eq(users.isActive, payload.isActive),
      pattern === undefined
        ? undefined
        : or(ilike(users.fullName, pattern), ilike(users.email, pattern)),
    );
    const rows = await this.db
      .select(userColumns)
      .from(users)
      .where(where)
      .orderBy(asc(sql`lower(${users.fullName})`), asc(users.id))
      .limit(payload.limit)
      .offset(pageOffset(payload));
    const total = await this.db.$count(users, where);
    return toPaginated(rows.map(toUser), total, payload);
  }

  async create(businessId: string, payload: CreateUserBody): Promise<User> {
    const passwordHash = await this.passwordHasher.hash(payload.password);
    try {
      const [user] = await this.db
        .insert(users)
        .values({
          businessId,
          email: payload.email,
          fullName: payload.fullName,
          role: payload.role,
          passwordHash,
          passwordChangeRequired: true,
        })
        .returning(userColumns);
      if (!user) {
        throw new Error('Inserting the user returned no row');
      }
      return toUser(user);
    } catch (error) {
      if (isUniqueViolation(error, USERS_EMAIL_UNIQUE)) {
        throw new AppException('E_EMAIL_TAKEN');
      }
      throw error;
    }
  }

  async get(businessId: string, id: string): Promise<User> {
    const [user] = await this.db
      .select(userColumns)
      .from(users)
      .where(and(eq(users.id, id), eq(users.businessId, businessId)));
    if (!user) {
      throw new AppException('E_NOT_FOUND');
    }
    return toUser(user);
  }

  async update(businessId: string, id: string, payload: UpdateUserBody): Promise<User> {
    return this.db.transaction(async (tx) => {
      // Checked before the user's row is touched, so every caller locks the owner rows first.
      if (payload.role !== undefined && payload.role !== 'owner') {
        await assertOtherActiveOwner(tx, businessId, id);
      }
      const [user] = await tx
        .update(users)
        .set({ fullName: payload.fullName, role: payload.role })
        .where(and(eq(users.id, id), eq(users.businessId, businessId)))
        .returning(userColumns);
      if (!user) {
        throw new AppException('E_NOT_FOUND');
      }
      return toUser(user);
    });
  }
}
