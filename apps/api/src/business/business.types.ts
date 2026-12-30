import { z } from 'zod';
import { currencyDigitsField } from '../common/currency/index.js';
import { MAX_EXPIRY_WARNING_DAYS, MIN_EXPIRY_WARNING_DAYS } from '../database/schema/index.js';

export const businessResponse = z
  .object({
    id: z.uuid().meta({ description: 'The business id.' }),
    name: z.string().meta({ description: 'The business name.' }),
    currency: z.string().length(3).meta({
      description: 'ISO 4217 code, fixed at sign up. Every amount is in its minor units.',
    }),
    currencyDigits: currencyDigitsField(),
    timezone: z.string().meta({ description: 'IANA time zone. "Today" means today in this zone.' }),
    expiryWarningDays: z
      .int()
      .min(MIN_EXPIRY_WARNING_DAYS)
      .max(MAX_EXPIRY_WARNING_DAYS)
      .meta({ description: 'Days before a batch expires that the app starts warning.' }),
    createdAt: z.iso.datetime().meta({ description: 'When the business signed up, in UTC.' }),
    updatedAt: z.iso.datetime().meta({ description: 'When the settings last changed, in UTC.' }),
  })
  .meta({ id: 'Business' });

export type Business = z.output<typeof businessResponse>;
