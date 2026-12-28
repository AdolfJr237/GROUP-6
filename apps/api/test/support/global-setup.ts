import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { assertTestDatabaseUrl, databaseName, withDatabaseName } from './database-url.js';

export default async function setup(project: TestProject): Promise<void> {
  const url = assertTestDatabaseUrl(project.config.env.DATABASE_URL);
  await createDatabaseIfMissing(url);
  await applyMigrations(url, resolve(project.config.root, 'drizzle'));
}

async function createDatabaseIfMissing(url: string): Promise<void> {
  const name = databaseName(url);
  const client = new pg.Client({
    connectionString: withDatabaseName(url, 'postgres'),
    connectionTimeoutMillis: 5_000,
  });
  await client.connect();
  try {
    const existing = await client.query('select 1 from pg_database where datname = $1', [name]);
    if (existing.rowCount === 0) {
      await client.query(`create database ${client.escapeIdentifier(name)}`);
    }
  } finally {
    await client.end();
  }
}

async function applyMigrations(url: string, migrationsFolder: string): Promise<void> {
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    await migrate(drizzle({ client: pool }), { migrationsFolder });
  } finally {
    await pool.end();
  }
}
