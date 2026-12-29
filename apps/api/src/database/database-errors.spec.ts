import { DrizzleQueryError } from 'drizzle-orm';
import { isUniqueViolation } from './database-errors.js';

function driverError(code: string, constraint?: string): Error {
  return Object.assign(new Error('duplicate key value violates unique constraint'), {
    code,
    constraint,
  });
}

describe('isUniqueViolation', () => {
  it('finds the constraint on the driver error Drizzle wraps', () => {
    const error = new DrizzleQueryError(
      'insert into "users"',
      [],
      driverError('23505', 'users_email_unique'),
    );

    expect(isUniqueViolation(error, 'users_email_unique')).toBe(true);
  });

  it('reads an unwrapped driver error too', () => {
    expect(
      isUniqueViolation(driverError('23505', 'users_email_unique'), 'users_email_unique'),
    ).toBe(true);
  });

  it.each([
    ['another constraint', driverError('23505', 'products_sku_unique')],
    ['another Postgres error', driverError('23503', 'users_email_unique')],
    ['an error without a code', new Error('boom')],
    ['a value that is not an error', 'boom'],
  ])('ignores %s', (_label, error) => {
    expect(isUniqueViolation(error, 'users_email_unique')).toBe(false);
  });

  it('stops following a cause that points at itself', () => {
    const looped = new Error('outer');
    looped.cause = looped;

    expect(isUniqueViolation(looped, 'users_email_unique')).toBe(false);
  });
});
