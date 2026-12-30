import type { ExecutionContext } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants.js';
import { Reflector } from '@nestjs/core';
import { AppException } from '../common/errors/index.js';
import type { Principal, UserRole } from './index.js';
import { Roles } from './roles.decorator.js';
import { RolesGuard } from './roles.guard.js';

@Roles('owner')
class OwnerOnly {
  inherited(): void {}

  @Roles('owner', 'manager')
  widened(): void {}
}

class Mixed {
  @Roles('owner', 'manager')
  ownerOrManager(): void {}

  @Roles()
  nobody(): void {}

  open(): void {}
}

const BUSINESS_ID = '0190f1a2-7b3c-7d4e-8f50-123456789abd';
const principal = (role: UserRole): Principal => ({
  userId: '0190f1a2-7b3c-7d4e-8f50-123456789abc',
  businessId: BUSINESS_ID,
  role,
});

const handlerOf = (target: new () => object, method: string) =>
  (target.prototype as Record<string, () => void>)[method];

function contextFor(
  target: new () => object,
  method: string,
  user: Principal | null | undefined,
): ExecutionContext {
  const handler = handlerOf(target, method);
  return {
    getHandler: () => handler,
    getClass: () => target,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

function codeOf(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    return error instanceof AppException ? error.code : 'not an AppException';
  }
  return undefined;
}

describe('RolesGuard', () => {
  const guard = new RolesGuard(new Reflector());
  const check = (target: new () => object, method: string, user: Principal | null | undefined) =>
    codeOf(() => guard.canActivate(contextFor(target, method, user)));

  it.each<[UserRole, string | undefined]>([
    ['owner', undefined],
    ['manager', 'E_FORBIDDEN'],
    ['staff', 'E_FORBIDDEN'],
  ])('on an owner only class, lets %s through or answers %s', (role, code) => {
    expect(check(OwnerOnly, 'inherited', principal(role))).toBe(code);
  });

  it.each<[UserRole, string | undefined]>([
    ['owner', undefined],
    ['manager', undefined],
    ['staff', 'E_FORBIDDEN'],
  ])('with two roles, lets %s through or answers %s', (role, code) => {
    expect(check(Mixed, 'ownerOrManager', principal(role))).toBe(code);
  });

  it.each<UserRole>(['owner', 'manager', 'staff'])(
    'lets %s through a route with no @Roles',
    (role) => {
      expect(check(Mixed, 'open', principal(role))).toBeUndefined();
    },
  );

  it('lets a handler @Roles replace the class one', () => {
    expect(check(OwnerOnly, 'widened', principal('manager'))).toBeUndefined();
    expect(check(OwnerOnly, 'widened', principal('staff'))).toBe('E_FORBIDDEN');
  });

  it.each<UserRole>(['owner', 'manager', 'staff'])('refuses %s on an empty @Roles()', (role) => {
    expect(check(Mixed, 'nobody', principal(role))).toBe('E_FORBIDDEN');
  });

  it.each([null, undefined])('answers E_UNAUTHENTICATED when the user is %s', (user) => {
    expect(check(OwnerOnly, 'inherited', user)).toBe('E_UNAUTHENTICATED');
  });

  it('attaches the guard wherever @Roles is used', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, OwnerOnly)).toEqual([RolesGuard]);
    expect(Reflect.getMetadata(GUARDS_METADATA, handlerOf(Mixed, 'ownerOrManager'))).toEqual([
      RolesGuard,
    ]);
    expect(Reflect.getMetadata(GUARDS_METADATA, handlerOf(Mixed, 'open'))).toBeUndefined();
  });
});
