import { z } from 'zod';

export const unitResponse = z
  .object({
    id: z.uuid().meta({ description: 'The unit id.' }),
    name: z.string().meta({
      description:
        'Unique in the business ignoring case. Stored tidied: whitespace collapsed and accents composed (NFC). A deactivated unit keeps its name.',
    }),
    abbreviation: z.string().meta({ description: 'The short form shown beside quantities.' }),
    isActive: z.boolean().meta({ description: 'false once deactivated.' }),
    createdAt: z.iso.datetime().meta({ description: 'When the unit was created, in UTC.' }),
    updatedAt: z.iso.datetime().meta({ description: 'When the unit last changed, in UTC.' }),
  })
  .meta({ id: 'Unit' });

export type Unit = z.output<typeof unitResponse>;
