import { z } from 'zod';
import {
  DEFAULT_LEAD_TIME_DAYS,
  MAX_LEAD_TIME_DAYS,
  MAX_SHELF_LIFE_DAYS,
  MIN_LEAD_TIME_DAYS,
} from '../database/schema/index.js';

export const LEAD_TIME_SOURCES = ['product', 'supplier', 'default'] as const;

export type LeadTimeSource = (typeof LEAD_TIME_SOURCES)[number];

const PRICE_NOTE =
  "A whole number in the currency's ISO 4217 minor units: divide by 10 to the power of the business's currencyDigits for the amount.";

export const productResponse = z
  .object({
    id: z.uuid().meta({ description: 'The product id.' }),
    sku: z.string().meta({
      description: 'Unique in the business ignoring case. A deactivated product keeps its SKU.',
    }),
    name: z.string().meta({ description: 'The product name. Need not be unique.' }),
    description: z.string().meta({ description: 'Free text, or "" when not set.' }),
    categoryId: z.string().meta({ description: 'The category id, or "" when it has none.' }),
    categoryName: z.string().meta({ description: 'The category name, or "" when it has none.' }),
    unitId: z.uuid().meta({ description: 'The unit the product is counted in.' }),
    unitName: z.string().meta({ description: 'The name of the unit.' }),
    unitAbbreviation: z.string().meta({ description: 'The short form of the unit.' }),
    sellingPrice: z
      .int()
      .min(0)
      .meta({ description: `The price per unit. ${PRICE_NOTE}` }),
    costPrice: z
      .int()
      .min(0)
      .meta({ description: `The cost per unit. ${PRICE_NOTE}` }),
    preferredSupplierId: z.string().meta({
      description: 'The preferred supplier id, or "" when it has none.',
    }),
    preferredSupplierName: z.string().meta({
      description: 'The preferred supplier name, or "" when it has none.',
    }),
    leadTimeDays: z
      .int()
      .min(MIN_LEAD_TIME_DAYS)
      .max(MAX_LEAD_TIME_DAYS)
      .meta({
        description: `The lead time in force, in days: the product's own, else its preferred supplier's, else ${DEFAULT_LEAD_TIME_DAYS}.`,
      }),
    leadTimeSource: z.enum(LEAD_TIME_SOURCES).meta({
      description:
        "Where leadTimeDays comes from: product (set on the product), supplier (the preferred supplier's) or default (no supplier).",
    }),
    tracksExpiry: z.boolean().meta({ description: 'true when its batches carry expiry dates.' }),
    shelfLifeDays: z.int().min(0).max(MAX_SHELF_LIFE_DAYS).meta({
      description: 'Usual days from receiving to expiry, or 0 when not set.',
    }),
    reorderLevel: z.int().min(0).meta({
      description: 'Stock at or below this many units counts as low.',
    }),
    onHand: z.int().min(0).meta({
      description: "The quantity left across all the product's batches, in its unit; 0 when none.",
    }),
    isActive: z.boolean().meta({ description: 'false once deactivated.' }),
    createdAt: z.iso.datetime().meta({ description: 'When the product was created, in UTC.' }),
    updatedAt: z.iso.datetime().meta({ description: 'When the product last changed, in UTC.' }),
  })
  .meta({ id: 'Product' });

export type Product = z.output<typeof productResponse>;
