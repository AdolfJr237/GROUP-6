import { Public } from '@nestjs/authentication';
import { Controller, Get, Module } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { Roles } from '../../src/auth/roles.decorator.js';
import { ApiErrorResponses } from '../../src/common/swagger/index.js';

export const ROLES_PROBE_ROUTES = {
  owner: '/api/roles-probe/owner',
  ownerOrManager: '/api/roles-probe/owner-or-manager',
  anyRole: '/api/roles-probe/any-role',
} as const;

// @Public skips loading the user, so @Roles on the same route can never be met.
export const PUBLIC_ROLES_PROBE_ROUTE = '/api/roles-probe/public-owner';

@ApiBearerAuth()
@Controller('roles-probe')
class RolesProbeController {
  @Get('owner')
  @Roles('owner')
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_NOT_FOUND')
  owner(): { route: string } {
    return { route: 'owner' };
  }

  @Get('owner-or-manager')
  @Roles('owner', 'manager')
  @ApiErrorResponses('E_UNAUTHENTICATED')
  ownerOrManager(): { route: string } {
    return { route: 'owner-or-manager' };
  }

  @Get('any-role')
  @ApiErrorResponses('E_UNAUTHENTICATED')
  anyRole(): { route: string } {
    return { route: 'any-role' };
  }

  @Get('public-owner')
  @Public()
  @Roles('owner')
  @ApiErrorResponses('E_UNAUTHENTICATED')
  publicOwner(): { route: string } {
    return { route: 'public-owner' };
  }
}

@Module({ controllers: [RolesProbeController] })
export class RolesProbeModule {}
