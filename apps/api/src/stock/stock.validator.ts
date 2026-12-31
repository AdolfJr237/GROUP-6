import type { z } from 'zod';
import { paginationQuery, queryBoolean, searchText, uuid } from '../common/validation/index.js';

const MAX_SEARCH_LENGTH = 100;

export const listStockQuery = paginationQuery.extend({
  search: searchText(MAX_SEARCH_LENGTH).optional().meta({
    description: 'Part of the product name or the SKU, in any case.',
  }),
  categoryId: uuid().optional().meta({ description: 'Only the products in this category.' }),
  isActive: queryBoolean()
    .optional()
    .meta({ description: 'true for active products only, false for deactivated products only.' }),
  lowStock: queryBoolean().optional().meta({
    description:
      'true for products whose onHand is at or below their reorder level, false for those above it.',
  }),
});

export type ListStockQuery = z.output<typeof listStockQuery>;
