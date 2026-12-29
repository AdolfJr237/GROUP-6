import { boolean, index, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

// user_id is text because the @nestjs/authentication store contract tests use ids that are not UUIDs.
export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: text().primaryKey(),
    familyId: text().notNull(),
    userId: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    familyExpiresAt: timestamp({ withTimezone: true }).notNull(),
    usedAt: timestamp({ withTimezone: true }),
    revoked: boolean().notNull().default(false),
    claims: jsonb().$type<Record<string, unknown>>(),
  },
  (table) => [
    index().on(table.familyId),
    index().on(table.userId),
    index().on(table.familyExpiresAt),
  ],
);
