import { z } from 'zod';
import { accountEmail, MAX_NAME_LENGTH, newPassword } from '../auth/index.js';
import {
  paginationQuery,
  queryBoolean,
  requiredOr,
  requiredText,
} from '../common/validation/index.js';
import { USER_ROLES } from '../database/schema/index.js';

export const MAX_SEARCH_LENGTH = 100;

const ROLE_MESSAGE = `Must be one of ${USER_ROLES.join(', ')}`;

function userRole() {
  return z.enum(USER_ROLES, { error: requiredOr(ROLE_MESSAGE) });
}

const TEMPORARY_PASSWORD = 'temporary horse battery staple';

export const listUsersQuery = paginationQuery.extend({
  role: userRole().optional().meta({ description: 'Only users with this role.' }),
  isActive: queryBoolean()
    .optional()
    .meta({ description: 'true for active users only, false for deactivated users only.' }),
  search: requiredText(MAX_SEARCH_LENGTH).optional().meta({
    description: 'Part of the full name or the email, in any case.',
  }),
});

export const createUserBody = z
  .strictObject({
    email: accountEmail(),
    fullName: requiredText(MAX_NAME_LENGTH),
    role: userRole().meta({ description: 'Any role, including another owner.' }),
    password: newPassword().meta({
      description:
        'A temporary password the Owner hands over. The user is asked to change it after signing in.',
    }),
  })
  .meta({
    id: 'CreateUserBody',
    example: {
      email: 'bola@example.com',
      fullName: 'Bola Ade',
      role: 'staff',
      password: TEMPORARY_PASSWORD,
    },
  });

export const updateUserBody = z
  .strictObject({
    fullName: requiredText(MAX_NAME_LENGTH).optional(),
    role: userRole().optional().meta({
      description: 'The last active owner cannot move to another role.',
    }),
  })
  .refine(
    (value) => value.fullName !== undefined || value.role !== undefined,
    'Must include fullName or role',
  )
  .meta({ id: 'UpdateUserBody', example: { fullName: 'Bola Adeyemi', role: 'manager' } });

export const resetPasswordBody = z
  .strictObject({
    password: newPassword().meta({
      description: 'The new temporary password. The user is asked to change it after signing in.',
    }),
  })
  .meta({ id: 'ResetPasswordBody', example: { password: TEMPORARY_PASSWORD } });

export type ListUsersQuery = z.output<typeof listUsersQuery>;
export type CreateUserBody = z.output<typeof createUserBody>;
export type UpdateUserBody = z.output<typeof updateUserBody>;
export type ResetPasswordBody = z.output<typeof resetPasswordBody>;
