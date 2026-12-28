import { z } from 'zod';
import { ERROR_CODES } from './error-codes.js';

export const errorDetailSchema = z.object({
  field: z.string().meta({
    description:
      'Dotted path of the invalid value, for example items.0.quantity. Empty when the whole value is invalid.',
  }),
  message: z.string().meta({ description: 'Why the value was rejected.' }),
});

export const errorResponseSchema = z
  .object({
    statusCode: z.int().min(400).max(599).meta({ description: 'The HTTP status, repeated.' }),
    code: z.enum(ERROR_CODES).meta({ description: 'Stable error code. Branch on this.' }),
    message: z.string().meta({ description: 'Readable text for people. Do not parse it.' }),
    details: z
      .array(errorDetailSchema)
      .meta({ description: 'Field errors for E_VALIDATION. An empty array otherwise.' }),
  })
  .meta({ id: 'ErrorResponse' });

export type ErrorDetail = z.output<typeof errorDetailSchema>;
export type ErrorResponse = z.output<typeof errorResponseSchema>;
