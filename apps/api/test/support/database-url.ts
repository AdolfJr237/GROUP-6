const TEST_SUFFIX = '_test';

export function databaseName(databaseUrl: string): string {
  return decodeURIComponent(new URL(databaseUrl).pathname.slice(1));
}

export function withDatabaseName(databaseUrl: string, name: string): string {
  const url = new URL(databaseUrl);
  url.pathname = `/${encodeURIComponent(name)}`;
  return url.toString();
}

export function toTestDatabaseUrl(databaseUrl: string | undefined): string {
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not set. Copy apps/api/.env.example to apps/api/.env.');
  }
  const name = databaseName(databaseUrl);
  if (!name) {
    throw new Error('DATABASE_URL has no database name');
  }
  return name.endsWith(TEST_SUFFIX)
    ? databaseUrl
    : withDatabaseName(databaseUrl, `${name}${TEST_SUFFIX}`);
}

export function assertTestDatabaseUrl(databaseUrl: string | undefined): string {
  const name = databaseUrl ? databaseName(databaseUrl) : '';
  if (!databaseUrl || !name.endsWith(TEST_SUFFIX)) {
    throw new Error(
      `Refusing to run database tests against "${name}": the name must end with ${TEST_SUFFIX}`,
    );
  }
  return databaseUrl;
}
