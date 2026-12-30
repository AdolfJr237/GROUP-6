import { z } from 'zod';

export const categoryResponse = z
  .object({
    id: z.uuid().meta({ description: 'The category id.' }),
    name: z.string().meta({
      description:
        'Unique in the business ignoring case. Stored tidied: whitespace collapsed and accents composed (NFC). A deactivated category keeps its name.',
    }),
    isActive: z.boolean().meta({ description: 'false once deactivated.' }),
    createdAt: z.iso.datetime().meta({ description: 'When the category was created, in UTC.' }),
    updatedAt: z.iso.datetime().meta({ description: 'When the category last changed, in UTC.' }),
  })
  .meta({ id: 'Category' });

export type Category = z.output<typeof categoryResponse>;
