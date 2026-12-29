import { Injectable } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq } from 'drizzle-orm';
import { AppException } from '../common/errors/index.js';
import { uuid } from '../common/validation/index.js';
import { isUniqueViolation } from '../database/database-errors.js';
import type { Database } from '../database/database.types.js';
import { businesses, users } from '../database/schema/index.js';
import type {
  AccessToken,
  AuthBusiness,
  AuthSession,
  AuthUser,
  Issued,
  LoginBody,
  Me,
  Principal,
  RegisterBody,
} from './index.js';

const USERS_EMAIL_UNIQUE = 'users_email_unique';

const userColumns = {
  id: users.id,
  email: users.email,
  fullName: users.fullName,
  role: users.role,
};

const businessColumns = {
  id: businesses.id,
  name: businesses.name,
  currency: businesses.currency,
  timezone: businesses.timezone,
};

interface Account {
  user: AuthUser;
  business: AuthBusiness;
}

const isUuid = (value: unknown): value is string => uuid().safeParse(value).success;

@Injectable()
export class AuthService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokens: TokenService,
  ) {}

  async register(payload: RegisterBody): Promise<Issued<AuthSession>> {
    // Hashed before the transaction, so no transaction stays open during the slow hash.
    const passwordHash = await this.passwordHasher.hash(payload.password);
    const account = await this.createOwner(payload, passwordHash);
    return this.signIn(account);
  }

  async login(payload: LoginBody): Promise<Issued<AuthSession>> {
    const [found] = await this.db
      .select({
        user: userColumns,
        business: businessColumns,
        passwordHash: users.passwordHash,
        isActive: users.isActive,
      })
      .from(users)
      .innerJoin(businesses, eq(businesses.id, users.businessId))
      .where(eq(users.email, payload.email))
      .limit(1);
    // An unknown email still verifies against a dummy hash, so it takes as long as a wrong password.
    const valid = await this.passwordHasher.verify(payload.password, found?.passwordHash);
    if (!found || !valid) {
      throw new AppException('E_INVALID_CREDENTIALS');
    }
    if (!found.isActive) {
      throw new AppException('E_ACCOUNT_DEACTIVATED');
    }
    if (this.passwordHasher.needsRehash(found.passwordHash)) {
      await this.db
        .update(users)
        .set({ passwordHash: await this.passwordHasher.hash(payload.password) })
        .where(and(eq(users.id, found.user.id), eq(users.passwordHash, found.passwordHash)));
    }
    return this.signIn(found);
  }

  async refresh(refreshToken: string | undefined): Promise<Issued<AccessToken>> {
    if (refreshToken === undefined) {
      throw new AppException('E_UNAUTHENTICATED');
    }
    const issued = await this.tokens.refresh(refreshToken, {
      claims: async (claims, userId) => {
        if (!(await this.findPrincipal(userId, claims.businessId))) {
          throw new AppException('E_UNAUTHENTICATED');
        }
        return claims;
      },
    });
    return {
      body: { accessToken: issued.accessToken, expiresIn: issued.expiresIn },
      refreshToken: issued.refreshToken,
    };
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (refreshToken !== undefined) {
      await this.tokens.revoke(refreshToken);
    }
  }

  async me(userId: string, businessId: string): Promise<Me> {
    const [found] = await this.db
      .select({ user: userColumns, business: businessColumns })
      .from(users)
      .innerJoin(businesses, eq(businesses.id, users.businessId))
      .where(and(eq(users.id, userId), eq(users.businessId, businessId), eq(users.isActive, true)));
    if (!found) {
      throw new AppException('E_UNAUTHENTICATED');
    }
    return found;
  }

  async findPrincipal(userId: unknown, businessId: unknown): Promise<Principal | null> {
    if (!isUuid(userId) || !isUuid(businessId)) {
      return null;
    }
    const [found] = await this.db
      .select({ userId: users.id, businessId: users.businessId, role: users.role })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.businessId, businessId), eq(users.isActive, true)));
    return found ?? null;
  }

  private async createOwner(payload: RegisterBody, passwordHash: string): Promise<Account> {
    try {
      return await this.db.transaction(async (tx) => {
        const [business] = await tx
          .insert(businesses)
          .values({
            name: payload.businessName,
            currency: payload.currency,
            timezone: payload.timezone,
          })
          .returning(businessColumns);
        if (!business) {
          throw new Error('Inserting the business returned no row');
        }
        const [user] = await tx
          .insert(users)
          .values({
            businessId: business.id,
            email: payload.email,
            fullName: payload.fullName,
            passwordHash,
            role: 'owner',
          })
          .returning(userColumns);
        if (!user) {
          throw new Error('Inserting the owner returned no row');
        }
        return { user, business };
      });
    } catch (error) {
      if (isUniqueViolation(error, USERS_EMAIL_UNIQUE)) {
        throw new AppException('E_EMAIL_TAKEN');
      }
      throw error;
    }
  }

  private async signIn({ user, business }: Account): Promise<Issued<AuthSession>> {
    const issued = await this.tokens.issue(user.id, {
      method: 'password',
      claims: { businessId: business.id },
    });
    return {
      body: { accessToken: issued.accessToken, expiresIn: issued.expiresIn, user, business },
      refreshToken: issued.refreshToken,
    };
  }
}
