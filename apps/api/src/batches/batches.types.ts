import { z } from 'zod';

const COST_NOTE =
  "A whole number in the currency's ISO 4217 minor units: divide by 10 to the power of the business's currencyDigits for the amount.";

export const batchResponse = z
  .object({
    id: z.uuid().meta({ description: 'The batch id.' }),
    productId: z.uuid().meta({ description: 'The product received in this batch.' }),
    productSku: z.string().meta({ description: "The product's SKU." }),
    productName: z.string().meta({ description: "The product's name." }),
    unitAbbreviation: z.string().meta({
      description: 'The short form of the unit the product is counted in.',
    }),
    batchCode: z.string().meta({
      description:
        'Unique among the batches of the product, ignoring case. Generated as B-YYYYMMDD-XXXX from the received date when none was sent.',
    }),
    quantityReceived: z.int().min(1).meta({ description: 'How many units arrived.' }),
    quantityRemaining: z.int().min(0).meta({ description: 'How many units are left.' }),
    unitCost: z
      .int()
      .min(0)
      .meta({ description: `The cost per unit. ${COST_NOTE}` }),
    receivedDate: z.iso.date().meta({ description: 'The day the stock arrived, YYYY-MM-DD.' }),
    expiryDate: z.string().meta({
      description:
        'The day the batch expires, YYYY-MM-DD, or "" when the product does not track expiry.',
    }),
    supplierId: z.string().meta({ description: 'The supplier id, or "" when there is none.' }),
    supplierName: z.string().meta({ description: 'The supplier name, or "" when there is none.' }),
    createdAt: z.iso.datetime().meta({ description: 'When the batch was recorded, in UTC.' }),
  })
  .meta({ id: 'Batch' });

export type Batch = z.output<typeof batchResponse>;

export const BATCH_EXAMPLE: Batch = {
  id: '0190f1a2-7b3c-7d4e-8f50-123456789ae1',
  productId: '0190f1a2-7b3c-7d4e-8f50-123456789ad1',
  productSku: 'NDL-CHK-70',
  productName: 'Instant Noodles, Chicken 70g',
  unitAbbreviation: 'ctn',
  batchCode: 'B-20261231-7KQ2',
  quantityReceived: 40,
  quantityRemaining: 40,
  unitCost: 1100000,
  receivedDate: '2026-12-31',
  expiryDate: '2027-06-29',
  supplierId: '0190f1a2-7b3c-7d4e-8f50-123456789ac1',
  supplierName: 'Acme Foods',
  createdAt: '2026-12-31T09:30:00.000Z',
};
