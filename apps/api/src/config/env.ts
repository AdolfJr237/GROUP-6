// Validates process.env once at boot so a bad config fails fast instead of
// surfacing later as a confusing runtime error.
export interface Env {
  NODE_ENV: 'development' | 'production' | 'test';
  PORT: number;
  DATABASE_URL: string;
  CORS_ORIGIN: string;
  SMTP_HOST: string;
  SMTP_PORT: number;
  SMTP_FROM: string;
  SWAGGER_ENABLED: boolean;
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

  const env: Env = {
    NODE_ENV: nodeEnv,
    PORT: Number(str('PORT', '4000')),
    DATABASE_URL: str('DATABASE_URL'),
    CORS_ORIGIN: str('CORS_ORIGIN', 'http://localhost:3000'),
    SMTP_HOST: str('SMTP_HOST', 'localhost'),
    SMTP_PORT: Number(str('SMTP_PORT', '1025')),
    SMTP_FROM: str('SMTP_FROM', 'Inventory <no-reply@inventory.local>'),
    SWAGGER_ENABLED: swaggerEnabled === 'true',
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
  return env;
}
