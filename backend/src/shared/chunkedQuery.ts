/**
 * Splitting an `.in()` id list across several requests.
 *
 * PostgREST — the REST layer in front of the Supabase database — puts a
 * `.in('col', ids)` filter into the **query string**, and the request is
 * rejected outright once that URL pushes the server past its ~16 KB header
 * budget. It fails as an opaque `fetch failed`, not a 4xx, so a caller cannot
 * tell it apart from the network being down.
 *
 * Measured against the live project on 2026-10-06: **200 ids succeeds, 500 ids
 * fails** with `HeadersOverflowError` on a 19,696-character URL. That is why the
 * chunk is 200 rather than "whatever just fits" — it leaves headroom for the
 * headers a CDN or proxy adds in front of the request.
 *
 * This only bites the *unbounded* callers. A paginated screen hands over twenty
 * ids and never notices. The data export hands over every row in the branch,
 * which is how `Export Transactions` came back as a 503 on a branch with 870
 * sales — and would have taken `Export Orders` with it in time.
 */

export const IN_FILTER_CHUNK_SIZE = 200;

/**
 * Runs `load` once per chunk and concatenates the rows.
 *
 * Sequential on purpose: chunking exists because one request got too big, so
 * firing them all at once would trade that failure for a burst of them.
 *
 * Ordering note: chunks are cut from the *id* list, so every row belonging to a
 * given id comes back from a single query. An `.order()` inside `load` therefore
 * still holds within a parent record — which is all the grouping in the callers
 * relies on. It does not hold globally across parents, and does not need to.
 */
export async function loadInChunks<T>(
  ids: string[],
  load: (chunk: string[]) => Promise<T[]>,
  chunkSize: number = IN_FILTER_CHUNK_SIZE,
): Promise<T[]> {
  const rows: T[] = [];
  for (let start = 0; start < ids.length; start += chunkSize) {
    rows.push(...(await load(ids.slice(start, start + chunkSize))));
  }
  return rows;
}
