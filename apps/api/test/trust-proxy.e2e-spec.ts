import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import type { Env } from '../src/config/env.js';
import { FAST_PASSWORD_HASHER, TEST_PASSWORD } from './support/auth.js';
import { useTestApp } from './support/test-app.js';

// Before the imports above run, because the app validates its environment once when it loads.
vi.hoisted(() => {
  vi.stubEnv('TRUST_PROXY_HOPS', '1');
});

describe('Behind one proxy (e2e)', () => {
  const ctx = useTestApp({ overrides: [FAST_PASSWORD_HASHER] });

  beforeEach(() => {
    const config = ctx.app.get<ConfigService<Env, true>>(ConfigService);
    expect(config.get('TRUST_PROXY_HOPS', { infer: true })).toBe(1);
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  const loginFrom = (forwardedFor: string) =>
    request(ctx.app.getHttpServer())
      .post('/api/auth/login')
      .set('X-Forwarded-For', forwardedFor)
      .send({ email: 'nobody@example.com', password: TEST_PASSWORD });

  it('counts logins per client address that the proxy forwards', async () => {
    for (let attempt = 1; attempt <= 5; attempt++) {
      await loginFrom('203.0.113.10').expect(401);
    }
    await loginFrom('203.0.113.10').expect(429);

    await loginFrom('198.51.100.20').expect(401);
  });

  it('takes the address the proxy appended, not one the client wrote before it', async () => {
    for (let attempt = 1; attempt <= 5; attempt++) {
      await loginFrom(`10.0.0.${attempt}, 203.0.113.10`).expect(401);
    }
    await loginFrom('10.0.0.99, 203.0.113.10').expect(429);
  });
});
