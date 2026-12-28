import {
  type ArgumentsHost,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  type HttpServer,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { DrizzleQueryError } from 'drizzle-orm';
import {
  ApiExceptionFilter,
  describeError,
  stackFrames,
  toErrorResponse,
} from './api-exception.filter.js';
import { AppException } from './app.exception.js';
import { ERROR_CODES, ERROR_MESSAGES, ERROR_STATUS } from './error-codes.js';

const request = { method: 'GET', url: '/api/things/42?search=secret' };
const response = {};

function hostFor(): ArgumentsHost {
  return {
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
  } as unknown as ArgumentsHost;
}

function adapter(headersSent = false) {
  return {
    reply: vi.fn(),
    end: vi.fn(),
    isHeadersSent: vi.fn(() => headersSent),
    getRequestMethod: (req: typeof request) => req.method,
    getRequestUrl: (req: typeof request) => req.url,
  };
}

function databaseError(): Error {
  return Object.assign(
    new Error('duplicate key value violates unique constraint "users_email_key"'),
    { code: '23505', detail: 'Key (email)=(someone@example.com) already exists.' },
  );
}

function queryError(params: unknown[] = ['someone@example.com', 'scrypt$secret']) {
  return new DrizzleQueryError(
    'insert into "users" ("email", "password_hash") values ($1, $2)',
    params,
    databaseError(),
  );
}

const SECRETS = /someone@example\.com|scrypt\$secret|Key \(email\)/;

describe('describeError and stackFrames', () => {
  it('names the error and its driver code', () => {
    expect(describeError(databaseError())).toBe(
      'Error 23505: duplicate key value violates unique constraint "users_email_key"',
    );
  });

  it('describes a Drizzle query error by its SQL and its cause, never the bound values', () => {
    const error = queryError();
    const logged = `${describeError(error)}\n${stackFrames(error)}`;

    expect(describeError(error)).toBe(
      'DrizzleQueryError: insert into "users" ("email", "password_hash") values ($1, $2)' +
        ' | caused by Error 23505: duplicate key value violates unique constraint "users_email_key"',
    );
    expect(error.message).toContain('someone@example.com');
    expect(logged).not.toMatch(SECRETS);
  });

  it('drops the stack header even when a bound value looks like a stack frame', () => {
    const error = queryError(['x\n    at ', 'someone@example.com', 'scrypt$secret']);

    expect(error.stack).toMatch(/\n\s+at ,someone@example\.com,scrypt\$secret/);
    expect(stackFrames(error)).not.toMatch(SECRETS);
  });

  it('keeps every stack frame under the error name', () => {
    const frames = stackFrames(queryError())?.split('\n') ?? [];

    expect(frames[0]).toBe('DrizzleQueryError');
    expect(frames.length).toBeGreaterThan(1);
    expect(frames.slice(1).every((line) => /^\s+at /.test(line))).toBe(true);
  });

  it('stops following causes after a few levels', () => {
    const looped = new Error('outer');
    looped.cause = looped;

    expect(describeError(looped).split(' | caused by ')).toHaveLength(5);
  });
});

describe('toErrorResponse', () => {
  it.each([
    [new BadRequestException('Unexpected token } in JSON at position 9'), 400, 'E_BAD_REQUEST'],
    [new UnauthorizedException(), 401, 'E_UNAUTHENTICATED'],
    [new ForbiddenException(), 403, 'E_FORBIDDEN'],
    [new NotFoundException('Cannot GET /api/nope'), 404, 'E_NOT_FOUND'],
    [new ConflictException(), 409, 'E_CONFLICT'],
    [new UnprocessableEntityException(), 422, 'E_VALIDATION'],
    [new HttpException('Too Many Requests', HttpStatus.TOO_MANY_REQUESTS), 429, 'E_RATE_LIMITED'],
    [new ServiceUnavailableException(), 503, 'E_SERVICE_UNAVAILABLE'],
    [new PayloadTooLargeException(), 413, 'E_BAD_REQUEST'],
    [new InternalServerErrorException('pool exhausted'), 500, 'E_INTERNAL'],
  ] as const)('maps %s to %i %s with the fixed message', (exception, statusCode, code) => {
    expect(toErrorResponse(exception)).toEqual({
      statusCode,
      code,
      message: ERROR_MESSAGES[code],
      details: [],
    });
  });

  it.each(ERROR_CODES)('keeps the status, code and default message of AppException %s', (code) => {
    expect(toErrorResponse(new AppException(code))).toEqual({
      statusCode: ERROR_STATUS[code],
      code,
      message: ERROR_MESSAGES[code],
      details: [],
    });
  });

  it('keeps the message and details of an AppException', () => {
    const details = [{ field: 'sku', message: 'Already used' }];
    const exception = new AppException('E_CONFLICT', { message: 'The SKU is taken.', details });

    expect(toErrorResponse(exception)).toEqual({
      statusCode: 409,
      code: 'E_CONFLICT',
      message: 'The SKU is taken.',
      details,
    });
  });

  it.each([
    ['a database error', databaseError()],
    ['a Drizzle query error', queryError()],
    ['a plain error', new Error('Cannot read properties of undefined')],
    ['a thrown string', 'boom'],
    ['undefined', undefined],
  ])('hides %s behind 500 E_INTERNAL', (_label, exception) => {
    const body = toErrorResponse(exception);

    expect(body).toEqual({
      statusCode: 500,
      code: 'E_INTERNAL',
      message: ERROR_MESSAGES.E_INTERNAL,
      details: [],
    });
    expect(JSON.stringify(body)).not.toMatch(/users_email_key|someone@example\.com|23505/);
  });
});

describe('ApiExceptionFilter', () => {
  let logError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    logError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    logError.mockRestore();
  });

  it('replies with the error shape and status without logging a client error', () => {
    const http = adapter();
    new ApiExceptionFilter(http as unknown as HttpServer).catch(new NotFoundException(), hostFor());

    expect(http.reply).toHaveBeenCalledWith(
      response,
      { statusCode: 404, code: 'E_NOT_FOUND', message: ERROR_MESSAGES.E_NOT_FOUND, details: [] },
      404,
    );
    expect(logError).not.toHaveBeenCalled();
  });

  it('logs an unexpected error with its stack and the route, without the query string', () => {
    const http = adapter();
    const error = databaseError();
    new ApiExceptionFilter(http as unknown as HttpServer).catch(error, hostFor());

    expect(logError).toHaveBeenCalledWith(
      describeError(error),
      { method: 'GET', path: '/api/things/42' },
      stackFrames(error),
    );
    expect(http.reply).toHaveBeenCalledWith(
      response,
      expect.objectContaining({ statusCode: 500, code: 'E_INTERNAL', details: [] }),
      500,
    );
  });

  it.each([
    ['thrown directly', (error: Error) => error],
    [
      'as the cause of a 5xx HttpException',
      (cause: Error) => new InternalServerErrorException('x', { cause }),
    ],
  ])('never logs bound values that mimic a stack frame, %s', (_label, wrap) => {
    const error = queryError(['x\n    at ', 'someone@example.com', 'scrypt$secret']);
    new ApiExceptionFilter(adapter() as unknown as HttpServer).catch(wrap(error), hostFor());

    expect(logError).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logError.mock.calls)).not.toMatch(SECRETS);
  });

  it('logs the cause of a 5xx HttpException', () => {
    const cause = databaseError();
    new ApiExceptionFilter(adapter() as unknown as HttpServer).catch(
      new InternalServerErrorException('wrapped', { cause }),
      hostFor(),
    );

    expect(logError).toHaveBeenCalledWith(
      describeError(cause),
      expect.any(Object),
      stackFrames(cause),
    );
  });

  it('logs a thrown value that is not an Error', () => {
    new ApiExceptionFilter(adapter() as unknown as HttpServer).catch('boom', hostFor());

    expect(logError).toHaveBeenCalledWith('Non error value thrown: boom', {
      method: 'GET',
      path: '/api/things/42',
    });
  });

  it('ends the response instead of replying when headers were already sent', () => {
    const http = adapter(true);
    new ApiExceptionFilter(http as unknown as HttpServer).catch(new NotFoundException(), hostFor());

    expect(http.end).toHaveBeenCalledWith(response);
    expect(http.reply).not.toHaveBeenCalled();
  });
});
