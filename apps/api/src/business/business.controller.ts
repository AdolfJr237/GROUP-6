import { Body, Controller, Get, Patch } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Principal } from '../auth/index.js';
import { Roles } from '../auth/roles.decorator.js';
import { ApiErrorResponses, type ErrorExample } from '../common/swagger/index.js';
import {
  type Business,
  businessResponse,
  type UpdateBusinessBody,
  updateBusinessBody,
} from './index.js';
import { BusinessService } from './business.service.js';

const BUSINESS_EXAMPLE: Business = {
  id: '0190f1a2-7b3c-7d4e-8f50-123456789abd',
  name: 'Corner Shop',
  currency: 'NGN',
  currencyDigits: 2,
  timezone: 'Africa/Lagos',
  expiryWarningDays: 30,
  createdAt: '2026-12-29T09:30:00.000Z',
  updatedAt: '2026-12-29T09:30:00.000Z',
};

const EXPIRY_WARNING_DAYS_INVALID: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'expiryWarningDays', message: 'Must be at most 365' }],
};
const TIMEZONE_INVALID: ErrorExample = {
  code: 'E_VALIDATION',
  details: [
    {
      field: 'timezone',
      message: 'Must be a current IANA time zone name, such as Africa/Lagos',
    },
  ],
};
const CURRENCY_REFUSED: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: 'currency', message: 'Unknown field' }],
};
const NOTHING_TO_CHANGE: ErrorExample = {
  code: 'E_VALIDATION',
  details: [{ field: '', message: 'Must include name, timezone or expiryWarningDays' }],
};

@ApiTags('business')
@ApiBearerAuth()
@Controller('business')
export class BusinessController {
  constructor(private readonly business: BusinessService) {}

  @Get()
  @ApiOperation({
    summary: 'Get your business settings',
    description:
      "Answers the business you are signed in to: its name, its currency and that currency's decimal places, its time zone and its expiry warning window. Every role may call it.",
  })
  @ApiOkResponse({
    description: 'The business.',
    standardSchema: businessResponse,
    example: BUSINESS_EXAMPLE,
  })
  @ApiErrorResponses('E_UNAUTHENTICATED')
  get(@CurrentUser() principal: Principal): Promise<Business> {
    return this.business.get(principal.businessId);
  }

  @Patch()
  @Roles('owner')
  @ApiOperation({
    summary: 'Change your business settings',
    description:
      'Changes name, timezone, expiryWarningDays or any mix of them; send at least one. The currency is fixed at sign up, so the body has no currency field, and sending one answers 422 with "Unknown field" on currency. Only the Owner may call it.',
  })
  @ApiOkResponse({
    description: 'The business after the change.',
    standardSchema: businessResponse,
    example: {
      ...BUSINESS_EXAMPLE,
      name: 'Corner Shop Ikeja',
      expiryWarningDays: 45,
      updatedAt: '2026-12-29T10:15:00.000Z',
    },
  })
  @ApiErrorResponses(
    'E_UNAUTHENTICATED',
    EXPIRY_WARNING_DAYS_INVALID,
    TIMEZONE_INVALID,
    CURRENCY_REFUSED,
    NOTHING_TO_CHANGE,
  )
  update(
    @CurrentUser() principal: Principal,
    @Body({ schema: updateBusinessBody }) payload: UpdateBusinessBody,
  ): Promise<Business> {
    return this.business.update(principal.businessId, payload);
  }
}
