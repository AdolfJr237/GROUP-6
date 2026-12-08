import { createPool } from './database.module.js';

describe('createPool', () => {
  it('logs idle client errors instead of crashing the process', async () => {
    const logger = { error: vi.fn() };
    const pool = createPool('postgres://user:pass@127.0.0.1:1/none', logger as never);

    // An 'error' event with no listener would throw here.
    expect(() => pool.emit('error', new Error('terminating connection'))).not.toThrow();
    expect(logger.error).toHaveBeenCalledWith(
      'Idle database client error: terminating connection',
    );

    await pool.end();
  });

  it('sets connection and query timeouts', async () => {
    const pool = createPool('postgres://user:pass@127.0.0.1:1/none');
    expect(pool.options.connectionTimeoutMillis).toBe(5_000);
    expect((pool.options as { query_timeout?: number }).query_timeout).toBe(10_000);
    await pool.end();
  });
});
