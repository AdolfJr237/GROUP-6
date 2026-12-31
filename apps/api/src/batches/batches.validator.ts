import type { z } from 'zod';
import { paginationQuery, queryBoolean, queryInt, uuid } from '../common/validation/index.js';

export const MAX_EXPIRING_WITHIN_DAYS = 365;

export const listBatchesQuery = paginationQuery.extend({
  productId: uuid().optional().meta({ description: 'Only the batches of this product.' }),
  supplierId: uuid()
    .optional()
    .meta({ description: 'Only the batches received from this supplier.' }),
  inStock: queryBoolean()
    .optional()
    .meta({ description: 'true for batches with stock left, false for empty batches.' }),
  expired: queryBoolean().optional().meta({
    description:
      "true for batches whose expiry date is before today in the business's time zone, false for batches with no expiry date or one from today on.",
  }),
  expiringWithinDays: queryInt({ min: 0, max: MAX_EXPIRING_WITHIN_DAYS })
    .optional()
    .meta({
      description: `Only the batches that expire from today to today plus this many days, both included, in the business's time zone. From 0 (today only) to ${MAX_EXPIRING_WITHIN_DAYS}.`,
    }),
});

export type ListBatchesQuery = z.output<typeof listBatchesQuery>;
