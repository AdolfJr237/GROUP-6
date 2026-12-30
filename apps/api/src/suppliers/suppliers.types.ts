import { z } from 'zod';
import { MAX_LEAD_TIME_DAYS, MIN_LEAD_TIME_DAYS } from '../database/schema/index.js';

export const supplierResponse = z
  .object({
    id: z.uuid().meta({ description: 'The supplier id.' }),
    name: z.string().meta({
      description: 'Unique in the business ignoring case. A deactivated supplier keeps its name.',
    }),
    contactName: z.string().meta({ description: 'The person to ask for, or "" when not set.' }),
    phone: z.string().meta({ description: 'Digits, spaces and + ( ) -, or "" when not set.' }),
    email: z.string().meta({ description: 'Lowercased email address, or "" when not set.' }),
    address: z.string().meta({ description: 'Postal or street address, or "" when not set.' }),
    leadTimeDays: z.int().min(MIN_LEAD_TIME_DAYS).max(MAX_LEAD_TIME_DAYS).meta({
      description: 'Usual days from placing an order to receiving it.',
    }),
    notes: z.string().meta({ description: 'Free text, or "" when not set.' }),
    isActive: z.boolean().meta({ description: 'false once deactivated.' }),
    createdAt: z.iso.datetime().meta({ description: 'When the supplier was created, in UTC.' }),
    updatedAt: z.iso.datetime().meta({ description: 'When the supplier last changed, in UTC.' }),
  })
  .meta({ id: 'Supplier' });

export type Supplier = z.output<typeof supplierResponse>;
