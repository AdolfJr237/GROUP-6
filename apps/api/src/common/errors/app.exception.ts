import { HttpException } from '@nestjs/common';
import { ERROR_MESSAGES, ERROR_STATUS, type ErrorCode } from './error-codes.js';
import type { ErrorDetail } from './error-response.js';

export interface AppExceptionOptions {
  message?: string;
  details?: ErrorDetail[];
  cause?: unknown;
}

export class AppException extends HttpException {
  readonly code: ErrorCode;
  readonly details: ErrorDetail[];

  constructor(code: ErrorCode, options: AppExceptionOptions = {}) {
    super(options.message ?? ERROR_MESSAGES[code], ERROR_STATUS[code], { cause: options.cause });
    this.code = code;
    this.details = options.details ?? [];
  }
}
