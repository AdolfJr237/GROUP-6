import { Public } from '@nestjs/authentication';
import { Body, Controller, Get, Module, Param, Post, Query } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { ApiErrorResponses, ApiPaginatedResponse } from '../../src/common/swagger/index.js';
import { type Paginated, toPaginated } from '../../src/common/pagination/index.js';
import {
  dateOnly,
  nonNegativeInt,
  type PaginationQuery,
  paginationQuery,
  requiredText,
  uuid,
} from '../../src/common/validation/index.js';
import type { Database } from '../../src/database/database.types.js';

export const probeItem = z.object({ id: uuid(), name: requiredText() }).meta({ id: 'ProbeItem' });

export const createProbeBody = z.strictObject({
  name: requiredText(20),
  quantity: nonNegativeInt(),
  expiresOn: dateOnly(),
  lines: z
    .array(z.strictObject({ productId: uuid() }))
    .max(100, 'Must have at most 100 items')
    .optional(),
});

export type CreateProbeBody = z.output<typeof createProbeBody>;

@Public()
@Controller('probe')
class ConventionsProbeController {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  @Get()
  @ApiPaginatedResponse({
    description: 'A page of probe items.',
    item: probeItem,
    example: { id: '0190f1a2-7b3c-7d4e-8f50-123456789abc', name: 'Rice 5kg' },
  })
  @ApiErrorResponses('E_VALIDATION')
  list(@Query({ schema: paginationQuery }) payload: PaginationQuery): Paginated<never> {
    return toPaginated([], 0, payload);
  }

  @Post()
  @ApiErrorResponses(
    { code: 'E_VALIDATION', details: [{ field: 'name', message: 'Must not be blank' }] },
    'E_CONFLICT',
    { code: 'E_CONFLICT', message: 'A probe with this name already exists.' },
  )
  create(@Body({ schema: createProbeBody }) payload: CreateProbeBody): CreateProbeBody {
    return payload;
  }

  @Get('database-error')
  async databaseError(): Promise<never> {
    // A savepoint, so the failed statement leaves the test transaction usable.
    await this.db.transaction((tx) => tx.execute(sql`select * from no_such_table`));
    throw new Error('The query above should have failed');
  }

  @Get(':id')
  @ApiErrorResponses({
    code: 'E_VALIDATION',
    details: [{ field: 'id', message: 'Must be a UUID' }],
  })
  get(@Param('id', { schema: uuid() }) id: string): { id: string } {
    return { id };
  }
}

@Module({ controllers: [ConventionsProbeController] })
export class ConventionsProbeModule {}
