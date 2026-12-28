import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import { toTestDatabaseUrl } from './test/support/database-url.js';

const { DATABASE_URL } = loadEnv('test', import.meta.dirname, '');

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Files share one scratch database, so parallel files would block on each other's locks.
    fileParallelism: false,
    // e2e tests run on <database>_test on the same server, never on dev data.
    env: { NODE_ENV: 'test', DATABASE_URL: toTestDatabaseUrl(DATABASE_URL) },
    globalSetup: ['./test/support/global-setup.ts'],
  },
});
