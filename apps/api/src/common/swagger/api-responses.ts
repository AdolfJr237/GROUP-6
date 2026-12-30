import { applyDecorators } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiResponse,
  type ApiResponseCommonMetadata,
  type ApiResponseOptions,
} from '@nestjs/swagger';
import type { z } from 'zod';
import {
  ERROR_DESCRIPTIONS,
  ERROR_MESSAGES,
  ERROR_STATUS,
  type ErrorCode,
  type ErrorDetail,
  type ErrorResponse,
  errorResponseSchema,
} from '../errors/index.js';
import { paginatedSchema } from '../pagination/index.js';
import { DEFAULT_LIMIT, MAX_LIMIT } from '../validation/index.js';

export interface ErrorExample {
  code: ErrorCode;
  message?: string;
  details?: ErrorDetail[];
  description?: string;
}

export type DocumentedError = ErrorCode | ErrorExample;

interface DocumentedExample {
  example: ErrorResponse;
  description: string | undefined;
}

const EXAMPLE_DETAILS: Partial<Record<ErrorCode, ErrorDetail[]>> = {
  E_VALIDATION: [{ field: 'limit', message: `Must be at most ${MAX_LIMIT}` }],
};

type ResponseHeaders = NonNullable<ApiResponseCommonMetadata['headers']>;

const ERROR_HEADERS: Partial<Record<ErrorCode, ResponseHeaders>> = {
  E_RATE_LIMITED: {
    'Retry-After': {
      description: 'How many seconds to wait before trying again.',
      schema: { type: 'integer', minimum: 1 },
    },
  },
};

function headersFor(codes: Iterable<ErrorCode>): { headers?: ResponseHeaders } {
  const headers = Object.assign({}, ...[...codes].map((code) => ERROR_HEADERS[code] ?? {}));
  return Object.keys(headers).length > 0 ? { headers } : {};
}

export function errorExample(error: DocumentedError): ErrorResponse {
  const { code, message, details } = typeof error === 'string' ? { code: error } : error;
  return {
    statusCode: ERROR_STATUS[code],
    code,
    message: message ?? ERROR_MESSAGES[code],
    details: details ?? EXAMPLE_DETAILS[code] ?? [],
  };
}

// Swagger UI lists examples by summary, so two of one status differ by their first detail.
function labelOf({ code, message, details }: ErrorResponse): { name: string; summary: string } {
  const [first] = details;
  if (!first) return { name: code, summary: message };
  if (!first.field) return { name: code, summary: first.message };
  return { name: `${code}_${first.field}`, summary: `${first.field}: ${first.message}` };
}

// A code's given description replaces its default, so the two never contradict each other.
function descriptionOf(documented: DocumentedExample[]): string {
  const byCode = new Map<ErrorCode, Set<string>>();
  for (const { example, description } of documented) {
    const given = byCode.get(example.code) ?? new Set<string>();
    if (description) given.add(description);
    byCode.set(example.code, given);
  }
  return [...byCode]
    .map(([code, given]) => (given.size > 0 ? [...given].join(' ') : ERROR_DESCRIPTIONS[code]))
    .join(' ');
}

// Codes that share a status are documented as one response with an example per documented error.
export function errorResponses(...errors: DocumentedError[]): ApiResponseOptions[] {
  const byStatus = new Map<number, DocumentedExample[]>();
  for (const error of errors) {
    const example = errorExample(error);
    const description = typeof error === 'string' ? undefined : error.description;
    byStatus.set(example.statusCode, [
      ...(byStatus.get(example.statusCode) ?? []),
      { example, description },
    ]);
  }
  return [...byStatus].map(([status, documented]) => {
    const examples = documented.map(({ example }) => example);
    const codes = new Set(examples.map(({ code }) => code));
    const description = descriptionOf(documented);
    const [first] = examples;
    if (examples.length === 1 && first) {
      return {
        status,
        description,
        standardSchema: errorResponseSchema,
        example: first,
        ...headersFor(codes),
      };
    }
    const used = new Set<string>();
    const named = examples.map((example) => {
      const { name, summary } = labelOf(example);
      let unique = name;
      for (let count = 2; used.has(unique); count++) unique = `${name}_${count}`;
      used.add(unique);
      return [unique, { summary, value: example }];
    });
    return {
      status,
      description,
      standardSchema: errorResponseSchema,
      examples: Object.fromEntries(named),
      ...headersFor(codes),
    };
  });
}

export function ApiErrorResponses(...errors: DocumentedError[]) {
  return applyDecorators(...errorResponses(...errors).map((options) => ApiResponse(options)));
}

export interface PaginatedResponseOptions<T extends z.ZodType> {
  description: string;
  item: T;
  example: z.output<T>;
}

export function ApiPaginatedResponse<T extends z.ZodType>(options: PaginatedResponseOptions<T>) {
  return ApiOkResponse({
    description: options.description,
    standardSchema: paginatedSchema(options.item),
    example: { data: [options.example], meta: { page: 1, limit: DEFAULT_LIMIT, total: 1 } },
  });
}
