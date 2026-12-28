import { validateEnv } from './env.js';

const base = { DATABASE_URL: 'postgres://user:pass@localhost:5432/inventory' };

describe('validateEnv', () => {
  describe('SWAGGER_ENABLED', () => {
    it.each([
      ['development', true],
      ['test', true],
      ['production', false],
    ])('defaults to %s => %s when unset or empty', (NODE_ENV, expected) => {
      expect(validateEnv({ ...base, NODE_ENV }).SWAGGER_ENABLED).toBe(expected);
      expect(validateEnv({ ...base, NODE_ENV, SWAGGER_ENABLED: '' }).SWAGGER_ENABLED).toBe(
        expected,
      );
    });

    it('can be turned on in production and off in development', () => {
      expect(
        validateEnv({ ...base, NODE_ENV: 'production', SWAGGER_ENABLED: 'true' }).SWAGGER_ENABLED,
      ).toBe(true);
      expect(
        validateEnv({ ...base, NODE_ENV: 'development', SWAGGER_ENABLED: 'false' }).SWAGGER_ENABLED,
      ).toBe(false);
    });

    it.each(['yes', '1', 'TRUE', 'off'])('rejects %j at boot', (SWAGGER_ENABLED) => {
      expect(() => validateEnv({ ...base, SWAGGER_ENABLED })).toThrow(
        'SWAGGER_ENABLED must be true or false',
      );
    });
  });
});
