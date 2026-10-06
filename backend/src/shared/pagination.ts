import { z } from 'zod';
import type { PaginationParams, PaginatedResponse } from '@printsync/shared-types';
import { AppError } from './errors.js';

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export function parsePaginationQuery(query: unknown): PaginationParams {
  const parsed = paginationQuerySchema.safeParse(query);
  if (!parsed.success) {
    throw new AppError(400, 'INVALID_PAGINATION', 'Invalid pagination parameters.');
  }
  return parsed.data;
}

export function calculateRange(page: number, limit: number): { start: number; end: number } {
  const start = (page - 1) * limit;
  const end = start + limit - 1;
  return { start, end };
}

export function createPaginatedResponse<T>(
  data: T[],
  total: number,
  page: number,
  limit: number,
): PaginatedResponse<T> {
  return { data, total, page, limit };
}

/** Rows per request when reading a whole table for an export. PostgREST's own ceiling. */
export const EXPORT_PAGE_SIZE = 1000;

/**
 * A guard, not a limit anyone should reach: 1,000 pages of 1,000 rows is a
 * million records. It exists so a caller that somehow never returns a short
 * page cannot spin forever.
 */
const MAX_EXPORT_PAGES = 1000;

/**
 * Read **every** row, not just the first page.
 *
 * PostgREST caps an un-ranged read at its `max-rows` setting — 1,000 by default
 * — and it does so **silently**. A branch with 1,400 sales gets a 1,000-row
 * export that reports complete success: no error, no warning, and 400 sales
 * missing from a backup. On a paginated screen that behaviour is correct; on an
 * export it is data loss with nothing attached to it.
 *
 * So an export pages explicitly with `.range()` until a page comes back short.
 *
 * ⚠ The caller owns the ordering, and it must be a **total** order — add a
 * unique tiebreaker such as `id`, because offset paging over a sort with
 * duplicates can return a row twice and skip another. See `exportOrders` for
 * why the exports read ascending and reverse afterwards.
 */
export async function fetchAllPages<T>(
  load: (start: number, end: number) => Promise<T[]>,
  pageSize: number = EXPORT_PAGE_SIZE,
  maxPages: number = MAX_EXPORT_PAGES,
): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; page < maxPages; page += 1) {
    const start = page * pageSize;
    const batch = await load(start, start + pageSize - 1);
    rows.push(...batch);
    // A short page is the end of the table.
    if (batch.length < pageSize) return rows;
  }
  throw new AppError(
    503,
    'EXPORT_TOO_LARGE',
    "We couldn't finish this export because there is too much data to download at once. Please contact your administrator.",
  );
}
