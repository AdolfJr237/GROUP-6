import { Injectable } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, sql } from 'drizzle-orm';
import { currencyDigits } from '../common/currency/index.js';
import { AppException } from '../common/errors/index.js';
import { nonNegativeInt, uuid } from '../common/validation/index.js';
import { isUniqueViolation } from '../database/database-errors.js';
import type { Database } from '../database/database.types.js';
import { businesses, units, users } from '../database/schema/index.js';
import { DEFAULT_UNITS } from '../units/default-units.js';
import type {
  AccessToken,
  AuthBusiness,
  AuthSession,
  AuthUser,
  ChangePasswordBody,
  Issued,
  LoginBody,
  Me,
  Principal,
  RegisterBody,
  TokenClaims,
} from './index.js';

const USERS_EMAIL_UNIQUE = 'users_email_unique';
const CURRENT_PASSWORD_INCORRECT = { field: 'currentPassword', message: 'Is incorrect' };

const userColumns = {
  id: users.id,
  email: users.email,
  fullName: users.fullName,
  role: users.role,
  passwordChangeRequired: users.passwordChangeRequired,
};

const businessColumns = {
  id: businesses.id,
  name: businesses.name,
  currency: businesses.currency,
  timezone: businesses.timezone,
};

type BusinessRow = Omit<AuthBusiness, 'currencyDigits'>;

interface Account {
  user: AuthUser;
  business: BusinessRow;
  credentialsVersion: number;
}

function toAuthBusiness({ id, name, currency, timezone }: BusinessRow): AuthBusiness {
  return { id, name, currency, currencyDigits: currencyDigits(currency), timezone };
}

const uuidSchema = uuid();
// Capped at the integer column's range, so a value past it answers 401 rather than a database error.
const credentialsVersionSchema = nonNegativeInt();

const isUuid = (value: unknown): value is string => uuidSchema.safeParse(value).success;
const isCredentialsVersion = (value: unknown): value is number =>
  credentialsVersionSchema.safeParse(value).success;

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
        // Read before the slow verify, so a reset that lands during it refuses this session.
        credentialsVersion: users.credentialsVersion,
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
        if (!(await this.findPrincipal(userId, claims.businessId, claims.credentialsVersion))) {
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
    return { user: found.user, business: toAuthBusiness(found.business) };
  }

  async changePassword(
    userId: string,
    businessId: string,
    payload: ChangePasswordBody,
  ): Promise<Issued<AccessToken>> {
    const [found] = await this.db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.businessId, businessId), eq(users.isActive, true)));
    if (!found) {
      throw new AppException('E_UNAUTHENTICATED');
    }
    if (!(await this.passwordHasher.verify(payload.currentPassword, found.passwordHash))) {
      throw new AppException('E_VALIDATION', { details: [CURRENT_PASSWORD_INCORRECT] });
    }
    const passwordHash = await this.passwordHasher.hash(payload.newPassword);
    // Matching the checked hash stops this from undoing an Owner's reset that landed meanwhile.
    const [changed] = await this.db
      .update(users)
      .set({
        passwordHash,
        passwordChangeRequired: false,
        credentialsVersion: sql`${users.credentialsVersion} + 1`,
      })
      .where(
        and(
          eq(users.id, userId),
          eq(users.businessId, businessId),
          eq(users.isActive, true),
          eq(users.passwordHash, found.passwordHash),
        ),
      )
      .returning({ credentialsVersion: users.credentialsVersion });
    if (!changed) {
      throw new AppException('E_VALIDATION', { details: [CURRENT_PASSWORD_INCORRECT] });
    }
    await this.tokens.revokeAll(userId);
    return this.issue(userId, { businessId, credentialsVersion: changed.credentialsVersion });
  }

  async findPrincipal(
    userId: unknown,
    businessId: unknown,
    credentialsVersion: unknown,
  ): Promise<Principal | null> {
    if (!isUuid(userId) || !isUuid(businessId) || !isCredentialsVersion(credentialsVersion)) {
      return null;
    }
    const [found] = await this.db
      .select({ userId: users.id, businessId: users.businessId, role: users.role })
      .from(users)
      .where(
        and(
          eq(users.id, userId),
          eq(users.businessId, businessId),
          eq(users.isActive, true),
          eq(users.credentialsVersion, credentialsVersion),
        ),
      );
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
        await tx
          .insert(units)
          .values(DEFAULT_UNITS.map((unit) => ({ ...unit, businessId: business.id })));
        const [owner] = await tx
          .insert(users)
          .values({
            businessId: business.id,
            email: payload.email,
            fullName: payload.fullName,
            passwordHash,
            role: 'owner',
          })
          .returning({ ...userColumns, credentialsVersion: users.credentialsVersion });
        if (!owner) {
          throw new Error('Inserting the owner returned no row');
        }
        const { credentialsVersion, ...user } = owner;
        return { user, business, credentialsVersion };
      });
    } catch (error) {
      if (isUniqueViolation(error, USERS_EMAIL_UNIQUE)) {
        throw new AppException('E_EMAIL_TAKEN');
      }
      throw error;
    }
  }

  private async signIn({
    user,
    business,
    credentialsVersion,
  }: Account): Promise<Issued<AuthSession>> {
    const { body, refreshToken } = await this.issue(user.id, {
      businessId: business.id,
      credentialsVersion,
    });
    return { body: { ...body, user, business: toAuthBusiness(business) }, refreshToken };
  }

  private async issue(
    userId: string,
    { businessId, credentialsVersion }: TokenClaims,
  ): Promise<Issued<AccessToken>> {
    const issued = await this.tokens.issue(userId, {
      method: 'password',
      claims: { businessId, credentialsVersion },
    });
    return {
      body: { accessToken: issued.accessToken, expiresIn: issued.expiresIn },
      refreshToken: issued.refreshToken,
    };
  }
}
