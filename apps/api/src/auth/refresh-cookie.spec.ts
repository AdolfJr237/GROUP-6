import type { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import type { Env } from '../config/env.js';
import { readCookie, RefreshCookie, refreshCookieOptions } from './refresh-cookie.js';

const WEEK = 7 * 86_400_000;

function configFor(NODE_ENV: Env['NODE_ENV']): ConfigService<Env, true> {
  const values: Partial<Env> = { NODE_ENV, REFRESH_TOKEN_TTL: WEEK };
  return { get: (key: keyof Env) => values[key] } as unknown as ConfigService<Env, true>;
}

function fakeResponse() {
  return { cookie: vi.fn(), clearCookie: vi.fn() };
}

const SECURE_HOST_COOKIE = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' };

describe('refreshCookieOptions', () => {
  it('meets the __Host- rules: Secure, Path=/ and no Domain', () => {
    expect(refreshCookieOptions(WEEK)).toEqual({ ...SECURE_HOST_COOKIE, maxAge: WEEK });
  });
});

describe('RefreshCookie', () => {
  it.each(['development', 'test', 'production'] as const)(
    'sets __Host-refresh_token Secure, httpOnly and on Path=/ with NODE_ENV=%s',
    (nodeEnv) => {
      const res = fakeResponse();
      new RefreshCookie(configFor(nodeEnv)).set(res as unknown as Response, 'token-value');

      expect(res.cookie).toHaveBeenCalledWith('__Host-refresh_token', 'token-value', {
        ...SECURE_HOST_COOKIE,
        maxAge: WEEK,
      });
    },
  );

  it.each(['development', 'production'] as const)(
    'clears it with the same attributes with NODE_ENV=%s, so the browser matches and deletes it',
    (nodeEnv) => {
      const res = fakeResponse();
      new RefreshCookie(configFor(nodeEnv)).clear(res as unknown as Response);

      expect(res.clearCookie).toHaveBeenCalledWith('__Host-refresh_token', SECURE_HOST_COOKIE);
    },
  );
});

describe('readCookie', () => {
  it.each([
    ['the only cookie', '__Host-refresh_token=abc', 'abc'],
    ['one cookie among others', 'theme=dark; __Host-refresh_token=abc; lang=en', 'abc'],
    ['spaces and tabs around it', 'theme=dark;\t __Host-refresh_token = abc \t', 'abc'],
    ['an empty value', '__Host-refresh_token=', ''],
    ['it next to the old cookie name', 'refresh_token=old; __Host-refresh_token=abc', 'abc'],
    [
      'it inside long runs of spaces',
      `${' '.repeat(16_000)}__Host-refresh_token=abc${' '.repeat(16_000)}`,
      'abc',
    ],
  ])('reads %s', (_label, header, expected) => {
    expect(readCookie(header, '__Host-refresh_token')).toBe(expected);
  });

  it.each([
    ['no header', undefined],
    ['an empty header', ''],
    ['other cookies only', 'theme=dark; x__Host-refresh_token=abc'],
    ['the old cookie name only', 'refresh_token=abc'],
    ['another case', '__host-refresh_token=abc'],
    ['a name with a non breaking space', '\u00a0__Host-refresh_token=abc'],
    ['a pair without =', '__Host-refresh_token'],
    ['two of them', '__Host-refresh_token=first; __Host-refresh_token=second'],
    ['two of them with the same value', '__Host-refresh_token=abc; __Host-refresh_token=abc'],
    ['two of them, one empty', '__Host-refresh_token=abc; __Host-refresh_token='],
  ])('finds nothing in %s', (_label, header) => {
    expect(readCookie(header, '__Host-refresh_token')).toBeUndefined();
  });

  // Timed by hand, because a test timeout cannot interrupt synchronous code.
  it('reads a name with 200,000 spaces inside it in linear time', () => {
    const header = `a${' '.repeat(200_000)}b=1`;
    const started = performance.now();
    const value = readCookie(header, '__Host-refresh_token');
    const elapsed = performance.now() - started;

    expect(value).toBeUndefined();
    expect(elapsed).toBeLessThan(1_000);
  });
});
