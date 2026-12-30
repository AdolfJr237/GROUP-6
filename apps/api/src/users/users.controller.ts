import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Principal } from '../auth/index.js';
import { Roles } from '../auth/roles.decorator.js';
import type { Paginated } from '../common/pagination/index.js';
import {
  ApiErrorResponses,
  ApiPaginatedResponse,
  type ErrorExample,
} from '../common/swagger/index.js';
import { uuid } from '../common/validation/index.js';
import {
  type CreateUserBody,
  createUserBody,
  type ListUsersQuery,
  listUsersQuery,
  type UpdateUserBody,
  updateUserBody,
  type User,
  userResponse,
} from './index.js';
import { UsersService } from './users.service.js';

const USER_EXAMPLE: User = {
  id: '0190f1a2-7b3c-7d4e-8f50-123456789abe',
  email: 'bola@example.com',
  fullName: 'Bola Ade',
  role: 'staff',
  isActive: true,
  passwordChangeRequired: true,
  createdAt: '2026-12-29T09:30:00.000Z',
  updatedAt: '2026-12-29T09:30:00.000Z',
};

const ID_INVALID: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'id', message: 'Must be a UUID' }],
};
const ROLE_INVALID: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'role', message: 'Must be one of owner, manager, staff' }],
};

const SCOPE_NOTE = "A user of another business answers 404, the same as an id that doesn't exist.";

@ApiTags('users')
@ApiBearerAuth()
@Roles('owner')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOperation({
    summary: "List the business's users",
    description:
      'Answers a page of the users in your business, deactivated ones included, ordered by full name ignoring case and then id. Filter by role, by isActive, or by search, which matches part of the full name or the email in any case. Only the Owner may call it.',
  })
  @ApiPaginatedResponse({
    description: 'A page of users, with the total that match the filters.',
    item: userResponse,
    example: USER_EXAMPLE,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_VALIDATION')
  list(
    @CurrentUser() principal: Principal,
    @Query({ schema: listUsersQuery }) payload: ListUsersQuery,
  ): Promise<Paginated<User>> {
    return this.users.list(principal.businessId, payload);
  }

  @Post()
  @ApiOperation({
    summary: 'Create a user',
    description:
      'Adds a user to your business with a temporary password that the Owner hands over. The user is created active, with passwordChangeRequired true, so the web app asks them to pick their own password after signing in. Any role may be given, owner included. Only the Owner may call it.',
  })
  @ApiCreatedResponse({
    description: 'The user exists and can sign in with the temporary password.',
    standardSchema: userResponse,
    example: USER_EXAMPLE,
  })
  @ApiErrorResponses(
    'E_UNAUTHENTICATED',
    { code: 'E_VALIDATION', details: [{ field: 'email', message: 'Must be an email address' }] },
    'E_EMAIL_TAKEN',
  )
  create(
    @CurrentUser() principal: Principal,
    @Body({ schema: createUserBody }) payload: CreateUserBody,
  ): Promise<User> {
    return this.users.create(principal.businessId, payload);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a user',
    description: `Answers one user of your business. ${SCOPE_NOTE} Only the Owner may call it.`,
  })
  @ApiOkResponse({ description: 'The user.', standardSchema: userResponse, example: USER_EXAMPLE })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_NOT_FOUND', ID_INVALID)
  get(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
  ): Promise<User> {
    return this.users.get(principal.businessId, id);
  }

  @Patch(':id')
  @ApiOperation({
    summary: "Change a user's name or role",
    description: `Changes fullName, role or both; send at least one. A role change applies from the user's next request, without signing them out. The last active owner cannot move to another role, and that includes the Owner changing their own role. ${SCOPE_NOTE} Only the Owner may call it.`,
  })
  @ApiOkResponse({
    description: 'The user after the change.',
    standardSchema: userResponse,
    example: { ...USER_EXAMPLE, role: 'manager', updatedAt: '2026-12-29T10:15:00.000Z' },
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_NOT_FOUND', 'E_LAST_OWNER', ROLE_INVALID, ID_INVALID)
  update(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
    @Body({ schema: updateUserBody }) payload: UpdateUserBody,
  ): Promise<User> {
    return this.users.update(principal.businessId, id, payload);
  }
}
