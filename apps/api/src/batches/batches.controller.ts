import { Controller, Get, Param, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Principal } from '../auth/index.js';
import type { Paginated } from '../common/pagination/index.js';
import {
  ApiErrorResponses,
  ApiPaginatedResponse,
  type ErrorExample,
} from '../common/swagger/index.js';
import { uuid } from '../common/validation/index.js';
import {
  BATCH_EXAMPLE,
  type Batch,
  batchResponse,
  type ListBatchesQuery,
  listBatchesQuery,
} from './index.js';
import { BatchesService } from './batches.service.js';

const ID_INVALID: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'id', message: 'Must be a UUID' }],
};
const LIST_FILTER_INVALID: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'expiringWithinDays', message: 'Must be at most 365' }],
};

const TODAY_NOTE = "Today means today in the business's time zone.";
const SCOPE_NOTE = "A batch of another business answers 404, the same as an id that doesn't exist.";

@ApiTags('batches')
@ApiBearerAuth()
@Controller('batches')
export class BatchesController {
  constructor(private readonly batches: BatchesService) {}

  @Get()
  @ApiOperation({
    summary: "List the business's batches",
    description: [
      'Answers a page of the batches in your business, empty ones included, each with its product, unit and supplier.',
      'Ordered first expiry first (FEFO): by expiry date, batches with no expiry date last, then by received date, then by id.',
      'Filter by productId, supplierId, inStock, expired or expiringWithinDays; the filters combine.',
      TODAY_NOTE,
      'Every role may call it.',
    ].join(' '),
  })
  @ApiPaginatedResponse({
    description: 'A page of batches, with the total that match the filters.',
    item: batchResponse,
    example: BATCH_EXAMPLE,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_VALIDATION', LIST_FILTER_INVALID)
  list(
    @CurrentUser() principal: Principal,
    @Query({ schema: listBatchesQuery }) payload: ListBatchesQuery,
  ): Promise<Paginated<Batch>> {
    return this.batches.list(principal.businessId, payload);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a batch',
    description: `Answers one batch of your business, with its product, unit and supplier. ${SCOPE_NOTE} Every role may call it.`,
  })
  @ApiOkResponse({
    description: 'The batch.',
    standardSchema: batchResponse,
    example: BATCH_EXAMPLE,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED', 'E_NOT_FOUND', ID_INVALID)
  get(
    @CurrentUser() principal: Principal,
    @Param('id', { schema: uuid() }) id: string,
  ): Promise<Batch> {
    return this.batches.get(principal.businessId, id);
  }
}
