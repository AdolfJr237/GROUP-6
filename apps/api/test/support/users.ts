import { randomUUID } from 'node:crypto';
import { PasswordHasher } from '@nestjs/authentication';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { App } from 'supertest/types.js';
import type { UserRole } from '../../src/auth/index.js';
import type { Transaction } from '../../src/database/database.types.js';
import { users } from '../../src/database/schema/index.js';
import { TEST_PASSWORD } from './auth.js';

export interface AddUserInput {
  role: UserRole;
  email?: string;
  fullName?: string;
  password?: string;
  isActive?: boolean;
  passwordChangeRequired?: boolean;
}

export interface AddedUser {
  id: string;
  email: string;
  password: string;
}

// Inserts through the test transaction, hashed by the app's own hasher so login() works.
export async function addUser(
  app: INestApplication<App>,
  businessId: string,
  input: AddUserInput,
): Promise<AddedUser> {
  const email = input.email ?? `user-${randomUUID()}@example.com`;
  const password = input.password ?? TEST_PASSWORD;
  const passwordHash = await app.get(PasswordHasher).hash(password);
  const [user] = await app
    .get<Transaction>(getDrizzleToken())
    .insert(users)
    .values({
      businessId,
      email,
      fullName: input.fullName ?? 'Test User',
      passwordHash,
      role: input.role,
      isActive: input.isActive ?? true,
      passwordChangeRequired: input.passwordChangeRequired ?? false,
    })
    .returning({ id: users.id });
  if (!user) {
    throw new Error('Inserting the user returned no row');
  }
  return { id: user.id, email, password };
}
