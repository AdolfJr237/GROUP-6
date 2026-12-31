import { z } from 'zod';
import {
  dateOnly,
  intRange,
  MAX_INT4,
  nonNegativeInt,
  optionalTidyText,
  requiredOr,
  uuid,
} from '../common/validation/index.js';
import { MAX_BATCH_CODE_LENGTH } from '../database/schema/index.js';

const ID_MESSAGE = 'Must be a UUID';
const DATE_MESSAGE = 'Must be a real date in YYYY-MM-DD format';

const COST_NOTE =
  "A whole number in the currency's ISO 4217 minor units: 1250 is 12.50 when the business's currencyDigits is 2.";

// One string schema rather than a union with "", so Swagger shows a plain string and a bad value gets one message.
function optionalId() {
  return z
    .string({ error: requiredOr(ID_MESSAGE) })
    .refine((value) => value === '' || uuid().safeParse(value).success, ID_MESSAGE)
    .toLowerCase();
}

function optionalDate() {
  return z
    .string({ error: requiredOr(DATE_MESSAGE) })
    .refine((value) => value === '' || dateOnly().safeParse(value).success, DATE_MESSAGE);
}

export const createReceiptBody = z
  .strictObject({
    productId: uuid().meta({ description: 'An active product of your business.' }),
    quantity: intRange({ min: 1, max: MAX_INT4 }).meta({
      description: `How many units arrived, counted in the product's unit, from 1 to ${MAX_INT4}.`,
    }),
    unitCost: nonNegativeInt({ max: Number.MAX_SAFE_INTEGER })
      .optional()
      .meta({ description: `The cost per unit. ${COST_NOTE} Left out, the product's cost price.` }),
    batchCode: optionalTidyText(MAX_BATCH_CODE_LENGTH).optional().meta({
      description:
        'Accents stored composed (NFC), any run of whitespace made one space, then trimmed. Unique among the batches of the product, ignoring case. Left out or "", one is generated as B-YYYYMMDD-XXXX from the received date.',
    }),
    receivedDate: dateOnly().optional().meta({
      description:
        "The day the stock arrived, YYYY-MM-DD, not after today in the business's time zone. Left out, today.",
    }),
    expiryDate: optionalDate().optional().meta({
      description:
        'YYYY-MM-DD, on or after receivedDate. When the product tracks expiry and this is left out or "", the batch expires receivedDate plus the product\'s shelfLifeDays, and a product with no shelf life needs one. When the product does not track expiry, leave it out or send "".',
    }),
    supplierId: optionalId().optional().meta({
      description:
        'An active supplier of your business, or "" for none. Left out, the product\'s preferred supplier while that supplier is active, else none.',
    }),
  })
  .meta({
    id: 'CreateReceiptBody',
    example: {
      productId: '0190f1a2-7b3c-7d4e-8f50-123456789ad1',
      quantity: 40,
      unitCost: 1100000,
      batchCode: 'LOT-2412-A',
      receivedDate: '2026-12-31',
      expiryDate: '2027-06-29',
      supplierId: '0190f1a2-7b3c-7d4e-8f50-123456789ac1',
    },
  });

export type CreateReceiptBody = z.output<typeof createReceiptBody>;
