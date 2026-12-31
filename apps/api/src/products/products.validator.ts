import { z } from 'zod';
import { MAX_NAME_LENGTH } from '../auth/index.js';
import {
  intRange,
  nonNegativeInt,
  optionalText,
  paginationQuery,
  queryBoolean,
  requiredOr,
  searchText,
  tidyText,
  uniqueName,
  uuid,
} from '../common/validation/index.js';
import {
  DEFAULT_LEAD_TIME_DAYS,
  MAX_LEAD_TIME_DAYS,
  MAX_SHELF_LIFE_DAYS,
  MAX_SKU_LENGTH,
  MIN_LEAD_TIME_DAYS,
} from '../database/schema/index.js';

const MAX_SEARCH_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 1000;
const ID_MESSAGE = 'Must be a UUID';

const SKU_NOTE =
  'Accents stored composed (NFC), any run of whitespace made one space, then trimmed. Unique in your business ignoring case. A deactivated product keeps its SKU.';
const NAME_NOTE =
  'Accents stored composed (NFC), any run of whitespace made one space, then trimmed. Need not be unique.';
const DESCRIPTION_NOTE = 'Free text. Trimmed; "" means none.';
const CATEGORY_NOTE = 'An active category of your business, or "" for none.';
const UNIT_NOTE = 'An active unit of your business, which the product is counted in.';
const PRICE_NOTE =
  "A whole number in the currency's ISO 4217 minor units: 1250 is 12.50 when the business's currencyDigits is 2.";
const SUPPLIER_NOTE = 'An active supplier of your business, or "" for none.';
const LEAD_TIME_NOTE = `Days from ordering to receiving, a whole number from ${MIN_LEAD_TIME_DAYS} to ${MAX_LEAD_TIME_DAYS}, overriding the preferred supplier's.`;
const FOLLOW_NOTE = `Left out, the product follows its preferred supplier's lead time, or ${DEFAULT_LEAD_TIME_DAYS} days without one.`;
const TRACKS_EXPIRY_NOTE = 'true when its batches carry expiry dates.';
const SHELF_LIFE_NOTE = `Usual days from receiving to expiry, a whole number from 0 to ${MAX_SHELF_LIFE_DAYS}; 0 means not set.`;
const REORDER_LEVEL_NOTE = 'Stock at or below this many units counts as low.';

// One string schema rather than a union with "", so Swagger shows a plain string and a bad value gets one message.
function optionalId() {
  return z
    .string({ error: requiredOr(ID_MESSAGE) })
    .refine((value) => value === '' || uuid().safeParse(value).success, ID_MESSAGE)
    .toLowerCase();
}

function price() {
  return nonNegativeInt({ max: Number.MAX_SAFE_INTEGER });
}

function leadTimeDays() {
  return intRange({ min: MIN_LEAD_TIME_DAYS, max: MAX_LEAD_TIME_DAYS });
}

function tracksExpiry() {
  return z.boolean({ error: requiredOr('Must be true or false') });
}

function shelfLifeDays() {
  return intRange({ min: 0, max: MAX_SHELF_LIFE_DAYS });
}

export const listProductsQuery = paginationQuery.extend({
  isActive: queryBoolean()
    .optional()
    .meta({ description: 'true for active products only, false for deactivated products only.' }),
  categoryId: uuid().optional().meta({ description: 'Only the products in this category.' }),
  supplierId: uuid()
    .optional()
    .meta({ description: 'Only the products whose preferred supplier this is.' }),
  search: searchText(MAX_SEARCH_LENGTH).optional().meta({
    description: 'Part of the name or the SKU, in any case.',
  }),
  lowStock: queryBoolean().optional().meta({
    description:
      'true for products whose onHand is at or below their reorder level, false for those above it.',
  }),
});

export const createProductBody = z
  .strictObject({
    sku: uniqueName(MAX_SKU_LENGTH).meta({ description: SKU_NOTE }),
    name: tidyText(MAX_NAME_LENGTH).meta({ description: NAME_NOTE }),
    description: optionalText(MAX_DESCRIPTION_LENGTH)
      .default('')
      .meta({ description: DESCRIPTION_NOTE }),
    categoryId: optionalId().default('').meta({ description: CATEGORY_NOTE }),
    unitId: uuid().meta({ description: UNIT_NOTE }),
    sellingPrice: price().meta({ description: `The price per unit. ${PRICE_NOTE}` }),
    costPrice: price()
      .default(0)
      .meta({ description: `The cost per unit. ${PRICE_NOTE} Defaults to 0.` }),
    preferredSupplierId: optionalId().default('').meta({ description: SUPPLIER_NOTE }),
    leadTimeDays: leadTimeDays()
      .optional()
      .meta({ description: `${LEAD_TIME_NOTE} ${FOLLOW_NOTE}` }),
    tracksExpiry: tracksExpiry()
      .default(false)
      .meta({ description: `${TRACKS_EXPIRY_NOTE} Defaults to false.` }),
    shelfLifeDays: shelfLifeDays().default(0).meta({ description: SHELF_LIFE_NOTE }),
    reorderLevel: nonNegativeInt()
      .default(0)
      .meta({ description: `${REORDER_LEVEL_NOTE} Defaults to 0.` }),
  })
  .meta({
    id: 'CreateProductBody',
    example: {
      sku: 'NDL-CHK-70',
      name: 'Instant Noodles, Chicken 70g',
      description: 'Carton of 40 packs.',
      categoryId: '0190f1a2-7b3c-7d4e-8f50-123456789ac5',
      unitId: '0190f1a2-7b3c-7d4e-8f50-123456789ab7',
      sellingPrice: 1250000,
      costPrice: 1100000,
      preferredSupplierId: '0190f1a2-7b3c-7d4e-8f50-123456789ac1',
      tracksExpiry: true,
      shelfLifeDays: 180,
      reorderLevel: 20,
    },
  });

export const updateProductBody = z
  .strictObject({
    sku: uniqueName(MAX_SKU_LENGTH).optional().meta({ description: SKU_NOTE }),
    name: tidyText(MAX_NAME_LENGTH).optional().meta({ description: NAME_NOTE }),
    description: optionalText(MAX_DESCRIPTION_LENGTH)
      .optional()
      .meta({ description: DESCRIPTION_NOTE }),
    categoryId: optionalId()
      .optional()
      .meta({ description: `${CATEGORY_NOTE} "" removes the category.` }),
    unitId: uuid().optional().meta({ description: UNIT_NOTE }),
    sellingPrice: price()
      .optional()
      .meta({ description: `The price per unit. ${PRICE_NOTE}` }),
    costPrice: price()
      .optional()
      .meta({ description: `The cost per unit. ${PRICE_NOTE}` }),
    preferredSupplierId: optionalId()
      .optional()
      .meta({ description: `${SUPPLIER_NOTE} "" removes the preferred supplier.` }),
    leadTimeDays: leadTimeDays()
      .nullable()
      .optional()
      .meta({
        description: `${LEAD_TIME_NOTE} Send null to follow the preferred supplier's lead time again, or ${DEFAULT_LEAD_TIME_DAYS} days without one.`,
      }),
    tracksExpiry: tracksExpiry().optional().meta({ description: TRACKS_EXPIRY_NOTE }),
    shelfLifeDays: shelfLifeDays().optional().meta({ description: SHELF_LIFE_NOTE }),
    reorderLevel: nonNegativeInt().optional().meta({ description: REORDER_LEVEL_NOTE }),
  })
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    'Must include at least one field',
  )
  .meta({
    id: 'UpdateProductBody',
    example: { sellingPrice: 1300000, reorderLevel: 30 },
  });

export type ListProductsQuery = z.output<typeof listProductsQuery>;
export type CreateProductBody = z.output<typeof createProductBody>;
export type UpdateProductBody = z.output<typeof updateProductBody>;
