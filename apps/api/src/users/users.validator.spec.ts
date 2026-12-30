import type { z } from 'zod';
import { createUserBody, listUsersQuery, resetPasswordBody, updateUserBody } from './index.js';

const PASSWORD = 'temporary horse battery staple';

function issues(schema: z.ZodType, value: unknown) {
  const result = schema.safeParse(value);
  return result.success
    ? []
    : result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
}

describe('listUsersQuery', () => {
  it('parses every filter with the paging defaults', () => {
    expect(listUsersQuery.parse({ role: 'manager', isActive: 'false', search: '  Ada  ' })).toEqual(
      { page: 1, limit: 20, role: 'manager', isActive: false, search: 'Ada' },
    );
  });

  it('leaves out filters that were not sent', () => {
    expect(listUsersQuery.parse({})).toEqual({ page: 1, limit: 20 });
  });

  it.each([
    [{ role: 'admin' }, 'role', 'Must be one of owner, manager, staff'],
    [{ role: '' }, 'role', 'Must be one of owner, manager, staff'],
    [{ isActive: '1' }, 'isActive', 'Must be true or false'],
    [{ isActive: '' }, 'isActive', 'Must not be blank'],
    [{ search: '   ' }, 'search', 'Must not be blank'],
    [{ search: 'a'.repeat(101) }, 'search', 'Must be at most 100 characters'],
    [{ page: '0' }, 'page', 'Must be at least 1'],
    [{ limit: '101' }, 'limit', 'Must be at most 100'],
  ])('rejects %j', (query, path, message) => {
    expect(issues(listUsersQuery, query)).toEqual([{ path, message }]);
  });

  it('stays strict after extending the pagination query', () => {
    expect(issues(listUsersQuery, { sort: 'email' })).toEqual([
      { path: '', message: expect.any(String) },
    ]);
  });
});

describe('createUserBody', () => {
  const valid = {
    email: '  Bola@Example.com ',
    fullName: ' Bola Ade ',
    role: 'staff',
    password: PASSWORD,
  };

  it('normalizes the email and trims the name', () => {
    expect(createUserBody.parse(valid)).toEqual({
      email: 'bola@example.com',
      fullName: 'Bola Ade',
      role: 'staff',
      password: PASSWORD,
    });
  });

  it('accepts the owner role', () => {
    expect(createUserBody.parse({ ...valid, role: 'owner' }).role).toBe('owner');
  });

  it.each([
    [{ role: 'admin' }, 'role', 'Must be one of owner, manager, staff'],
    [{ fullName: ' ' }, 'fullName', 'Must not be blank'],
    [{ email: 'not-an-email' }, 'email', 'Must be an email address'],
    [{ password: 'short' }, 'password', 'Must be at least 12 characters'],
  ])('rejects %j', (change, path, message) => {
    expect(issues(createUserBody, { ...valid, ...change })).toEqual([{ path, message }]);
  });

  it('reports each missing field as required', () => {
    expect(issues(createUserBody, {})).toEqual([
      { path: 'email', message: 'Required' },
      { path: 'fullName', message: 'Required' },
      { path: 'role', message: 'Required' },
      { path: 'password', message: 'Required' },
    ]);
  });

  it('rejects unknown keys', () => {
    expect(createUserBody.safeParse({ ...valid, isActive: false }).success).toBe(false);
  });
});

describe('updateUserBody', () => {
  it.each([{ fullName: 'Bola Adeyemi' }, { role: 'manager' }, { fullName: 'Bola', role: 'owner' }])(
    'accepts %j',
    (body) => {
      expect(updateUserBody.parse(body)).toEqual(body);
    },
  );

  it('rejects an empty body', () => {
    expect(issues(updateUserBody, {})).toEqual([
      { path: '', message: 'Must include fullName or role' },
    ]);
  });

  it.each([
    [{ role: 'admin' }, 'role', 'Must be one of owner, manager, staff'],
    [{ fullName: '' }, 'fullName', 'Must not be blank'],
  ])('rejects %j', (body, path, message) => {
    expect(issues(updateUserBody, body)).toEqual([{ path, message }]);
  });

  it('rejects keys it does not change, such as email or isActive', () => {
    expect(updateUserBody.safeParse({ email: 'x@example.com' }).success).toBe(false);
    expect(updateUserBody.safeParse({ fullName: 'Bola', isActive: false }).success).toBe(false);
  });
});

describe('resetPasswordBody', () => {
  it('keeps the password as sent, spaces included', () => {
    expect(resetPasswordBody.parse({ password: ` ${PASSWORD} ` })).toEqual({
      password: ` ${PASSWORD} `,
    });
  });

  it('rejects a short password and unknown keys', () => {
    expect(issues(resetPasswordBody, { password: 'short' })).toEqual([
      { path: 'password', message: 'Must be at least 12 characters' },
    ]);
    expect(resetPasswordBody.safeParse({ password: PASSWORD, notify: true }).success).toBe(false);
  });
});
