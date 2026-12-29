import { Logger } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { users } from '../src/database/schema/index.js';
import {
  FAST_PASSWORD_HASHER,
  login,
  registerInput,
  registerOwner,
  TEST_PASSWORD,
} from './support/auth.js';
import { useTestApp } from './support/test-app.js';

const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const;

const tokenOf = (cookie: string): string => cookie.slice(cookie.indexOf('=') + 1);

describe('Auth logging (e2e)', () => {
  const ctx = useTestApp({ overrides: [FAST_PASSWORD_HASHER] });
  const http = () => request(ctx.app.getHttpServer());

  it('never writes a password, a hash, a token or the JWT secret anywhere', async () => {
    const written: string[] = [];
    const capture = (chunk: unknown): boolean => {
      written.push(String(chunk));
      return true;
    };
    const spies = [
      vi.spyOn(process.stdout, 'write').mockImplementation(capture),
      vi.spyOn(process.stderr, 'write').mockImplementation(capture),
      ...CONSOLE_METHODS.map((method) =>
        vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
          written.push(args.map(String).join(' '));
        }),
      ),
    ];
    const secrets: string[] = [TEST_PASSWORD];
    try {
      new Logger('LogCapture').error('the capture works');

      const owner = await registerOwner(ctx.app);
      const again = await login(ctx.app, owner.email);
      secrets.push(
        owner.email,
        owner.accessToken,
        tokenOf(owner.refreshCookie),
        again.accessToken,
        tokenOf(again.refreshCookie),
      );
      const [stored] = await ctx.db
        .select({ passwordHash: users.passwordHash })
        .from(users)
        .where(eq(users.id, owner.user.id));
      secrets.push(stored?.passwordHash ?? 'missing hash');

      const rejected = 'rejected password 0000';
      const wrong = 'a wrong password 1111';
      secrets.push(rejected, wrong);
      await http()
        .post('/api/auth/register')
        .send(registerInput({ email: 'bad', password: rejected }))
        .expect(422);
      await http()
        .post('/api/auth/register')
        .send(registerInput({ email: owner.email, password: rejected }))
        .expect(409);
      await http()
        .post('/api/auth/login')
        .send({ email: owner.email, password: wrong })
        .expect(401);
      await http().post('/api/auth/refresh').set('Cookie', again.refreshCookie).expect(200);
      await http().post('/api/auth/refresh').set('Cookie', again.refreshCookie).expect(401);
      await http().post('/api/auth/logout').set('Cookie', owner.refreshCookie).expect(204);

      // Rolled back with the test: makes the owner insert fail, so the filter logs a database error.
      await ctx.db.execute(
        sql`alter table users add constraint e2e_refuse_owner check (full_name <> 'Refuse Me')`,
      );
      const failing = 'a password for a failed insert';
      secrets.push(failing);
      await http()
        .post('/api/auth/register')
        .send(registerInput({ fullName: 'Refuse Me', password: failing }))
        .expect(500);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }

    const logs = written.join('\n');
    expect(logs).toContain('the capture works');
    expect(logs).toContain('insert into "users"');
    expect(logs).toContain('e2e_refuse_owner');
    for (const secret of [...secrets, process.env.JWT_SECRET ?? 'missing secret']) {
      expect(logs).not.toContain(secret);
    }
    expect(logs).not.toContain('$scrypt$');
    expect(logs).not.toMatch(/refresh_token=/);
  });
});
