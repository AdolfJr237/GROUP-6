import type { Transaction } from '../../src/database/database.types.js';

// Unreachable on purpose: the guard must refuse it before anything connects.
const DEV_DATABASE_URL = 'postgres://inventory:secret@127.0.0.1:1/inventory';

describe('createTestApp', () => {
  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it('refuses to start when the app database name does not end in _test', async () => {
    vi.stubEnv('DATABASE_URL', DEV_DATABASE_URL);
    vi.stubEnv('JWT_SECRET', 'unit-only-jwt-secret-that-is-at-least-32-characters');
    // AppModule reads the environment on first import, so the stub must come first.
    const { createTestApp } = await import('./test-app.js');

    await expect(createTestApp({} as Transaction)).rejects.toThrow(
      'Refusing to run database tests against "inventory"',
    );
  });
});
