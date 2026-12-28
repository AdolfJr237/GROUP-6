import { assertTestDatabaseUrl, databaseName, toTestDatabaseUrl } from './database-url.js';

const DEV_URL = 'postgres://inventory:secret@localhost:5432/inventory';

describe('toTestDatabaseUrl', () => {
  it('points the dev URL at the scratch database on the same server', () => {
    expect(toTestDatabaseUrl(DEV_URL)).toBe(
      'postgres://inventory:secret@localhost:5432/inventory_test',
    );
  });

  it('keeps query parameters', () => {
    expect(toTestDatabaseUrl(`${DEV_URL}?sslmode=disable`)).toBe(
      'postgres://inventory:secret@localhost:5432/inventory_test?sslmode=disable',
    );
  });

  it('leaves a URL that already names a test database alone', () => {
    const url = 'postgres://ci:ci@db:5432/ci_test';
    expect(toTestDatabaseUrl(url)).toBe(url);
  });

  it('fails when DATABASE_URL is missing or has no database name', () => {
    expect(() => toTestDatabaseUrl(undefined)).toThrow('DATABASE_URL is not set');
    expect(() => toTestDatabaseUrl('postgres://u:p@localhost:5432')).toThrow('no database name');
  });
});

describe('assertTestDatabaseUrl', () => {
  it('accepts a database whose name ends with _test', () => {
    const url = toTestDatabaseUrl(DEV_URL);
    expect(assertTestDatabaseUrl(url)).toBe(url);
    expect(databaseName(url)).toBe('inventory_test');
  });

  it('refuses the dev database and a missing URL', () => {
    expect(() => assertTestDatabaseUrl(DEV_URL)).toThrow('Refusing to run database tests');
    expect(() => assertTestDatabaseUrl(undefined)).toThrow('Refusing to run database tests');
  });
});
