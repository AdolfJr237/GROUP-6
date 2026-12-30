import { z } from 'zod';
import { USER_ROLES } from '../database/schema/index.js';

export const userResponse = z
  .object({
    id: z.uuid().meta({ description: 'The user id.' }),
    email: z.email().meta({ description: 'Sign in email, trimmed and lowercased.' }),
    fullName: z.string().meta({ description: 'The name shown in the app.' }),
    role: z.enum(USER_ROLES).meta({ description: 'What the user may do in their business.' }),
    isActive: z
      .boolean()
      .meta({ description: 'false once deactivated. A deactivated user cannot sign in.' }),
    passwordChangeRequired: z.boolean().meta({
      description:
        'true after the Owner sets a password, until the user picks their own. The web app sends them to the change password screen.',
    }),
    createdAt: z.iso.datetime().meta({ description: 'When the user was created, in UTC.' }),
    updatedAt: z.iso.datetime().meta({ description: 'When the user last changed, in UTC.' }),
  })
  .meta({ id: 'User' });

export type User = z.output<typeof userResponse>;
