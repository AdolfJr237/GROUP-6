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
import { DEFAULT_LEAD_TIME_DAYS } from '../database/schema/index.js';
import {
  type CreateProductBody,
  createProductBody,
  type ListProductsQuery,
  listProductsQuery,
  type Product,
  productResponse,
  type UpdateProductBody,
  updateProductBody,
} from './index.js';
import { ProductsService } from './products.service.js';

const PRODUCT_EXAMPLE: Product = {
  id: '0190f1a2-7b3c-7d4e-8f50-123456789ad1',
  sku: 'NDL-CHK-70',
  name: 'Instant Noodles, Chicken 70g',
  description: 'Carton of 40 packs.',
  categoryId: '0190f1a2-7b3c-7d4e-8f50-123456789ac5',
  categoryName: 'Dry Foods',
  unitId: '0190f1a2-7b3c-7d4e-8f50-123456789ab7',
  unitName: 'Carton',
  unitAbbreviation: 'ctn',
  sellingPrice: 1250000,
  costPrice: 1100000,
  preferredSupplierId: '0190f1a2-7b3c-7d4e-8f50-123456789ac1',
  preferredSupplierName: 'Acme Foods',
  leadTimeDays: 5,
  leadTimeSource: 'supplier',
  tracksExpiry: true,
  shelfLifeDays: 180,
  reorderLevel: 20,
  onHand: 15,
  isActive: true,
  createdAt: '2026-12-30T09:30:00.000Z',
  updatedAt: '2026-12-30T09:30:00.000Z',
};

const ID_INVALID: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'id', message: 'Must be a UUID' }],
};
const SKU_BLANK: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'sku', message: 'Must not be blank' }],
};
const PRICE_NEGATIVE: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'sellingPrice', message: 'Must be zero or more' }],
};
const CATEGORY_INACTIVE: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'categoryId', message: 'Must be an active category of your business' }],
};
const UNIT_INACTIVE: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'unitId', message: 'Must be an active unit of your business' }],
};
const SUPPLIER_INACTIVE: ErrorExample = {
  code: 'E_VALIDATION',
  details: [
    { field: 'preferredSupplierId', message: 'Must be an active supplier of your business' },
  ],
};
const LIST_FILTER_INVALID: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'categoryId', message: 'Must be a UUID' }],
};
const LOW_STOCK_INVALID: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'lowStock', message: 'Must be true or false' }],
};

const SCOPE_NOTE =
  "A product of another business answers 404, the same as an id that doesn't exist.";
const PRICE_RULE =
  "Prices are whole numbers in the currency's ISO 4217 minor units: divide by 10 to the power of the business's currencyDigits for the amount.";
const REFERENCE_RULE =
  'categoryId, unitId and preferredSupplierId must each name an active record of your business: an unknown id, another business\'s id or a deactivated record answers 422 on that field. "" means no category or no preferred supplier.';
const LEAD_TIME_RULE = `leadTimeDays in the answer is the lead time in force: the product's own, else its preferred supplier's, else ${DEFAULT_LEAD_TIME_DAYS}, and leadTimeSource says which.`;
const ON_HAND_RULE =
  "onHand is the quantity left across all the product's batches, in its unit, or 0 when it has none.";
const UNIT_LOCK_RULE =
  "A product's unit cannot change once it has any batch, even one with nothing left: a different unitId answers 409 E_PRODUCT_HAS_STOCK and changes nothing. Sending its current unit again is fine.";
const SKU_RULE =
  'SKUs and names are tidied (accents composed, any run of whitespace made one space, trimmed). SKUs are unique in your business ignoring case. A deactivated product keeps its SKU, so a SKU already taken answers 409 E_SKU_TAKEN. Product names may repeat.';

@ApiTags('products')
@ApiBearerAuth()
@Controller('products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  @ApiOperation({
    summary: "List the business's products",
    description:
      'Answers a page of the products in your business, deactivated ones included, ordered by name ignoring case and then id, each with its category, unit and preferred supplier names and its onHand. Filter by isActive, categoryId, supplierId (the preferred supplier), lowStock (true for onHand at or below the reorder level, false for above it), or search, which matches part of the name or the SKU in any case. Every role may call it.',
  })
  @ApiPaginatedResponse({
    description: 'A page of products, with the total that match the filters.',
    item: productResponse,
    example: PRODUCT_EXAMPLE,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_VALIDATION', LIST_FILTER_INVALID, LOW_STOCK_INVALID)
  list(
    @CurrentUser() principal: Principal,
    @Query({ schema: listProductsQuery }) payload: ListProductsQuery,
  ): Promise<Paginated<Product>> {
    return this.products.list(principal.businessId, payload);
  }

  @Post()
  @Roles('owner', 'manager')
  @ApiOperation({
    summary: 'Create a product',
    description: [
      'Adds an active product to your business. sku, name, unitId and sellingPrice are required; description is stored as "", categoryId and preferredSupplierId as none, costPrice, shelfLifeDays and reorderLevel as 0 and tracksExpiry as false when left out.',
      'Leave leadTimeDays out to follow the preferred supplier.',
      PRICE_RULE,
      REFERENCE_RULE,
      LEAD_TIME_RULE,
      SKU_RULE,
      'Owner and Manager only.',
    ].join(' '),
  })
  @ApiCreatedResponse({
    description: 'The product, with its category, unit and preferred supplier names.',
    standardSchema: productResponse,
    example: PRODUCT_EXAMPLE,
  })
  @ApiErrorResponses(
    'E_UNAUTHENTICATED',
    SKU_BLANK,
    PRICE_NEGATIVE,
    CATEGORY_INACTIVE,
    UNIT_INACTIVE,
    SUPPLIER_INACTIVE,
    'E_SKU_TAKEN',
  )
  create(
    @CurrentUser() principal: Principal,
    @Body({ schema: createProductBody }) payload: CreateProductBody,
  ): Promise<Product> {
    return this.products.create(principal.businessId, payload);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a product',
    description: `Answers one product of your business, active or not, with its category, unit and preferred supplier names. ${ON_HAND_RULE} ${LEAD_TIME_RULE} ${SCOPE_NOTE} Every role may call it.`,
  })
  @ApiOkResponse({
    description: 'The product.',
    standardSchema: productResponse,
    example: PRODUCT_EXAMPLE,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_NOT_FOUND', ID_INVALID)
  get(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
  ): Promise<Product> {
    return this.products.get(principal.businessId, id);
  }

  @Patch(':id')
  @Roles('owner', 'manager')
  @ApiOperation({
    summary: "Change a product's details",
    description: [
      'Changes only the fields sent; send at least one. Sending "" for description clears it, "" for categoryId or preferredSupplierId removes the category or the preferred supplier, and null for leadTimeDays makes the product follow its preferred supplier again.',
      'Only the categoryId, unitId and preferredSupplierId sent are checked.',
      REFERENCE_RULE,
      UNIT_LOCK_RULE,
      PRICE_RULE,
      SKU_RULE,
      "Changing only the case of the product's own SKU is fine. Works on a deactivated product too.",
      SCOPE_NOTE,
      'Owner and Manager only.',
    ].join(' '),
  })
  @ApiOkResponse({
    description: 'The product after the change.',
    standardSchema: productResponse,
    example: {
      ...PRODUCT_EXAMPLE,
      sellingPrice: 1300000,
      reorderLevel: 30,
      updatedAt: '2026-12-30T10:15:00.000Z',
    } satisfies Product,
  })
  @ApiErrorResponses(
    'E_UNAUTHENTICATED',
    'E_NOT_FOUND',
    'E_SKU_TAKEN',
    'E_PRODUCT_HAS_STOCK',
    SKU_BLANK,
    CATEGORY_INACTIVE,
    UNIT_INACTIVE,
    SUPPLIER_INACTIVE,
    {
      code: 'E_VALIDATION',
      details: [{ field: '', message: 'Must include at least one field' }],
    },
    ID_INVALID,
  )
  update(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
    @Body({ schema: updateProductBody }) payload: UpdateProductBody,
  ): Promise<Product> {
    return this.products.update(principal.businessId, id, payload);
  }

  @Post(':id/deactivate')
  @Roles('owner', 'manager')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Deactivate a product',
    description: [
      'Owner and Manager only. The product stays in lists and readable by id with isActive false, and keeps its SKU.',
      'Deactivating a product that is already deactivated changes nothing and answers 200 with the product.',
      SCOPE_NOTE,
    ].join(' '),
  })
  @ApiOkResponse({
    description: 'The product, now deactivated.',
    standardSchema: productResponse,
    example: {
      ...PRODUCT_EXAMPLE,
      isActive: false,
      updatedAt: '2026-12-30T11:00:00.000Z',
    } satisfies Product,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_NOT_FOUND', ID_INVALID)
  deactivate(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
  ): Promise<Product> {
    return this.products.deactivate(principal.businessId, id);
  }

  @Post(':id/activate')
  @Roles('owner', 'manager')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Activate a product again',
    description: [
      'Owner and Manager only.',
      'Activating a product that is already active changes nothing and answers 200 with the product.',
      SCOPE_NOTE,
    ].join(' '),
  })
  @ApiOkResponse({
    description: 'The product, now active.',
    standardSchema: productResponse,
    example: { ...PRODUCT_EXAMPLE, updatedAt: '2026-12-30T11:30:00.000Z' } satisfies Product,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_NOT_FOUND', ID_INVALID)
  activate(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
  ): Promise<Product> {
    return this.products.activate(principal.businessId, id);
  }
}
