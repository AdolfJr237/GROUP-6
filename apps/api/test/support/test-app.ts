import type { INestApplication, ModuleMetadata } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import type { Env } from '../../src/config/env.js';
import type { Transaction } from '../../src/database/database.types.js';
import { assertTestDatabaseUrl } from './database-url.js';
import { TestDatabase } from './test-database.js';

export type TestAppMetadata = Pick<ModuleMetadata, 'imports' | 'providers'>;

export interface TestContext {
  readonly app: INestApplication<App>;
  readonly db: Transaction;
}

export async function createTestApp(
  db: Transaction,
  metadata: TestAppMetadata = {},
): Promise<INestApplication<App>> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule, ...(metadata.imports ?? [])],
    providers: metadata.providers ?? [],
  })
    .overrideProvider(getDrizzleToken())
    .useValue(db)
    .compile();

  const config = moduleRef.get<ConfigService<Env, true>>(ConfigService);
  try {
    assertTestDatabaseUrl(config.get('DATABASE_URL', { infer: true }));
  } catch (error) {
    await moduleRef.close();
    throw error;
  }

  const app: INestApplication<App> = moduleRef.createNestApplication();
  app.setGlobalPrefix('api');
  await app.init();
  return app;
}

export function useTestApp(metadata: TestAppMetadata = {}): TestContext {
  const database = new TestDatabase();
  let current: TestContext | undefined;

  beforeEach(async () => {
    const db = await database.begin();
    try {
      current = { app: await createTestApp(db, metadata), db };
    } catch (error) {
      await database.rollback();
      throw error;
    }
  });

  afterEach(async () => {
    try {
      await current?.app.close();
    } finally {
      current = undefined;
      await database.rollback();
    }
  });

  afterAll(async () => {
    await database.close();
  });

  const active = (): TestContext => {
    if (!current) throw new Error('The test app is only available inside a test');
    return current;
  };
  return {
    get app() {
      return active().app;
    },
    get db() {
      return active().db;
    },
  };
}
