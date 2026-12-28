import { z } from 'zod';

export const healthLiveResponse = z
  .object({ status: z.literal('ok').meta({ description: 'Always ok while the process runs.' }) })
  .meta({ id: 'HealthLive' });

export const healthReadyResponse = z
  .object({
    status: z.enum(['ok', 'error']).meta({ description: 'ok when every dependency is up.' }),
    database: z.enum(['up', 'down']).meta({ description: 'Whether Postgres answered a ping.' }),
  })
  .meta({ id: 'HealthReady' });

export type HealthLive = z.output<typeof healthLiveResponse>;
export type HealthReady = z.output<typeof healthReadyResponse>;
