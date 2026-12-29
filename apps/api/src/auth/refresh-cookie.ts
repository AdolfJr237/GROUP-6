import { createParamDecorator, type ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CookieOptions, Request, Response } from 'express';
import type { Env } from '../config/env.js';
import { REFRESH_COOKIE } from './index.js';

// A __Host- cookie must be Secure, on Path=/ and without Domain, in every environment.
export function refreshCookieOptions(maxAge: number): CookieOptions {
  return { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge };
}

const isSpace = (char?: string): boolean => char === ' ' || char === '\t';

// Strips only space and tab, as browsers do (RFC 6265 section 5.2), in one pass over public input.
function trimSpaces(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && isSpace(text[start])) start++;
  while (end > start && isSpace(text[end - 1])) end--;
  return text.slice(start, end);
}

// Two cookies of one name mean one was planted, and nothing says which, so neither counts.
export function readCookie(header: string | undefined, name: string): string | undefined {
  const values: string[] = [];
  for (const pair of header?.split(';') ?? []) {
    const separator = pair.indexOf('=');
    if (separator !== -1 && trimSpaces(pair.slice(0, separator)) === name) {
      values.push(trimSpaces(pair.slice(separator + 1)));
    }
  }
  return values.length === 1 ? values[0] : undefined;
}

export const RefreshTokenCookie = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string | undefined =>
    readCookie(context.switchToHttp().getRequest<Request>().headers.cookie, REFRESH_COOKIE),
);

@Injectable()
export class RefreshCookie {
  private readonly options: CookieOptions;

  constructor(config: ConfigService<Env, true>) {
    this.options = refreshCookieOptions(config.get('REFRESH_TOKEN_TTL', { infer: true }));
  }

  set(res: Response, refreshToken: string): void {
    res.cookie(REFRESH_COOKIE, refreshToken, this.options);
  }

  clear(res: Response): void {
    const { maxAge: _, ...attributes } = this.options;
    res.clearCookie(REFRESH_COOKIE, attributes);
  }
}
