import { z } from 'zod';

export const stockItem = z
  .object({
    productId: z.uuid().meta({ description: 'The product id.' }),
    sku: z.string().meta({ description: "The product's SKU." }),
    name: z.string().meta({ description: 'The product name.' }),
    unitAbbreviation: z.string().meta({
      description: 'The short form of the unit the product is counted in.',
    }),
    reorderLevel: z.int().min(0).meta({
      description: 'Stock at or below this many units counts as low.',
    }),
    onHand: z.int().min(0).meta({
      description: "The quantity left across all the product's batches, in its unit; 0 when none.",
    }),
    nearestExpiry: z.string().meta({
      description:
        'The earliest expiry date, YYYY-MM-DD, among the batches with stock left, or "" when none of them has one.',
    }),
    stockValue: z.int().min(0).meta({
      description:
        "The quantity left in each batch times that batch's unit cost, summed: a whole number in the currency's ISO 4217 minor units.",
    }),
    isLowStock: z.boolean().meta({ description: 'true when onHand is at or below reorderLevel.' }),
  })
  .meta({ id: 'StockItem' });

export type StockItem = z.output<typeof stockItem>;
