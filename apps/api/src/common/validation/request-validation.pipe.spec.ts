import type { ArgumentMetadata } from '@nestjs/common';
import { z } from 'zod';
import { AppException } from '../errors/index.js';
import {
  MAX_VALIDATION_DETAILS,
  OMITTED_DETAILS,
  RequestValidationPipe,
  toFieldErrors,
} from './request-validation.pipe.js';
import { paginationQuery, uuid } from './schemas.js';

describe('toFieldErrors', () => {
  it('joins the issue path into a dotted field', () => {
    expect(
      toFieldErrors([{ message: 'Must be a UUID', path: ['lines', 0, { key: 'productId' }] }]),
    ).toEqual([{ field: 'lines.0.productId', message: 'Must be a UUID' }]);
  });

  it('puts the parameter name in front of the path', () => {
    expect(toFieldErrors([{ message: 'Must be a UUID' }], 'id')).toEqual([
      { field: 'id', message: 'Must be a UUID' },
    ]);
  });

  it('leaves the field empty when the whole value is invalid', () => {
    expect(toFieldErrors([{ message: 'Expected object' }])).toEqual([
      { field: '', message: 'Expected object' },
    ]);
  });

  it('gives each unknown key its own detail', () => {
    const issue = {
      code: 'unrecognized_keys',
      keys: ['sort', 'q'],
      message: 'x',
      path: ['filter'],
    };
    expect(toFieldErrors([issue])).toEqual([
      { field: 'filter.sort', message: 'Unknown field' },
      { field: 'filter.q', message: 'Unknown field' },
    ]);
  });
});

describe('toFieldErrors limits', () => {
  const issues = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ message: 'Bad', path: ['items', index] }));

  it('keeps every detail up to the limit', () => {
    const details = toFieldErrors(issues(MAX_VALIDATION_DETAILS));

    expect(details).toHaveLength(MAX_VALIDATION_DETAILS);
    expect(details.at(-1)).toEqual({ field: 'items.49', message: 'Bad' });
  });

  it('cuts the details at the limit and says that more were left out', () => {
    const details = toFieldErrors(issues(25_000));

    expect(details).toHaveLength(MAX_VALIDATION_DETAILS + 1);
    expect(details[MAX_VALIDATION_DETAILS - 1]).toEqual({ field: 'items.49', message: 'Bad' });
    expect(details.at(-1)).toEqual(OMITTED_DETAILS);
  });

  it('counts each unknown key against the limit', () => {
    const keys = Array.from({ length: 80 }, (_, index) => `extra${index}`);
    const issue = { code: 'unrecognized_keys', keys, message: 'x', path: [] };
    const details = toFieldErrors([issue]);

    expect(details).toHaveLength(MAX_VALIDATION_DETAILS + 1);
    expect(details.at(-1)).toEqual(OMITTED_DETAILS);
  });
});

describe('RequestValidationPipe', () => {
  const pipe = new RequestValidationPipe();

  async function failure(value: unknown, metadata: ArgumentMetadata): Promise<AppException> {
    const error: unknown = await pipe.transform(value, metadata).catch((caught: unknown) => caught);
    if (!(error instanceof AppException)) throw new Error('Expected an AppException');
    return error;
  }

  it('returns the parsed value', async () => {
    await expect(
      pipe.transform({ page: '2' }, { type: 'query', schema: paginationQuery }),
    ).resolves.toEqual({ page: 2, limit: 20 });
  });

  it('passes values through when the parameter has no schema', async () => {
    const value = { anything: true };
    await expect(pipe.transform(value, { type: 'body' })).resolves.toBe(value);
  });

  it('throws 422 E_VALIDATION with field details for a whole object', async () => {
    const error = await failure({ limit: '101' }, { type: 'query', schema: paginationQuery });

    expect(error.getStatus()).toBe(422);
    expect(error.code).toBe('E_VALIDATION');
    expect(error.details).toEqual([{ field: 'limit', message: 'Must be at most 100' }]);
  });

  it('caps the details of a large invalid body', async () => {
    const body = { quantities: Array.from({ length: 5_000 }, () => 'x') };
    const error = await failure(body, {
      type: 'body',
      schema: z.strictObject({ quantities: z.array(z.int()) }),
    });

    expect(error.details).toHaveLength(MAX_VALIDATION_DETAILS + 1);
    expect(error.details[0]?.field).toBe('quantities.0');
    expect(error.details.at(-1)).toEqual(OMITTED_DETAILS);
  });

  it('names a parameter validated on its own', async () => {
    const error = await failure('nope', { type: 'param', data: 'id', schema: uuid() });
    expect(error.details).toEqual([{ field: 'id', message: 'Must be a UUID' }]);
  });

  it('strips prototype keys before validating', async () => {
    const body = JSON.parse('{"name":"x","__proto__":{"admin":true}}') as Record<string, unknown>;
    const parsed = await pipe.transform(body, {
      type: 'body',
      schema: z.object({ name: z.string() }).loose(),
    });
    expect(Object.keys(parsed)).toEqual(['name']);
  });
});
