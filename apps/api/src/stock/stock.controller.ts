import { Controller, Get, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Principal } from '../auth/index.js';
import type { Paginated } from '../common/pagination/index.js';
import {
  ApiErrorResponses,
  ApiPaginatedResponse,
  type ErrorExample,
} from '../common/swagger/index.js';
import { type ListStockQuery, listStockQuery, type StockItem, stockItem } from './index.js';
import { StockService } from './stock.service.js';

const STOCK_ITEM_EXAMPLE: StockItem = {
  productId: '0190f1a2-7b3c-7d4e-8f50-123456789ad1',
  sku: 'NDL-CHK-70',
  name: 'Instant Noodles, Chicken 70g',
  unitAbbreviation: 'ctn',
  reorderLevel: 20,
  onHand: 15,
  nearestExpiry: '2027-03-31',
  stockValue: 16500000,
  isLowStock: true,
};

const LIST_FILTER_INVALID: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'lowStock', message: 'Must be true or false' }],
};

@ApiTags('stock')
@ApiBearerAuth()
@Controller('stock')
export class StockController {
  constructor(private readonly stock: StockService) {}

  @Get()
  @ApiOperation({
    summary: "List the business's stock levels",
    description: [
      'Answers a page of the products in your business, deactivated ones included, ordered by name ignoring case and then id, each with its stock: onHand sums the quantity left in its batches, nearestExpiry is the earliest expiry date among the batches with stock left, and stockValue sums the quantity left in each batch times its unit cost.',
      'A product with no batches answers onHand 0, nearestExpiry "" and stockValue 0. isLowStock is true when onHand is at or below the reorder level, so a product with no stock and a reorder level of 0 counts as low.',
      'Filter by isActive, categoryId, lowStock, or search, which matches part of the name or the SKU in any case. Every role may call it.',
    ].join(' '),
  })
  @ApiPaginatedResponse({
    description: 'A page of stock levels, with the total that match the filters.',
    item: stockItem,
    example: STOCK_ITEM_EXAMPLE,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_VALIDATION', LIST_FILTER_INVALID)
  list(
    @CurrentUser() principal: Principal,
    @Query({ schema: listStockQuery }) payload: ListStockQuery,
  ): Promise<Paginated<StockItem>> {
    return this.stock.list(principal.businessId, payload);
  }
}
