import { Body, Controller, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiCreatedResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Principal } from '../auth/index.js';
import { BATCH_EXAMPLE, type Batch, batchResponse } from '../batches/index.js';
import { ApiErrorResponses, type ErrorExample } from '../common/swagger/index.js';
import { type CreateReceiptBody, createReceiptBody } from './index.js';
import { EXPIRY_MESSAGES } from './receipt-rules.js';
import { ReceivingService } from './receiving.service.js';

const invalid = (field: string, message: string): ErrorExample => ({
  code: 'E_VALIDATION',
  details: [{ field, message }],
});

@ApiTags('stock')
@ApiBearerAuth()
@Controller('stock')
export class ReceivingController {
  constructor(private readonly receiving: ReceivingService) {}

  @Post('receipts')
  @ApiOperation({
    summary: 'Receive stock',
    description: [
      'Records stock that arrived as a new batch of an active product of your business, with a receipt movement by the caller, both in one transaction. Only productId and quantity are required.',
      "Left out: unitCost is the product's cost price; receivedDate is today in the business's time zone; batchCode is generated as B-YYYYMMDD-XXXX; supplierId is the product's preferred supplier while it is active, else none.",
      'receivedDate must not be after today.',
      'When the product tracks expiry, expiryDate must be on or after receivedDate; left out, it is receivedDate plus the shelf life, and a product with no shelf life needs one. A product that does not track expiry takes none.',
      'A batch code already used by another batch of the product, in any case, answers 409 E_BATCH_CODE_TAKEN.',
      'Every role may call it.',
    ].join(' '),
  })
  @ApiCreatedResponse({
    description: 'The new batch, with its product, unit and supplier.',
    standardSchema: batchResponse,
    example: BATCH_EXAMPLE,
  })
  @ApiErrorResponses(
    'E_UNAUTHENTICATED',
    invalid('productId', 'Must be an active product of your business'),
    invalid('quantity', 'Must be at least 1'),
    invalid('receivedDate', 'Must not be in the future'),
    invalid('expiryDate', EXPIRY_MESSAGES.required),
    invalid('expiryDate', EXPIRY_MESSAGES.beforeReceived),
    invalid('expiryDate', EXPIRY_MESSAGES.notTracked),
    invalid('supplierId', 'Must be an active supplier of your business'),
    'E_BATCH_CODE_TAKEN',
  )
  receive(
    @CurrentUser() principal: Principal,
    @Body({ schema: createReceiptBody }) payload: CreateReceiptBody,
  ): Promise<Batch> {
    return this.receiving.receive(principal.businessId, principal.userId, payload);
  }
}
