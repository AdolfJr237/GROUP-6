import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { errorResponses } from '../common/swagger/index.js';
import type { UserRole } from './index.js';
import { ROLES_KEY, RolesGuard } from './roles.guard.js';

// Attached per route, so it always runs after the global authentication guard.
export function Roles(...roles: UserRole[]) {
  // Leaves out the CSRF 403, which a read never gets; the Swagger info block covers it.
  const forbidden = errorResponses('E_FORBIDDEN').map((options) =>
    ApiResponse({ ...options, description: `Only these roles may call it: ${roles.join(', ')}.` }),
  );
  return applyDecorators(SetMetadata(ROLES_KEY, roles), UseGuards(RolesGuard), ...forbidden);
}
