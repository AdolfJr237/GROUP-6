import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Principal } from '../auth/index.js';
import { Roles } from '../auth/roles.decorator.js';
import type { Paginated } from '../common/pagination/index.js';
import {
  ApiErrorResponses,
  ApiPaginatedResponse,
  type ErrorExample,
} from '../common/swagger/index.js';
import { uuid } from '../common/validation/index.js';
import {
  type CreateSupplierBody,
  createSupplierBody,
  type ListSuppliersQuery,
  listSuppliersQuery,
  type Supplier,
  supplierResponse,
  type UpdateSupplierBody,
  updateSupplierBody,
} from './index.js';
import { SuppliersService } from './suppliers.service.js';

const SUPPLIER_EXAMPLE: Supplier = {
  id: '0190f1a2-7b3c-7d4e-8f50-123456789ac1',
  name: 'Acme Foods',
  contactName: 'Ada Obi',
  phone: '+234 801 555 0100',
  email: 'orders@acme.example',
  address: '12 Marina Road, Lagos',
  leadTimeDays: 5,
  notes: 'Delivers on Mondays and Thursdays.',
  isActive: true,
  createdAt: '2026-12-30T09:30:00.000Z',
  updatedAt: '2026-12-30T09:30:00.000Z',
};

const ID_INVALID: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'id', message: 'Must be a UUID' }],
};
const NAME_BLANK: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'name', message: 'Must not be blank' }],
};
const PHONE_INVALID: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'phone', message: 'Must contain only digits, spaces and + ( ) -' }],
};
const PHONE_NO_DIGIT: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'phone', message: 'Must contain at least one digit' }],
};
const EMAIL_INVALID: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'email', message: 'Must be an email address' }],
};
const LEAD_TIME_TOO_LONG: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'leadTimeDays', message: 'Must be at most 365' }],
};

const SCOPE_NOTE =
  "A supplier of another business answers 404, the same as an id that doesn't exist.";
const NAME_RULE =
  'Names are trimmed, with every run of whitespace inside (tabs and line breaks included) made one space, and accents stored composed (Unicode NFC). They are unique in your business ignoring case. A deactivated supplier keeps its name, so a name already taken answers 409 E_NAME_TAKEN. Emails may repeat.';

@ApiTags('suppliers')
@ApiBearerAuth()
@Controller('suppliers')
export class SuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get()
  @ApiOperation({
    summary: "List the business's suppliers",
    description:
      'Answers a page of the suppliers in your business, deactivated ones included, ordered by name ignoring case and then id. Filter by isActive, or by search, which matches part of the name, the contact name or the email in any case after tidying it like a name. Every role may call it.',
  })
  @ApiPaginatedResponse({
    description: 'A page of suppliers, with the total that match the filters.',
    item: supplierResponse,
    example: SUPPLIER_EXAMPLE,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_VALIDATION')
  list(
    @CurrentUser() principal: Principal,
    @Query({ schema: listSuppliersQuery }) payload: ListSuppliersQuery,
  ): Promise<Paginated<Supplier>> {
    return this.suppliers.list(principal.businessId, payload);
  }

  @Post()
  @Roles('owner', 'manager')
  @ApiOperation({
    summary: 'Create a supplier',
    description: `Adds an active supplier to your business. Only name is required: the text fields left out are stored as "" and leadTimeDays as 7. ${NAME_RULE} Owner and Manager only.`,
  })
  @ApiCreatedResponse({
    description: 'The supplier, ready for products and purchase orders to use.',
    standardSchema: supplierResponse,
    example: SUPPLIER_EXAMPLE,
  })
  @ApiErrorResponses(
    'E_UNAUTHENTICATED',
    NAME_BLANK,
    PHONE_INVALID,
    PHONE_NO_DIGIT,
    EMAIL_INVALID,
    LEAD_TIME_TOO_LONG,
    'E_NAME_TAKEN',
  )
  create(
    @CurrentUser() principal: Principal,
    @Body({ schema: createSupplierBody }) payload: CreateSupplierBody,
  ): Promise<Supplier> {
    return this.suppliers.create(principal.businessId, payload);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a supplier',
    description: `Answers one supplier of your business, active or not. ${SCOPE_NOTE} Every role may call it.`,
  })
  @ApiOkResponse({
    description: 'The supplier.',
    standardSchema: supplierResponse,
    example: SUPPLIER_EXAMPLE,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_NOT_FOUND', ID_INVALID)
  get(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
  ): Promise<Supplier> {
    return this.suppliers.get(principal.businessId, id);
  }

  @Patch(':id')
  @Roles('owner', 'manager')
  @ApiOperation({
    summary: "Change a supplier's details",
    description: `Changes only the fields sent; send at least one. Sending "" for contactName, phone, email, address or notes clears it, while name can never be blank. ${NAME_RULE} Changing only the case of the supplier's own name is fine. Works on a deactivated supplier too. ${SCOPE_NOTE} Owner and Manager only.`,
  })
  @ApiOkResponse({
    description: 'The supplier after the change.',
    standardSchema: supplierResponse,
    example: {
      ...SUPPLIER_EXAMPLE,
      phone: '+234 802 555 0199',
      leadTimeDays: 10,
      updatedAt: '2026-12-30T10:15:00.000Z',
    } satisfies Supplier,
  })
  @ApiErrorResponses(
    'E_UNAUTHENTICATED',
    'E_NOT_FOUND',
    'E_NAME_TAKEN',
    NAME_BLANK,
    EMAIL_INVALID,
    {
      code: 'E_VALIDATION',
      details: [{ field: '', message: 'Must include at least one field' }],
    },
    ID_INVALID,
  )
  update(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
    @Body({ schema: updateSupplierBody }) payload: UpdateSupplierBody,
  ): Promise<Supplier> {
    return this.suppliers.update(principal.businessId, id, payload);
  }

  @Post(':id/deactivate')
  @Roles('owner', 'manager')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Deactivate a supplier',
    description: [
      'Owner and Manager only. The supplier stays in lists and readable by id with isActive false, and keeps its name.',
      'Deactivating a supplier that is already deactivated changes nothing and answers 200 with the supplier.',
      SCOPE_NOTE,
    ].join(' '),
  })
  @ApiOkResponse({
    description: 'The supplier, now deactivated.',
    standardSchema: supplierResponse,
    example: {
      ...SUPPLIER_EXAMPLE,
      isActive: false,
      updatedAt: '2026-12-30T11:00:00.000Z',
    } satisfies Supplier,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_NOT_FOUND', ID_INVALID)
  deactivate(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
  ): Promise<Supplier> {
    return this.suppliers.deactivate(principal.businessId, id);
  }

  @Post(':id/activate')
  @Roles('owner', 'manager')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Activate a supplier again',
    description: [
      'Owner and Manager only.',
      'Activating a supplier that is already active changes nothing and answers 200 with the supplier.',
      SCOPE_NOTE,
    ].join(' '),
  })
  @ApiOkResponse({
    description: 'The supplier, now active.',
    standardSchema: supplierResponse,
    example: { ...SUPPLIER_EXAMPLE, updatedAt: '2026-12-30T11:30:00.000Z' } satisfies Supplier,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_NOT_FOUND', ID_INVALID)
  activate(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
  ): Promise<Supplier> {
    return this.suppliers.activate(principal.businessId, id);
  }
}
