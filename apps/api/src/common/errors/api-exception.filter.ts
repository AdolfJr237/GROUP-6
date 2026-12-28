import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  type HttpServer,
  Logger,
} from '@nestjs/common';
import { AppException } from './app.exception.js';
import { CODE_BY_STATUS, ERROR_MESSAGES } from './error-codes.js';
import type { ErrorResponse } from './error-response.js';

export function toErrorResponse(exception: unknown): ErrorResponse {
  if (exception instanceof AppException) {
    return {
      statusCode: exception.getStatus(),
      code: exception.code,
      message: exception.message,
      details: [...exception.details],
    };
  }
  if (exception instanceof HttpException) {
    const statusCode = exception.getStatus();
    const code =
      CODE_BY_STATUS[statusCode] ??
      (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR ? 'E_INTERNAL' : 'E_BAD_REQUEST');
    return { statusCode, code, message: ERROR_MESSAGES[code], details: [] };
  }
  return {
    statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
    code: 'E_INTERNAL',
    message: ERROR_MESSAGES.E_INTERNAL,
    details: [],
  };
}

const MAX_CAUSE_DEPTH = 5;

// Drizzle's query error carries the bound values in its message, so only its SQL is logged.
export function describeError(error: Error): string {
  const parts: string[] = [];
  let current: unknown = error;
  while (current instanceof Error && parts.length < MAX_CAUSE_DEPTH) {
    const code = 'code' in current && typeof current.code === 'string' ? ` ${current.code}` : '';
    const text =
      'query' in current && typeof current.query === 'string' ? current.query : current.message;
    parts.push(`${current.constructor.name}${code}: ${text}`);
    current = current.cause;
  }
  return parts.join(' | caused by ');
}

// V8 copies the message into the stack header, and a bound value may itself contain "\n    at ".
export function stackFrames(error: Error): string | undefined {
  const headerLines = `${error.name}: ${error.message}`.split('\n').length;
  const frames =
    error.stack
      ?.split('\n')
      .slice(headerLines)
      .filter((line) => /^\s+at /.test(line)) ?? [];
  return frames.length > 0 ? [error.constructor.name, ...frames].join('\n') : undefined;
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  constructor(private readonly httpAdapter: HttpServer) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response: unknown = http.getResponse();
    const body = toErrorResponse(exception);

    if (body.statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logFailure(exception, http.getRequest());
    }
    if (this.httpAdapter.isHeadersSent(response)) {
      this.httpAdapter.end(response);
      return;
    }
    this.httpAdapter.reply(response, body, body.statusCode);
  }

  private logFailure(exception: unknown, request: unknown): void {
    const context = {
      method: this.httpAdapter.getRequestMethod?.(request),
      path: this.httpAdapter.getRequestUrl?.(request).split('?')[0],
    };
    const error =
      exception instanceof HttpException && exception.cause instanceof Error
        ? exception.cause
        : exception;
    if (error instanceof Error) {
      this.logger.error(describeError(error), context, stackFrames(error));
      return;
    }
    this.logger.error(`Non error value thrown: ${String(error)}`, context);
  }
}
