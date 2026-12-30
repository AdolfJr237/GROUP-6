import { z } from 'zod';
import { MAX_NAME_LENGTH } from '../auth/index.js';
import {
  paginationQuery,
  queryBoolean,
  searchText,
  uniqueName,
} from '../common/validation/index.js';

const MAX_SEARCH_LENGTH = 100;

const NAME_NOTE =
  'Trimmed, with every run of whitespace inside (tabs and line breaks included) made one space, and accents stored composed (Unicode NFC). Unique in your business ignoring case. A deactivated category keeps its name.';

const categoryName = () => uniqueName(MAX_NAME_LENGTH).meta({ description: NAME_NOTE });

export const listCategoriesQuery = paginationQuery.extend({
  isActive: queryBoolean()
    .optional()
    .meta({ description: 'true for active categories only, false for deactivated ones only.' }),
  search: searchText(MAX_SEARCH_LENGTH).optional().meta({
    description:
      'Part of the name, in any case. Tidied like a name first, so a double space or a decomposed accent still matches.',
  }),
});

export const createCategoryBody = z
  .strictObject({ name: categoryName() })
  .meta({ id: 'CreateCategoryBody', example: { name: 'Beverages' } });

export const updateCategoryBody = z
  .strictObject({ name: categoryName() })
  .meta({ id: 'UpdateCategoryBody', example: { name: 'Soft drinks' } });

export type ListCategoriesQuery = z.output<typeof listCategoriesQuery>;
export type CreateCategoryBody = z.output<typeof createCategoryBody>;
export type UpdateCategoryBody = z.output<typeof updateCategoryBody>;
