import { currencyDigits } from '../common/currency/index.js';
import { businesses } from '../database/schema/index.js';
import type { Business } from './index.js';

export const businessColumns = {
  id: businesses.id,
  name: businesses.name,
  currency: businesses.currency,
  timezone: businesses.timezone,
  expiryWarningDays: businesses.expiryWarningDays,
  createdAt: businesses.createdAt,
  updatedAt: businesses.updatedAt,
};

export interface BusinessRow extends Omit<Business, 'currencyDigits' | 'createdAt' | 'updatedAt'> {
  createdAt: Date;
  updatedAt: Date;
}

export function toBusiness({ createdAt, updatedAt, ...business }: BusinessRow): Business {
  return {
    ...business,
    currencyDigits: currencyDigits(business.currency),
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
  };
}
