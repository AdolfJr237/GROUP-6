import { users } from '../database/schema/index.js';
import type { User } from './index.js';

export const userColumns = {
  id: users.id,
  email: users.email,
  fullName: users.fullName,
  role: users.role,
  isActive: users.isActive,
  passwordChangeRequired: users.passwordChangeRequired,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
};

export interface UserRow extends Omit<User, 'createdAt' | 'updatedAt'> {
  createdAt: Date;
  updatedAt: Date;
}

export function toUser({ createdAt, updatedAt, ...user }: UserRow): User {
  return { ...user, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() };
}
