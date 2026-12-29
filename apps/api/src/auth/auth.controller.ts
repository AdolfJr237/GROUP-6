import { Body, Controller, Get, HttpCode, HttpStatus, Post, Res, UseGuards } from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { hours, minutes, Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Response } from 'express';
import { ApiErrorResponses } from '../common/swagger/index.js';
import {
  type AccessToken,
  accessTokenResponse,
  type AuthSession,
  authSessionResponse,
  type LoginBody,
  loginBody,
  type Me,
  meResponse,
  type Principal,
  type RegisterBody,
  registerBody,
} from './index.js';
import { AuthService } from './auth.service.js';
import { RefreshCookie, RefreshTokenCookie } from './refresh-cookie.js';

const REGISTER_THROTTLE = { limit: 5, ttl: hours(1) };
const LOGIN_THROTTLE = { limit: 5, ttl: minutes(1) };

const USER_EXAMPLE = {
  id: '0190f1a2-7b3c-7d4e-8f50-123456789abc',
  email: 'ada@example.com',
  fullName: 'Ada Obi',
  role: 'owner' as const,
};
const BUSINESS_EXAMPLE = {
  id: '0190f1a2-7b3c-7d4e-8f50-123456789abd',
  name: 'Corner Shop',
  currency: 'NGN',
  timezone: 'Africa/Lagos',
};
const ACCESS_TOKEN_EXAMPLE: AccessToken = {
  accessToken:
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIwMTkwZjFhMi03YjNjLTdkNGUtOGY1MC0xMjM0NTY3ODlhYmMifQ.c2lnbmF0dXJl',
  expiresIn: 900,
};
const SESSION_EXAMPLE: AuthSession = {
  ...ACCESS_TOKEN_EXAMPLE,
  user: USER_EXAMPLE,
  business: BUSINESS_EXAMPLE,
};

const SETS_REFRESH_COOKIE = {
  'Set-Cookie': {
    description:
      '__Host-refresh_token=<opaque token>; Max-Age=<refresh lifetime in seconds>; Path=/; HttpOnly; Secure; SameSite=Lax',
    schema: { type: 'string' as const },
  },
};
const CLEARS_REFRESH_COOKIE = {
  'Set-Cookie': {
    description:
      '__Host-refresh_token=; Path=/; HttpOnly; Secure; SameSite=Lax; Expires in the past, which deletes the cookie.',
    schema: { type: 'string' as const },
  },
};

const RATE_LIMIT_NOTE =
  'Over the limit it answers 429 E_RATE_LIMITED with a Retry-After header in seconds.';
const REFRESH_COOKIE_NOTE =
  'The refresh token never appears in a body: it is set as the httpOnly __Host-refresh_token cookie, which the browser sends back to refresh and logout on its own.';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly refreshCookie: RefreshCookie,
  ) {}

  @Public()
  @Post('register')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: REGISTER_THROTTLE })
  @ApiOperation({
    summary: 'Sign up a business and its owner',
    description: [
      'Creates the business and its Owner together, signs the owner in, and answers the access token with the user and the business.',
      'The email must not belong to any account in any business. The currency is fixed from now on.',
      REFRESH_COOKIE_NOTE,
      `Limited to ${REGISTER_THROTTLE.limit} requests an hour per IP address. ${RATE_LIMIT_NOTE}`,
    ].join(' '),
  })
  @ApiCreatedResponse({
    description: 'The business and its owner exist, and the owner is signed in.',
    standardSchema: authSessionResponse,
    example: SESSION_EXAMPLE,
    headers: SETS_REFRESH_COOKIE,
  })
  @ApiErrorResponses(
    { code: 'E_VALIDATION', details: [{ field: 'email', message: 'Must be an email address' }] },
    'E_EMAIL_TAKEN',
    'E_RATE_LIMITED',
  )
  async register(
    @Body({ schema: registerBody }) payload: RegisterBody,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthSession> {
    const { body, refreshToken } = await this.auth.register(payload);
    this.refreshCookie.set(res, refreshToken);
    return body;
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: LOGIN_THROTTLE })
  @ApiOperation({
    summary: 'Sign in with email and password',
    description: [
      'Answers the access token with the user and the business.',
      'A wrong password and an unknown email answer the same 401. A deactivated account answers 403 only when the password is right.',
      REFRESH_COOKIE_NOTE,
      `Limited to ${LOGIN_THROTTLE.limit} requests a minute per IP address. ${RATE_LIMIT_NOTE}`,
    ].join(' '),
  })
  @ApiOkResponse({
    description: 'The user is signed in.',
    standardSchema: authSessionResponse,
    example: SESSION_EXAMPLE,
    headers: SETS_REFRESH_COOKIE,
  })
  @ApiErrorResponses(
    { code: 'E_VALIDATION', details: [{ field: 'email', message: 'Must be an email address' }] },
    'E_INVALID_CREDENTIALS',
    'E_ACCOUNT_DEACTIVATED',
    'E_RATE_LIMITED',
  )
  async login(
    @Body({ schema: loginBody }) payload: LoginBody,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthSession> {
    const { body, refreshToken } = await this.auth.login(payload);
    this.refreshCookie.set(res, refreshToken);
    return body;
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get a new access token',
    description: [
      'Reads the __Host-refresh_token cookie, replaces it with a new one, and answers a new access token. Send no body. A request carrying the cookie twice counts as carrying none.',
      'Each refresh token works once. Sending one that was already used signs that sign in out everywhere it was used, so both copies stop working.',
      'A missing, invalid, expired or revoked cookie answers 401, and so does a user who was deactivated.',
    ].join(' '),
  })
  @ApiOkResponse({
    description: 'A new access token, and a new refresh cookie.',
    standardSchema: accessTokenResponse,
    example: ACCESS_TOKEN_EXAMPLE,
    headers: SETS_REFRESH_COOKIE,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED')
  async refresh(
    @RefreshTokenCookie() refreshToken: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AccessToken> {
    const { body, refreshToken: next } = await this.auth.refresh(refreshToken);
    this.refreshCookie.set(res, next);
    return body;
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Sign out',
    description:
      'Revokes the sign in that the __Host-refresh_token cookie belongs to and deletes the cookie. It answers 204 even without a cookie or with one already revoked. Access tokens already issued work until they expire, so the client also drops its own.',
  })
  @ApiNoContentResponse({
    description: 'Signed out, and the cookie deleted.',
    headers: CLEARS_REFRESH_COOKIE,
  })
  async logout(
    @RefreshTokenCookie() refreshToken: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logout(refreshToken);
    this.refreshCookie.clear(res);
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'The signed in user and their business',
    description:
      'Answers the user the access token belongs to, with their business. A deactivated user gets 401 even with a token that has not expired.',
  })
  @ApiOkResponse({
    description: 'The current user and business.',
    standardSchema: meResponse,
    example: { user: USER_EXAMPLE, business: BUSINESS_EXAMPLE } satisfies Me,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED')
  me(@CurrentUser() principal: Principal): Promise<Me> {
    return this.auth.me(principal.userId, principal.businessId);
  }
}
