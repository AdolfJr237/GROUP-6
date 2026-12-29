// Validates process.env once at boot so a bad config fails fast instead of
// surfacing later as a confusing runtime error.
export interface Env {
  NODE_ENV: 'development' | 'production' | 'test';
  PORT: number;
  DATABASE_URL: string;
  CORS_ORIGIN: string[];
  SMTP_HOST: string;
  SMTP_PORT: number;
  SMTP_FROM: string;
  SWAGGER_ENABLED: boolean;
  JWT_SECRET: string;
  ACCESS_TOKEN_TTL: number;
  REFRESH_TOKEN_TTL: number;
  TRUST_PROXY_HOPS: number;
}

export const MIN_JWT_SECRET_LENGTH = 32;
export const MAX_TRUST_PROXY_HOPS = 3;

const DURATION = /^([1-9]\d*)(s|m|h|d)$/;
const UNIT_MS = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const;
const MINUTE = UNIT_MS.m;
const DAY = UNIT_MS.d;
const MAX_ACCESS_TOKEN_TTL = DAY;
export const SESSION_ABSOLUTE_TTL = 30 * DAY;
const ORIGIN = /^https?:\/\/[^/?#\s*]+$/;

export function parseDuration(value: string): number | undefined {
  const match = DURATION.exec(value);
  if (!match?.[1] || !match[2]) return undefined;
  return Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS];
}

// Exactly as a browser sends Origin, because CORS and the CSRF check compare it as a string.
function isOrigin(value: string): boolean {
  if (!ORIGIN.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return `${url.protocol}//${url.host}` === value;
}

export function validateEnv(raw: Record<string, unknown>): Env {
  const missing: string[] = [];
  const str = (key: string, fallback?: string): string => {
    const value = raw[key];
    if (typeof value === 'string' && value.length > 0) return value;
    if (fallback !== undefined) return fallback;
    missing.push(key);
    return '';
  };

  const nodeEnv = str('NODE_ENV', 'development') as Env['NODE_ENV'];
  const swaggerEnabled = str('SWAGGER_ENABLED', nodeEnv === 'production' ? 'false' : 'true');
  const accessTokenTtl = str('ACCESS_TOKEN_TTL', '15m');
  const refreshTokenTtl = str('REFRESH_TOKEN_TTL', '7d');
  const trustProxyHops = str('TRUST_PROXY_HOPS', '0');

  const env: Env = {
    NODE_ENV: nodeEnv,
    PORT: Number(str('PORT', '4000')),
    DATABASE_URL: str('DATABASE_URL'),
    CORS_ORIGIN: str('CORS_ORIGIN', nodeEnv === 'production' ? undefined : 'http://localhost:3000')
      .split(',')
      .map((origin) => origin.trim()),
    SMTP_HOST: str('SMTP_HOST', 'localhost'),
    SMTP_PORT: Number(str('SMTP_PORT', '1025')),
    SMTP_FROM: str('SMTP_FROM', 'Inventory <no-reply@inventory.local>'),
    SWAGGER_ENABLED: swaggerEnabled === 'true',
    JWT_SECRET: str('JWT_SECRET'),
    ACCESS_TOKEN_TTL: parseDuration(accessTokenTtl) ?? Number.NaN,
    REFRESH_TOKEN_TTL: parseDuration(refreshTokenTtl) ?? Number.NaN,
    TRUST_PROXY_HOPS: /^\d$/.test(trustProxyHops) ? Number(trustProxyHops) : Number.NaN,
  };

  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }
  if (!['development', 'production', 'test'].includes(env.NODE_ENV)) {
    throw new Error(`NODE_ENV must be development, production or test`);
  }
  if (!Number.isInteger(env.PORT) || !Number.isInteger(env.SMTP_PORT)) {
    throw new Error('PORT and SMTP_PORT must be integers');
  }
  if (swaggerEnabled !== 'true' && swaggerEnabled !== 'false') {
    throw new Error('SWAGGER_ENABLED must be true or false');
  }
  if (env.CORS_ORIGIN.includes('*')) {
    throw new Error('CORS_ORIGIN must list explicit origins, never *, because cookies are sent');
  }
  const badOrigin = env.CORS_ORIGIN.findIndex((origin) => !isOrigin(origin));
  if (badOrigin !== -1) {
    throw new Error(
      `CORS_ORIGIN entry ${badOrigin + 1} is not an origin. Write each one as scheme://host[:port], ` +
        'in lowercase, without the default port, a path or a trailing slash, and with punycode ' +
        'for a unicode host, such as https://app.example.com. Separate them with commas.',
    );
  }
  if (
    !Number.isInteger(env.TRUST_PROXY_HOPS) ||
    env.TRUST_PROXY_HOPS < 0 ||
    env.TRUST_PROXY_HOPS > MAX_TRUST_PROXY_HOPS
  ) {
    throw new Error(`TRUST_PROXY_HOPS must be a whole number from 0 to ${MAX_TRUST_PROXY_HOPS}`);
  }
  if (env.JWT_SECRET.length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(
      `JWT_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters. Generate one with: openssl rand -base64 48`,
    );
  }
  if (!(env.ACCESS_TOKEN_TTL >= MINUTE && env.ACCESS_TOKEN_TTL <= MAX_ACCESS_TOKEN_TTL)) {
    throw new Error('ACCESS_TOKEN_TTL must be a duration such as 15m, from 1m to 1d');
  }
  if (!(
    env.REFRESH_TOKEN_TTL > env.ACCESS_TOKEN_TTL && env.REFRESH_TOKEN_TTL <= SESSION_ABSOLUTE_TTL
  )) {
    throw new Error(
      'REFRESH_TOKEN_TTL must be a duration such as 7d, longer than ACCESS_TOKEN_TTL and at most 30d',
    );
  }
  return env;
}
