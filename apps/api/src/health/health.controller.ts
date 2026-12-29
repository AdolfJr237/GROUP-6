import { Controller, Get, HttpStatus, Inject, Res } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type pg from 'pg';
import { PG_POOL } from '../database/database.module.js';
import {
  type HealthLive,
  type HealthReady,
  healthLiveResponse,
  healthReadyResponse,
} from './index.js';

@ApiTags('health')
@Public()
@Controller('health')
export class HealthController {
  constructor(@Inject(PG_POOL) private readonly pool: pg.Pool) {}

  @Get('live')
  @ApiOperation({
    summary: 'Liveness check',
    description:
      'Answers as long as the process runs, without touching the database. The Docker healthcheck calls it.',
  })
  @ApiOkResponse({
    description: 'The process is up.',
    standardSchema: healthLiveResponse,
    example: { status: 'ok' },
  })
  live(): HealthLive {
    return { status: 'ok' };
  }

  @Get()
  @ApiOperation({
    summary: 'Readiness check',
    description:
      'Pings the database. Unlike every other endpoint, a failure answers 503 with the same health body instead of the standard error shape, so a status page can read status and database either way.',
  })
  @ApiOkResponse({
    description: 'The API and the database are up.',
    standardSchema: healthReadyResponse,
    example: { status: 'ok', database: 'up' },
  })
  @ApiServiceUnavailableResponse({
    description: 'The database did not answer. The body is the health body, not the error shape.',
    standardSchema: healthReadyResponse,
    example: { status: 'error', database: 'down' },
  })
  async ready(@Res({ passthrough: true }) res: Response): Promise<HealthReady> {
    try {
      await this.pool.query('SELECT 1');
      return { status: 'ok', database: 'up' };
    } catch {
      // Set here, not thrown, so the exception filter never rewrites the health body.
      res.status(HttpStatus.SERVICE_UNAVAILABLE);
      return { status: 'error', database: 'down' };
    }
  }
}
