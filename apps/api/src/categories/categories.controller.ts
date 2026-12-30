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
import { CategoriesService } from './categories.service.js';
import {
  type Category,
  categoryResponse,
  type CreateCategoryBody,
  createCategoryBody,
  type ListCategoriesQuery,
  listCategoriesQuery,
  type UpdateCategoryBody,
  updateCategoryBody,
} from './index.js';

const CATEGORY_EXAMPLE: Category = {
  id: '0190f1a2-7b3c-7d4e-8f50-123456789ac5',
  name: 'Beverages',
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
const NAME_REQUIRED: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'name', message: 'Required' }],
};

const SCOPE_NOTE =
  "A category of another business answers 404, the same as an id that doesn't exist.";
const NAME_RULE =
  'Names are trimmed, with every run of whitespace inside (tabs and line breaks included) made one space, and accents stored composed (Unicode NFC). They are unique in your business ignoring case. A deactivated category keeps its name, so a name already taken answers 409 E_NAME_TAKEN.';

@ApiTags('categories')
@ApiBearerAuth()
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  @ApiOperation({
    summary: "List the business's categories",
    description:
      'Answers a page of the product categories in your business, deactivated ones included, ordered by name ignoring case and then id. Filter by isActive, or by search, which matches part of the name in any case after tidying it like a name. Every role may call it.',
  })
  @ApiPaginatedResponse({
    description: 'A page of categories, with the total that match the filters.',
    item: categoryResponse,
    example: CATEGORY_EXAMPLE,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_VALIDATION')
  list(
    @CurrentUser() principal: Principal,
    @Query({ schema: listCategoriesQuery }) payload: ListCategoriesQuery,
  ): Promise<Paginated<Category>> {
    return this.categories.list(principal.businessId, payload);
  }

  @Post()
  @Roles('owner', 'manager')
  @ApiOperation({
    summary: 'Create a category',
    description: `Adds an active product category to your business. ${NAME_RULE} Owner and Manager only.`,
  })
  @ApiCreatedResponse({
    description: 'The category, ready for products to use.',
    standardSchema: categoryResponse,
    example: CATEGORY_EXAMPLE,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', NAME_BLANK, 'E_NAME_TAKEN')
  create(
    @CurrentUser() principal: Principal,
    @Body({ schema: createCategoryBody }) payload: CreateCategoryBody,
  ): Promise<Category> {
    return this.categories.create(principal.businessId, payload);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a category',
    description: `Answers one category of your business, active or not. ${SCOPE_NOTE} Every role may call it.`,
  })
  @ApiOkResponse({
    description: 'The category.',
    standardSchema: categoryResponse,
    example: CATEGORY_EXAMPLE,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_NOT_FOUND', ID_INVALID)
  get(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
  ): Promise<Category> {
    return this.categories.get(principal.businessId, id);
  }

  @Patch(':id')
  @Roles('owner', 'manager')
  @ApiOperation({
    summary: 'Rename a category',
    description: `Changes the name, which is required. ${NAME_RULE} Changing only the case of the category's own name is fine. Works on a deactivated category too. ${SCOPE_NOTE} Owner and Manager only.`,
  })
  @ApiOkResponse({
    description: 'The category after the change.',
    standardSchema: categoryResponse,
    example: {
      ...CATEGORY_EXAMPLE,
      name: 'Soft drinks',
      updatedAt: '2026-12-30T10:15:00.000Z',
    } satisfies Category,
  })
  @ApiErrorResponses(
    'E_UNAUTHENTICATED',
    'E_NOT_FOUND',
    'E_NAME_TAKEN',
    NAME_BLANK,
    NAME_REQUIRED,
    ID_INVALID,
  )
  update(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
    @Body({ schema: updateCategoryBody }) payload: UpdateCategoryBody,
  ): Promise<Category> {
    return this.categories.update(principal.businessId, id, payload);
  }

  @Post(':id/deactivate')
  @Roles('owner', 'manager')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Deactivate a category',
    description: [
      'Owner and Manager only. The category stays in lists and readable by id with isActive false, and keeps its name.',
      'While any product, active or deactivated, belongs to the category it cannot be deactivated: 409 E_IN_USE, and nothing changes. Move those products to another category first.',
      'Deactivating a category that is already deactivated changes nothing and answers 200 with the category.',
      SCOPE_NOTE,
    ].join(' '),
  })
  @ApiOkResponse({
    description: 'The category, now deactivated.',
    standardSchema: categoryResponse,
    example: {
      ...CATEGORY_EXAMPLE,
      isActive: false,
      updatedAt: '2026-12-30T11:00:00.000Z',
    } satisfies Category,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_NOT_FOUND', 'E_IN_USE', ID_INVALID)
  deactivate(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
  ): Promise<Category> {
    return this.categories.deactivate(principal.businessId, id);
  }

  @Post(':id/activate')
  @Roles('owner', 'manager')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Activate a category again',
    description: [
      'Owner and Manager only.',
      'Activating a category that is already active changes nothing and answers 200 with the category.',
      SCOPE_NOTE,
    ].join(' '),
  })
  @ApiOkResponse({
    description: 'The category, now active.',
    standardSchema: categoryResponse,
    example: { ...CATEGORY_EXAMPLE, updatedAt: '2026-12-30T11:30:00.000Z' } satisfies Category,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_NOT_FOUND', ID_INVALID)
  activate(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
  ): Promise<Category> {
    return this.categories.activate(principal.businessId, id);
  }
}
