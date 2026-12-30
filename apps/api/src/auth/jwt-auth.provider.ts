import { Injectable } from '@nestjs/common';
import { AuthenticationRegistry, JwtBearerProvider, type JwtClaims } from '@nestjs/authentication';
import type { Principal } from './index.js';
import { AuthService } from './auth.service.js';

const TOKEN_REALM = 'inventory';

@Injectable()
export class JwtAuth extends JwtBearerProvider<Principal> {
  constructor(
    private readonly auth: AuthService,
    registry: AuthenticationRegistry,
  ) {
    super({ realm: TOKEN_REALM });
    registry.registerProvider(this);
  }

  protected validate({
    sub,
    businessId,
    credentialsVersion,
  }: JwtClaims): Promise<Principal | null> {
    return this.auth.findPrincipal(sub, businessId, credentialsVersion);
  }
}
