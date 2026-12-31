import { z } from 'zod';
import { MAX_EMAIL_LENGTH, MAX_NAME_LENGTH } from '../auth/index.js';
import {
  intRange,
  optionalText,
  optionalTidyText,
  paginationQuery,
  queryBoolean,
  requiredOr,
  searchText,
  uniqueName,
} from '../common/validation/index.js';
import {
  DEFAULT_LEAD_TIME_DAYS,
  MAX_LEAD_TIME_DAYS,
  MIN_LEAD_TIME_DAYS,
} from '../database/schema/index.js';

const MAX_SEARCH_LENGTH = 100;
const MAX_PHONE_LENGTH = 30;
const MAX_ADDRESS_LENGTH = 500;
const MAX_NOTES_LENGTH = 1000;

const PHONE_CHARACTERS = /^[0-9 +()-]*$/;
const DIGIT = /[0-9]/;
const PHONE_MESSAGE = 'Must contain only digits, spaces and + ( ) -';
const PHONE_DIGIT_MESSAGE = 'Must contain at least one digit';
const EMAIL_MESSAGE = 'Must be an email address';

const NAME_NOTE =
  'Trimmed, with every run of whitespace inside (tabs and line breaks included) made one space, and accents stored composed (Unicode NFC). Unique in your business ignoring case. A deactivated supplier keeps its name.';
const CONTACT_NAME_NOTE =
  'The person to ask for. Accents stored composed (NFC), any run of whitespace made one space, then trimmed; "" means none.';
const PHONE_NOTE =
  'Digits, spaces and + ( ) - only, with at least one digit. Trimmed; "" means none.';
const EMAIL_NOTE =
  'An email address, trimmed and lowercased, or "" for none. Need not be unique: two suppliers may share one.';
const ADDRESS_NOTE = 'Postal or street address. Trimmed; "" means none.';
const LEAD_TIME_NOTE = `Usual days from placing an order to receiving it, a whole number from ${MIN_LEAD_TIME_DAYS} to ${MAX_LEAD_TIME_DAYS}.`;
const NOTES_NOTE = 'Free text for the team. Trimmed; "" means none.';

function supplierPhone() {
  return optionalText(MAX_PHONE_LENGTH)
    .regex(PHONE_CHARACTERS, { message: PHONE_MESSAGE, abort: true })
    .refine((value) => value === '' || DIGIT.test(value), PHONE_DIGIT_MESSAGE);
}

// One string schema rather than a union with "", so Swagger shows a plain string and a bad value gets one message.
function supplierEmail() {
  return z
    .string({ error: requiredOr(EMAIL_MESSAGE) })
    .trim()
    .toLowerCase()
    .max(MAX_EMAIL_LENGTH, {
      message: `Must be at most ${MAX_EMAIL_LENGTH} characters`,
      abort: true,
    })
    .refine((value) => value === '' || z.regexes.email.test(value), EMAIL_MESSAGE);
}

function leadTimeDays() {
  return intRange({ min: MIN_LEAD_TIME_DAYS, max: MAX_LEAD_TIME_DAYS });
}

export const listSuppliersQuery = paginationQuery.extend({
  isActive: queryBoolean()
    .optional()
    .meta({ description: 'true for active suppliers only, false for deactivated suppliers only.' }),
  search: searchText(MAX_SEARCH_LENGTH).optional().meta({
    description:
      'Part of the name, the contact name or the email, in any case. Tidied like a name first, so a double space or a decomposed accent still matches a name.',
  }),
});

export const createSupplierBody = z
  .strictObject({
    name: uniqueName(MAX_NAME_LENGTH).meta({ description: NAME_NOTE }),
    contactName: optionalTidyText(MAX_NAME_LENGTH)
      .default('')
      .meta({ description: CONTACT_NAME_NOTE }),
    phone: supplierPhone().default('').meta({ description: PHONE_NOTE }),
    email: supplierEmail().default('').meta({ description: EMAIL_NOTE }),
    address: optionalText(MAX_ADDRESS_LENGTH).default('').meta({ description: ADDRESS_NOTE }),
    leadTimeDays: leadTimeDays()
      .default(DEFAULT_LEAD_TIME_DAYS)
      .meta({ description: `${LEAD_TIME_NOTE} Defaults to ${DEFAULT_LEAD_TIME_DAYS}.` }),
    notes: optionalText(MAX_NOTES_LENGTH).default('').meta({ description: NOTES_NOTE }),
  })
  .meta({
    id: 'CreateSupplierBody',
    example: {
      name: 'Acme Foods',
      contactName: 'Ada Obi',
      phone: '+234 801 555 0100',
      email: 'orders@acme.example',
      address: '12 Marina Road, Lagos',
      leadTimeDays: 5,
      notes: 'Delivers on Mondays and Thursdays.',
    },
  });

export const updateSupplierBody = z
  .strictObject({
    name: uniqueName(MAX_NAME_LENGTH).optional().meta({ description: NAME_NOTE }),
    contactName: optionalTidyText(MAX_NAME_LENGTH)
      .optional()
      .meta({ description: CONTACT_NAME_NOTE }),
    phone: supplierPhone().optional().meta({ description: PHONE_NOTE }),
    email: supplierEmail().optional().meta({ description: EMAIL_NOTE }),
    address: optionalText(MAX_ADDRESS_LENGTH).optional().meta({ description: ADDRESS_NOTE }),
    leadTimeDays: leadTimeDays().optional().meta({ description: LEAD_TIME_NOTE }),
    notes: optionalText(MAX_NOTES_LENGTH).optional().meta({ description: NOTES_NOTE }),
  })
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    'Must include at least one field',
  )
  .meta({ id: 'UpdateSupplierBody', example: { phone: '+234 802 555 0199', leadTimeDays: 10 } });

export type ListSuppliersQuery = z.output<typeof listSuppliersQuery>;
export type CreateSupplierBody = z.output<typeof createSupplierBody>;
export type UpdateSupplierBody = z.output<typeof updateSupplierBody>;
