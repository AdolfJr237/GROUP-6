import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import type { Database } from '../database/database.types.js';
import { businesses } from '../database/schema/index.js';
import { type BusinessRow, businessColumns, toBusiness } from './business-row.js';
import type { Business, UpdateBusinessBody } from './index.js';

// The signed in user's row references the business, so a missing row is a bug rather than a 404.
function present(business: BusinessRow | undefined): Business {
  if (!business) {
    throw new Error('The business of the signed in user does not exist');
  }
  return toBusiness(business);
}

@Injectable()
export class BusinessService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async get(businessId: string): Promise<Business> {
    const [business] = await this.db
      .select(businessColumns)
      .from(businesses)
      .where(eq(businesses.id, businessId));
    return present(business);
  }

  async update(businessId: string, payload: UpdateBusinessBody): Promise<Business> {
    const [business] = await this.db
      .update(businesses)
      .set({
        name: payload.name,
        timezone: payload.timezone,
        expiryWarningDays: payload.expiryWarningDays,
      })
      .where(eq(businesses.id, businessId))
      .returning(businessColumns);
    return present(business);
  }
}
