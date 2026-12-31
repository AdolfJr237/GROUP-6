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
  type CreateUnitBody,
  createUnitBody,
  type ListUnitsQuery,
  listUnitsQuery,
  type Unit,
  unitResponse,
  type UpdateUnitBody,
  updateUnitBody,
} from './index.js';
import { UnitsService } from './units.service.js';

const UNIT_EXAMPLE: Unit = {
  id: '0190f1a2-7b3c-7d4e-8f50-123456789abe',
  name: 'Bottle',
  abbreviation: 'btl',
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

const SCOPE_NOTE = "A unit of another business answers 404, the same as an id that doesn't exist.";
const NAME_RULE =
  'Names are trimmed, with every run of whitespace inside (tabs and line breaks included) made one space, and accents stored composed (Unicode NFC). They are unique in your business ignoring case. A deactivated unit keeps its name, so a name already taken answers 409 E_NAME_TAKEN. Abbreviations are tidied like names (NFC, every run of whitespace inside made one space, trimmed), and may repeat across units.';

@ApiTags('units')
@ApiBearerAuth()
@Controller('units')
export class UnitsController {
  constructor(private readonly units: UnitsService) {}

  @Get()
  @ApiOperation({
    summary: "List the business's units",
    description:
      'Answers a page of the units of measure in your business, deactivated ones included, ordered by name ignoring case and then id. Filter by isActive, or by search, which matches part of the name or the abbreviation in any case after tidying it like a name. Every role may call it.',
  })
  @ApiPaginatedResponse({
    description: 'A page of units, with the total that match the filters.',
    item: unitResponse,
    example: UNIT_EXAMPLE,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_VALIDATION')
  list(
    @CurrentUser() principal: Principal,
    @Query({ schema: listUnitsQuery }) payload: ListUnitsQuery,
  ): Promise<Paginated<Unit>> {
    return this.units.list(principal.businessId, payload);
  }

  @Post()
  @Roles('owner', 'manager')
  @ApiOperation({
    summary: 'Create a unit',
    description: `Adds an active unit of measure to your business. ${NAME_RULE} Owner and Manager only.`,
  })
  @ApiCreatedResponse({
    description: 'The unit, ready for products to use.',
    standardSchema: unitResponse,
    example: UNIT_EXAMPLE,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', NAME_BLANK, 'E_NAME_TAKEN')
  create(
    @CurrentUser() principal: Principal,
    @Body({ schema: createUnitBody }) payload: CreateUnitBody,
  ): Promise<Unit> {
    return this.units.create(principal.businessId, payload);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a unit',
    description: `Answers one unit of your business, active or not. ${SCOPE_NOTE} Every role may call it.`,
  })
  @ApiOkResponse({ description: 'The unit.', standardSchema: unitResponse, example: UNIT_EXAMPLE })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_NOT_FOUND', ID_INVALID)
  get(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
  ): Promise<Unit> {
    return this.units.get(principal.businessId, id);
  }

  @Patch(':id')
  @Roles('owner', 'manager')
  @ApiOperation({
    summary: "Change a unit's name or abbreviation",
    description: `Changes name, abbreviation or both; send at least one. ${NAME_RULE} Changing only the case of the unit's own name is fine. Works on a deactivated unit too. ${SCOPE_NOTE} Owner and Manager only.`,
  })
  @ApiOkResponse({
    description: 'The unit after the change.',
    standardSchema: unitResponse,
    example: {
      ...UNIT_EXAMPLE,
      name: 'Glass bottle',
      updatedAt: '2026-12-30T10:15:00.000Z',
    } satisfies Unit,
  })
  @ApiErrorResponses(
    'E_UNAUTHENTICATED',
    'E_NOT_FOUND',
    'E_NAME_TAKEN',
    NAME_BLANK,
    {
      code: 'E_VALIDATION',
      details: [{ field: '', message: 'Must include name or abbreviation' }],
    },
    ID_INVALID,
  )
  update(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
    @Body({ schema: updateUnitBody }) payload: UpdateUnitBody,
  ): Promise<Unit> {
    return this.units.update(principal.businessId, id, payload);
  }

  @Post(':id/deactivate')
  @Roles('owner', 'manager')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Deactivate a unit',
    description: [
      'Owner and Manager only. The unit stays in lists and readable by id with isActive false, and keeps its name.',
      'While any product, active or deactivated, uses the unit it cannot be deactivated: 409 E_IN_USE, and nothing changes. Move those products to another unit first.',
      'Deactivating a unit that is already deactivated changes nothing and answers 200 with the unit.',
      SCOPE_NOTE,
    ].join(' '),
  })
  @ApiOkResponse({
    description: 'The unit, now deactivated.',
    standardSchema: unitResponse,
    example: {
      ...UNIT_EXAMPLE,
      isActive: false,
      updatedAt: '2026-12-30T11:00:00.000Z',
    } satisfies Unit,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_NOT_FOUND', 'E_IN_USE', ID_INVALID)
  deactivate(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
  ): Promise<Unit> {
    return this.units.deactivate(principal.businessId, id);
  }

  @Post(':id/activate')
  @Roles('owner', 'manager')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Activate a unit again',
    description: [
      'Owner and Manager only.',
      'Activating a unit that is already active changes nothing and answers 200 with the unit.',
      SCOPE_NOTE,
    ].join(' '),
  })
  @ApiOkResponse({
    description: 'The unit, now active.',
    standardSchema: unitResponse,
    example: { ...UNIT_EXAMPLE, updatedAt: '2026-12-30T11:30:00.000Z' } satisfies Unit,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_NOT_FOUND', ID_INVALID)
  activate(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
  ): Promise<Unit> {
    return this.units.activate(principal.businessId, id);
  }
}
