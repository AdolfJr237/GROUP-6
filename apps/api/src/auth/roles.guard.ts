import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException } from '../common/errors/index.js';
import type { Principal, UserRole } from './index.js';

export const ROLES_KEY = 'roles';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const allowed = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!allowed) {
      return true;
    }
    const { user } = context.switchToHttp().getRequest<{ user?: Principal | null }>();
    // No user means authentication was skipped, so the route fails closed.
    if (!user) {
      throw new AppException('E_UNAUTHENTICATED');
    }
    if (!allowed.includes(user.role)) {
      throw new AppException('E_FORBIDDEN');
    }
    return true;
  }
}
