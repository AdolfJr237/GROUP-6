import { z } from 'zod';
import { MAX_NAME_LENGTH, timeZone } from '../auth/index.js';
import { intRange, requiredText } from '../common/validation/index.js';
import {
  DEFAULT_EXPIRY_WARNING_DAYS,
  MAX_EXPIRY_WARNING_DAYS,
  MIN_EXPIRY_WARNING_DAYS,
} from '../database/schema/index.js';

function expiryWarningDays() {
  return intRange({ min: MIN_EXPIRY_WARNING_DAYS, max: MAX_EXPIRY_WARNING_DAYS }).meta({
    description: `How many days before a batch expires the app starts warning about it, from ${MIN_EXPIRY_WARNING_DAYS} to ${MAX_EXPIRY_WARNING_DAYS}. A new business starts at ${DEFAULT_EXPIRY_WARNING_DAYS}.`,
  });
}

export const updateBusinessBody = z
  .strictObject({
    name: requiredText(MAX_NAME_LENGTH)
      .optional()
      .meta({ description: 'The business name shown in the app. Surrounding spaces are trimmed.' }),
    timezone: timeZone().optional(),
    expiryWarningDays: expiryWarningDays().optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.timezone !== undefined ||
      value.expiryWarningDays !== undefined,
    'Must include name, timezone or expiryWarningDays',
  )
  .meta({
    id: 'UpdateBusinessBody',
    example: { name: 'Corner Shop Ikeja', timezone: 'Africa/Lagos', expiryWarningDays: 45 },
  });

export type UpdateBusinessBody = z.output<typeof updateBusinessBody>;
