import { sql } from 'drizzle-orm';
import { boolean, check, index, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { businesses } from './businesses.js';
import { primaryId, timestamps } from './columns.js';

export const USER_ROLES = ['owner', 'manager', 'staff'] as const;

export const userRole = pgEnum('user_role', USER_ROLES);

export const users = pgTable(
  'users',
  {
    id: primaryId(),
    businessId: uuid()
      .notNull()
      .references(() => businesses.id),
    email: text().notNull().unique(),
    fullName: text().notNull(),
    passwordHash: text().notNull(),
    role: userRole().notNull(),
    isActive: boolean().notNull().default(true),
    ...timestamps,
  },
  (table) => [
    index().on(table.businessId),
    check('users_email_normalized', sql`email = lower(btrim(email))`),
  ],
);
