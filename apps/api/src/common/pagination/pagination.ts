import { z } from 'zod';
import { MAX_LIMIT, MAX_PAGE, type PaginationQuery } from '../validation/index.js';

export const pageMetaSchema = z
  .object({
    page: z.int().min(1).max(MAX_PAGE).meta({ description: 'The page that was asked for.' }),
    limit: z.int().min(1).max(MAX_LIMIT).meta({ description: 'The page size that was asked for.' }),
    total: z.int().min(0).meta({ description: 'Matching items across all pages.' }),
  })
  .meta({ id: 'PageMeta' });

export type PageMeta = z.output<typeof pageMetaSchema>;

export interface Paginated<T> {
  data: T[];
  meta: PageMeta;
}

export function paginatedSchema<T extends z.ZodType>(item: T) {
  return z.object({ data: z.array(item), meta: pageMetaSchema });
}

export function pageOffset({ page, limit }: PaginationQuery): number {
  return (page - 1) * limit;
}

export function toPaginated<T>(
  data: T[],
  total: number,
  { page, limit }: PaginationQuery,
): Paginated<T> {
  return { data, meta: { page, limit, total } };
}
