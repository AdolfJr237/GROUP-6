import { z } from 'zod';
import {
  paginationQuery,
  queryBoolean,
  requiredText,
  uniqueName,
} from '../common/validation/index.js';

export const MAX_UNIT_NAME_LENGTH = 50;
export const MAX_UNIT_ABBREVIATION_LENGTH = 10;
const MAX_SEARCH_LENGTH = 100;

const NAME_NOTE =
  'Trimmed, with each run of spaces inside made one. Unique in your business ignoring case. A deactivated unit keeps its name.';
const ABBREVIATION_NOTE = 'The short form shown beside quantities, such as kg. Need not be unique.';

export const listUnitsQuery = paginationQuery.extend({
  isActive: queryBoolean()
    .optional()
    .meta({ description: 'true for active units only, false for deactivated units only.' }),
  search: requiredText(MAX_SEARCH_LENGTH).optional().meta({
    description: 'Part of the name or the abbreviation, in any case.',
  }),
});

export const createUnitBody = z
  .strictObject({
    name: uniqueName(MAX_UNIT_NAME_LENGTH).meta({ description: NAME_NOTE }),
    abbreviation: requiredText(MAX_UNIT_ABBREVIATION_LENGTH).meta({
      description: ABBREVIATION_NOTE,
    }),
  })
  .meta({ id: 'CreateUnitBody', example: { name: 'Bottle', abbreviation: 'btl' } });

export const updateUnitBody = z
  .strictObject({
    name: uniqueName(MAX_UNIT_NAME_LENGTH).optional().meta({ description: NAME_NOTE }),
    abbreviation: requiredText(MAX_UNIT_ABBREVIATION_LENGTH)
      .optional()
      .meta({ description: ABBREVIATION_NOTE }),
  })
  .refine(
    (value) => value.name !== undefined || value.abbreviation !== undefined,
    'Must include name or abbreviation',
  )
  .meta({ id: 'UpdateUnitBody', example: { name: 'Glass bottle' } });

export type ListUnitsQuery = z.output<typeof listUnitsQuery>;
export type CreateUnitBody = z.output<typeof createUnitBody>;
export type UpdateUnitBody = z.output<typeof updateUnitBody>;
