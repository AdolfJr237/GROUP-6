import { HttpStatus } from '@nestjs/common';

export const ERROR_CODES = [
  'E_BAD_REQUEST',
  'E_VALIDATION',
  'E_UNAUTHENTICATED',
  'E_INVALID_CREDENTIALS',
  'E_FORBIDDEN',
  'E_ACCOUNT_DEACTIVATED',
  'E_NOT_FOUND',
  'E_CONFLICT',
  'E_EMAIL_TAKEN',
  'E_NAME_TAKEN',
  'E_SKU_TAKEN',
  'E_BATCH_CODE_TAKEN',
  'E_IN_USE',
  'E_PRODUCT_HAS_STOCK',
  'E_LAST_OWNER',
  'E_RATE_LIMITED',
  'E_INTERNAL',
  'E_SERVICE_UNAVAILABLE',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export const ERROR_STATUS: Record<ErrorCode, HttpStatus> = {
  E_BAD_REQUEST: HttpStatus.BAD_REQUEST,
  E_VALIDATION: HttpStatus.UNPROCESSABLE_ENTITY,
  E_UNAUTHENTICATED: HttpStatus.UNAUTHORIZED,
  E_INVALID_CREDENTIALS: HttpStatus.UNAUTHORIZED,
  E_FORBIDDEN: HttpStatus.FORBIDDEN,
  E_ACCOUNT_DEACTIVATED: HttpStatus.FORBIDDEN,
  E_NOT_FOUND: HttpStatus.NOT_FOUND,
  E_CONFLICT: HttpStatus.CONFLICT,
  E_EMAIL_TAKEN: HttpStatus.CONFLICT,
  E_NAME_TAKEN: HttpStatus.CONFLICT,
  E_SKU_TAKEN: HttpStatus.CONFLICT,
  E_BATCH_CODE_TAKEN: HttpStatus.CONFLICT,
  E_IN_USE: HttpStatus.CONFLICT,
  E_PRODUCT_HAS_STOCK: HttpStatus.CONFLICT,
  E_LAST_OWNER: HttpStatus.CONFLICT,
  E_RATE_LIMITED: HttpStatus.TOO_MANY_REQUESTS,
  E_INTERNAL: HttpStatus.INTERNAL_SERVER_ERROR,
  E_SERVICE_UNAVAILABLE: HttpStatus.SERVICE_UNAVAILABLE,
};

export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  E_BAD_REQUEST: 'The request is malformed.',
  E_VALIDATION: 'The request contains invalid values.',
  E_UNAUTHENTICATED: 'Authentication is required.',
  E_INVALID_CREDENTIALS: 'The email or password is incorrect.',
  E_FORBIDDEN: 'You are not allowed to do this.',
  E_ACCOUNT_DEACTIVATED: 'This account is deactivated. Contact your business owner.',
  E_NOT_FOUND: 'The resource was not found.',
  E_CONFLICT: 'The request conflicts with the current data.',
  E_EMAIL_TAKEN: 'An account with this email already exists.',
  E_NAME_TAKEN: 'This name is already in use.',
  E_SKU_TAKEN: 'This SKU is already used by another product.',
  E_BATCH_CODE_TAKEN: 'This batch code is already used for this product.',
  E_IN_USE: 'Products still use this record.',
  E_PRODUCT_HAS_STOCK: 'This product already has stock, so its unit cannot change.',
  E_LAST_OWNER: 'The business must keep at least one active Owner.',
  E_RATE_LIMITED: 'Too many requests. Try again later.',
  E_INTERNAL: 'An unexpected error occurred.',
  E_SERVICE_UNAVAILABLE: 'The service is temporarily unavailable.',
};

export const ERROR_DESCRIPTIONS: Record<ErrorCode, string> = {
  E_BAD_REQUEST:
    'The request cannot be read, for example a JSON body that does not parse. Also answered with status 413 or 415 when the body parser refuses a body that is too large or in an unsupported encoding.',
  E_VALIDATION: 'One or more values failed validation. details lists each field.',
  E_UNAUTHENTICATED:
    'The bearer access token is missing, malformed, forged or expired, or its user was deactivated or had their password changed or reset after it was issued.',
  E_INVALID_CREDENTIALS:
    'The email or the password is wrong. Both answer the same, so the caller cannot tell which emails have accounts.',
  E_FORBIDDEN:
    "The caller's role is not allowed to do this, or a browser sent a write from an origin the API does not trust.",
  E_ACCOUNT_DEACTIVATED:
    'The password is right, but the account is deactivated. Only the business owner can activate it again.',
  E_NOT_FOUND: 'The route or record does not exist, or the record belongs to another business.',
  E_CONFLICT: 'The request conflicts with stored data, such as a duplicate value.',
  E_EMAIL_TAKEN:
    'Another account already uses this email. Emails are unique across every business.',
  E_NAME_TAKEN:
    'Another record of the same kind in your business already has this name, ignoring case. A deactivated record keeps its name, so activate it instead.',
  E_SKU_TAKEN:
    'Another product in your business already has this SKU, ignoring case. A deactivated product keeps its SKU, so activate it instead.',
  E_BATCH_CODE_TAKEN:
    'Another batch of this product already has this batch code, ignoring case. Send another code, or leave it out to have one generated.',
  E_IN_USE:
    'Products still belong to this unit or category, active or deactivated, so it cannot be deactivated. Move them to another one first.',
  E_PRODUCT_HAS_STOCK:
    'The product has at least one batch, even one with nothing left, and those quantities were counted in its current unit, so the unit cannot change.',
  E_LAST_OWNER:
    'The change would leave the business with no active Owner. Make another user an active Owner first.',
  E_RATE_LIMITED: 'The caller sent too many requests in a short time.',
  E_INTERNAL: 'An unexpected failure on the server. The cause is logged, never returned.',
  E_SERVICE_UNAVAILABLE: 'A dependency such as the database is unreachable.',
};

// Nest's built in exceptions carry only a status, so this picks their code.
export const CODE_BY_STATUS: Partial<Record<number, ErrorCode>> = {
  [HttpStatus.BAD_REQUEST]: 'E_BAD_REQUEST',
  [HttpStatus.UNAUTHORIZED]: 'E_UNAUTHENTICATED',
  [HttpStatus.FORBIDDEN]: 'E_FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'E_NOT_FOUND',
  [HttpStatus.CONFLICT]: 'E_CONFLICT',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'E_VALIDATION',
  [HttpStatus.TOO_MANY_REQUESTS]: 'E_RATE_LIMITED',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'E_SERVICE_UNAVAILABLE',
};
