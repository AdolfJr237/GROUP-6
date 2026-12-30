import { z } from 'zod';
import { MAX_NAME_LENGTH, timeZone } from '../auth/index.js';
import { requiredText } from '../common/validation/index.js';
import {
  DEFAULT_EXPIRY_WARNING_DAYS,
  MAX_EXPIRY_WARNING_DAYS,
  MIN_EXPIRY_WARNING_DAYS,
} from '../database/schema/index.js';

const TOO_FEW_DAYS = `Must be at least ${MIN_EXPIRY_WARNING_DAYS}`;
const TOO_MANY_DAYS = `Must be at most ${MAX_EXPIRY_WARNING_DAYS}`;

function expiryWarningDays() {
  return z
    .int({
      abort: true,
      error: (issue) => {
        if (issue.input === undefined) return 'Required';
        if (issue.code === 'too_big') return TOO_MANY_DAYS;
        return issue.code === 'too_small' ? TOO_FEW_DAYS : 'Must be a whole number';
      },
    })
    .min(MIN_EXPIRY_WARNING_DAYS, TOO_FEW_DAYS)
    .max(MAX_EXPIRY_WARNING_DAYS, TOO_MANY_DAYS)
    .meta({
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
