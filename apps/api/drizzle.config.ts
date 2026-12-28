import { defineConfig } from 'drizzle-kit';

// drizzle-kit loads .env from the folder it runs in; variables already set win.
const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error('DATABASE_URL is not set. Run from apps/api with a .env file, or export it.');
}

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/database/schema/index.ts',
  out: './drizzle',
  // Must match createDatabase() in src/database/database.module.ts.
  casing: 'snake_case',
  dbCredentials: { url },
});
