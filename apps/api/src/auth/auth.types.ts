import { z } from 'zod';
import { currencyDigitsField } from '../common/currency/index.js';
import { USER_ROLES } from '../database/schema/index.js';

// The __Host- prefix makes browsers refuse the cookie from any other site or subdomain.
export const REFRESH_COOKIE = '__Host-refresh_token';

export type UserRole = (typeof USER_ROLES)[number];

export interface Principal {
  userId: string;
  businessId: string;
  role: UserRole;
}

export interface TokenClaims {
  businessId: string;
  credentialsVersion: number;
}

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: Principal;
  }
}

export const authUserResponse = z
  .object({
    id: z.uuid().meta({ description: 'The user id.' }),
    email: z.email().meta({ description: 'Sign in email, trimmed and lowercased.' }),
    fullName: z.string().meta({ description: 'The name shown in the app.' }),
    role: z.enum(USER_ROLES).meta({ description: 'What the user may do in their business.' }),
    passwordChangeRequired: z.boolean().meta({
      description:
        'True after the Owner creates the account or resets its password, until the user changes it. The web app sends the user to change it; the API does not block other routes.',
    }),
  })
  .meta({ id: 'AuthUser' });

export const authBusinessResponse = z
  .object({
    id: z.uuid().meta({ description: 'The business id.' }),
    name: z.string().meta({ description: 'The business name.' }),
    currency: z.string().length(3).meta({
      description: 'ISO 4217 code, fixed at sign up. Every amount is in its minor units.',
    }),
    currencyDigits: currencyDigitsField(),
    timezone: z.string().meta({ description: 'IANA time zone. "Today" means today in this zone.' }),
  })
  .meta({ id: 'AuthBusiness' });

export const accessTokenResponse = z
  .object({
    accessToken: z.string().meta({
      description: 'JWT to send as Authorization: Bearer <token>. Keep it in memory only.',
    }),
    expiresIn: z.int().min(1).meta({ description: 'Seconds until the access token expires.' }),
  })
  .meta({ id: 'AccessToken' });

export const authSessionResponse = accessTokenResponse
  .extend({ user: authUserResponse, business: authBusinessResponse })
  .meta({ id: 'AuthSession' });

export const meResponse = z
  .object({ user: authUserResponse, business: authBusinessResponse })
  .meta({ id: 'Me' });

export type AuthUser = z.output<typeof authUserResponse>;
export type AuthBusiness = z.output<typeof authBusinessResponse>;
export type AccessToken = z.output<typeof accessTokenResponse>;
export type AuthSession = z.output<typeof authSessionResponse>;
export type Me = z.output<typeof meResponse>;

export interface Issued<T> {
  body: T;
  refreshToken: string;
}
