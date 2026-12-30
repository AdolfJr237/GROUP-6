import { Body, Controller, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Principal } from '../auth/index.js';
import { Roles } from '../auth/roles.decorator.js';
import { ApiErrorResponses, type ErrorExample } from '../common/swagger/index.js';
import { uuid } from '../common/validation/index.js';
import { type ResetPasswordBody, resetPasswordBody, type User, userResponse } from './index.js';
import { UserAccessService } from './user-access.service.js';

const USER_EXAMPLE: User = {
  id: '0190f1a2-7b3c-7d4e-8f50-123456789abe',
  email: 'bola@example.com',
  fullName: 'Bola Ade',
  role: 'staff',
  isActive: true,
  passwordChangeRequired: false,
  createdAt: '2026-12-01T09:30:00.000Z',
  updatedAt: '2026-12-29T14:05:00.000Z',
};

const INVALID_ID: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'id', message: 'Must be a UUID' }],
};

const SIGNED_OUT_NOTE =
  'Every access token they hold answers 401 from their next request, and their refresh tokens are revoked once the change is saved, so none of their sign ins can refresh again.';

@ApiTags('users')
@ApiBearerAuth()
@Roles('owner')
@Controller('users')
export class UserAccessController {
  constructor(private readonly access: UserAccessService) {}

  @Post(':id/deactivate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Deactivate a user',
    description: [
      'Owner only. The user can no longer sign in, and their next request with any token answers 401. Their refresh tokens are revoked too.',
      'The business must keep at least one active Owner, so deactivating the last one answers 409 E_LAST_OWNER. An Owner may deactivate themselves while another active Owner remains.',
      'Deactivating a user who is already deactivated changes nothing and answers 200 with the user.',
    ].join(' '),
  })
  @ApiOkResponse({
    description: 'The user, now deactivated.',
    standardSchema: userResponse,
    example: { ...USER_EXAMPLE, isActive: false } satisfies User,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_NOT_FOUND', 'E_LAST_OWNER', INVALID_ID)
  deactivate(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
  ): Promise<User> {
    return this.access.deactivate(principal.businessId, id);
  }

  @Post(':id/activate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Activate a user again',
    description: [
      'Owner only. The user can sign in again with the password they had.',
      'Tokens issued before the deactivation stay invalid, so the user signs in afresh.',
      'Activating a user who is already active changes nothing and answers 200 with the user.',
    ].join(' '),
  })
  @ApiOkResponse({
    description: 'The user, now active.',
    standardSchema: userResponse,
    example: USER_EXAMPLE,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_NOT_FOUND', INVALID_ID)
  activate(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
  ): Promise<User> {
    return this.access.activate(principal.businessId, id);
  }

  @Post(':id/reset-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Set a user's temporary password",
    description: [
      'Owner only. Replaces the password with a temporary one the Owner hands over, and sets passwordChangeRequired so the web app asks the user to pick their own after signing in.',
      SIGNED_OUT_NOTE,
      'Works on a deactivated user too, who still cannot sign in until activated.',
      'An Owner cannot reset their own password here: their own id answers 422 on id, and they use POST /api/auth/change-password instead.',
    ].join(' '),
  })
  @ApiNoContentResponse({ description: 'The temporary password is set.' })
  @ApiErrorResponses(
    'E_UNAUTHENTICATED',
    'E_NOT_FOUND',
    {
      code: 'E_VALIDATION',
      details: [{ field: 'password', message: 'Must be at least 12 characters' }],
    },
    {
      code: 'E_VALIDATION',
      details: [
        { field: 'id', message: 'Must not be your own account. Use change password instead' },
      ],
    },
  )
  resetPassword(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
    @Body({ schema: resetPasswordBody }) payload: ResetPasswordBody,
  ): Promise<void> {
    return this.access.resetPassword(principal.businessId, principal.userId, id, payload);
  }
}
