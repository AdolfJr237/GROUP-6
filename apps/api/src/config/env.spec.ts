import { parseDuration, SESSION_ABSOLUTE_TTL, validateEnv } from './env.js';

const SECRET = 'a'.repeat(32);
const base = { DATABASE_URL: 'postgres://user:pass@localhost:5432/inventory', JWT_SECRET: SECRET };
const CORS_RULE =
  'Write each one as scheme://host[:port], in lowercase, without the default port, a path or a trailing slash, and with punycode for a unicode host';

function corsOrigin(NODE_ENV: string): { CORS_ORIGIN?: string } {
  return NODE_ENV === 'production' ? { CORS_ORIGIN: 'https://app.example.com' } : {};
}

describe('parseDuration', () => {
  it.each([
    ['30s', 30_000],
    ['15m', 900_000],
    ['1h', 3_600_000],
    ['7d', 604_800_000],
  ])('reads %s as %d milliseconds', (value, expected) => {
    expect(parseDuration(value)).toBe(expected);
  });

  it.each(['', '15', 'm', '0m', '015m', '1.5h', '-1h', '1w', '15 m', '15M', '900000'])(
    'rejects %j',
    (value) => {
      expect(parseDuration(value)).toBeUndefined();
    },
  );
});

describe('validateEnv', () => {
  describe('JWT_SECRET', () => {
    it.each(['development', 'test', 'production'])(
      'is required with NODE_ENV=%s and never has a default',
      (NODE_ENV) => {
        const { JWT_SECRET: _, ...withoutSecret } = { ...base, ...corsOrigin(NODE_ENV) };
        expect(() => validateEnv({ ...withoutSecret, NODE_ENV })).toThrow(
          'Missing required environment variables: JWT_SECRET',
        );
        expect(() => validateEnv({ ...withoutSecret, NODE_ENV, JWT_SECRET: '' })).toThrow(
          'Missing required environment variables: JWT_SECRET',
        );
      },
    );

    it('needs at least 32 characters and never repeats the value in the error', () => {
      const short = 'x'.repeat(31);
      expect(() => validateEnv({ ...base, JWT_SECRET: short })).toThrow(
        'JWT_SECRET must be at least 32 characters',
      );
      expect(() => validateEnv({ ...base, JWT_SECRET: short })).not.toThrow(short);
      expect(validateEnv({ ...base, JWT_SECRET: SECRET }).JWT_SECRET).toBe(SECRET);
    });
  });

  describe('token lifetimes', () => {
    it('default to 15 minutes for access tokens and 7 days for refresh tokens', () => {
      const env = validateEnv(base);
      expect(env.ACCESS_TOKEN_TTL).toBe(15 * 60_000);
      expect(env.REFRESH_TOKEN_TTL).toBe(7 * 86_400_000);
      expect(validateEnv({ ...base, ACCESS_TOKEN_TTL: '', REFRESH_TOKEN_TTL: '' })).toEqual(env);
    });

    it('read the package duration format', () => {
      const env = validateEnv({ ...base, ACCESS_TOKEN_TTL: '5m', REFRESH_TOKEN_TTL: '12h' });
      expect(env.ACCESS_TOKEN_TTL).toBe(300_000);
      expect(env.REFRESH_TOKEN_TTL).toBe(43_200_000);
    });

    it.each(['900', '15', '30s', '2d', 'soon'])('rejects ACCESS_TOKEN_TTL=%j', (value) => {
      expect(() => validateEnv({ ...base, ACCESS_TOKEN_TTL: value })).toThrow(
        'ACCESS_TOKEN_TTL must be a duration such as 15m, from 1m to 1d',
      );
    });

    it.each([
      ['a bare number', { REFRESH_TOKEN_TTL: '604800' }],
      ['more than the 30 day session', { REFRESH_TOKEN_TTL: '31d' }],
      ['more than the 30 day session in hours', { REFRESH_TOKEN_TTL: '721h' }],
      ['as short as the access token', { ACCESS_TOKEN_TTL: '1h', REFRESH_TOKEN_TTL: '60m' }],
    ])('rejects a refresh lifetime that is %s', (_label, values) => {
      expect(() => validateEnv({ ...base, ...values })).toThrow(
        'REFRESH_TOKEN_TTL must be a duration such as 7d, longer than ACCESS_TOKEN_TTL and at most 30d',
      );
    });

    it('accepts a refresh lifetime of exactly 30 days', () => {
      expect(validateEnv({ ...base, REFRESH_TOKEN_TTL: '30d' }).REFRESH_TOKEN_TTL).toBe(
        SESSION_ABSOLUTE_TTL,
      );
      expect(SESSION_ABSOLUTE_TTL).toBe(30 * 86_400_000);
    });
  });

  describe('CORS_ORIGIN', () => {
    it.each(['development', 'test'])('defaults to the dev web app with NODE_ENV=%s', (NODE_ENV) => {
      expect(validateEnv({ ...base, NODE_ENV }).CORS_ORIGIN).toEqual(['http://localhost:3000']);
    });

    it('is required in production, where the CSRF check trusts it', () => {
      expect(() => validateEnv({ ...base, NODE_ENV: 'production' })).toThrow(
        'Missing required environment variables: CORS_ORIGIN',
      );
      expect(() => validateEnv({ ...base, NODE_ENV: 'production', CORS_ORIGIN: '' })).toThrow(
        'Missing required environment variables: CORS_ORIGIN',
      );
      expect(
        validateEnv({ ...base, NODE_ENV: 'production', CORS_ORIGIN: 'https://app.example.com' })
          .CORS_ORIGIN,
      ).toEqual(['https://app.example.com']);
    });

    it('reads a comma separated list once, trimming the spaces around each origin', () => {
      const CORS_ORIGIN =
        ' http://localhost:3000 , https://app.example.com,https://admin.example.com:8443 ';
      expect(validateEnv({ ...base, CORS_ORIGIN }).CORS_ORIGIN).toEqual([
        'http://localhost:3000',
        'https://app.example.com',
        'https://admin.example.com:8443',
      ]);
    });

    it.each([
      ['http://localhost:3000,', 2],
      ['http://localhost:3000,,https://shop.example.org', 2],
      ['https://shop.example.org/', 1],
      ['https://shop.example.org/path', 1],
      ['https://Shop.example.org', 1],
      ['https://shop.example.org:443', 1],
      ['http://shop.example.org:80', 1],
      ['shop.example.org', 1],
      ['ftp://shop.example.org', 1],
      ['https://*.example.org', 1],
      ['https://user@shop.example.org', 1],
      ['https://bücher.example', 1],
      ['https://shop.example.org, https://admin.example.org/secret-path', 2],
    ])('rejects %j, naming entry %d by position only', (CORS_ORIGIN, position) => {
      let message = '';
      try {
        validateEnv({ ...base, CORS_ORIGIN });
      } catch (error) {
        message = (error as Error).message;
      }
      const bad = CORS_ORIGIN.split(',').map((origin) => origin.trim())[position - 1] ?? '';
      expect(message).toContain(`CORS_ORIGIN entry ${position} is not an origin.`);
      expect(message).toContain(CORS_RULE);
      if (bad !== '') expect(message).not.toContain(bad);
      expect(message).not.toContain('example.org');
    });

    it('accepts a unicode host written in punycode', () => {
      const CORS_ORIGIN = 'https://xn--bcher-kva.example';
      expect(validateEnv({ ...base, CORS_ORIGIN }).CORS_ORIGIN).toEqual([CORS_ORIGIN]);
    });

    it.each(['*', 'http://localhost:3000, *'])('rejects the wildcard in %j', (CORS_ORIGIN) => {
      expect(() => validateEnv({ ...base, CORS_ORIGIN })).toThrow(
        'CORS_ORIGIN must list explicit origins, never *, because cookies are sent',
      );
    });
  });

  describe('SWAGGER_ENABLED', () => {
    it.each([
      ['development', true],
      ['test', true],
      ['production', false],
    ])('defaults to %s => %s when unset or empty', (NODE_ENV, expected) => {
      const env = { ...base, ...corsOrigin(NODE_ENV), NODE_ENV };
      expect(validateEnv(env).SWAGGER_ENABLED).toBe(expected);
      expect(validateEnv({ ...env, SWAGGER_ENABLED: '' }).SWAGGER_ENABLED).toBe(expected);
    });

    it('can be turned on in production and off in development', () => {
      expect(
        validateEnv({
          ...base,
          ...corsOrigin('production'),
          NODE_ENV: 'production',
          SWAGGER_ENABLED: 'true',
        }).SWAGGER_ENABLED,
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

  describe('TRUST_PROXY_HOPS', () => {
    it('defaults to 0, trusting no proxy, when unset or empty', () => {
      expect(validateEnv(base).TRUST_PROXY_HOPS).toBe(0);
      expect(validateEnv({ ...base, TRUST_PROXY_HOPS: '' }).TRUST_PROXY_HOPS).toBe(0);
    });

    it.each([
      ['0', 0],
      ['1', 1],
      ['3', 3],
    ])('reads %j as %d hops', (TRUST_PROXY_HOPS, expected) => {
      expect(validateEnv({ ...base, TRUST_PROXY_HOPS }).TRUST_PROXY_HOPS).toBe(expected);
    });

    it.each(['4', '-1', '1.5', 'true', 'loopback', ' '])(
      'rejects %j at boot',
      (TRUST_PROXY_HOPS) => {
        expect(() => validateEnv({ ...base, TRUST_PROXY_HOPS })).toThrow(
          'TRUST_PROXY_HOPS must be a whole number from 0 to 3',
        );
      },
    );
  });
});
