import { logger } from './logger.js';

/**
 * Turning a failed database write into something a person can read.
 *
 * ### The two kinds of failure, and why they must not be treated alike
 *
 * **1. A deliberate refusal.** The plpgsql raises it — `raise exception 'Not enough
 * stock for Jersey'`. The text was written for this moment, by us, and it is the
 * only explanation the caller can act on. It must reach the screen.
 *
 * **2. An internal fault.** Postgres rejected the statement: a type mismatch, a
 * missing column, a violated constraint. The message names the table, the column
 * or the constraint — `column "branch_id" is of type uuid, but expression is of
 * type numeric` — and it means nothing to a shop manager while telling an
 * attacker how the schema is shaped.
 *
 * Both arrive through the same `error` object, so the only thing that separates
 * them is the SQLSTATE. Postgres uses `P0001` for `raise_exception`, which is what
 * every one of this schema's 202 refusals uses (verified: no migration sets a
 * custom `errcode`). Anything else is the second kind.
 *
 * ### What used to happen
 *
 * Four call sites passed `error.message` straight into the API response, so a
 * schema fault was rendered as a 400 whose body named a column. That is the exact
 * defect `TRAPS.md` records from the till — the migration spliced a value one
 * slot early and the running app reported
 * `column "branch_id" is of type uuid, but expression is of type numeric` to
 * whoever was at the counter.
 *
 * So: the caller gets the refusal, or the fallback. The real error always goes to
 * the log, with the request id attached, where an administrator can find it.
 */

/** The SQLSTATE Postgres uses for a plain `raise exception`. */
const DELIBERATE_REFUSAL = 'P0001';

/**
 * The shape supabase-js gives a PostgREST error.
 *
 * Structural rather than imported so this module does not depend on the Supabase
 * client — the same shape arrives from a raw `fetch` to PostgREST.
 */
export interface DatabaseFailure {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
}

/**
 * The message to show for a failed write.
 *
 * @param error    the driver's error, or `null` when the call failed without one.
 * @param fallback a plain sentence for the caller, used for anything internal.
 * @param context  what was being attempted, for the log line — e.g.
 *                 `'create_order_with_items'`. Not shown to the caller.
 */
export function databaseFailureMessage(
  error: DatabaseFailure | null,
  fallback: string,
  context: string,
): string {
  if (!error) return fallback;

  if (error.code === DELIBERATE_REFUSAL && typeof error.message === 'string' && error.message.length > 0) {
    // Not logged as an error: a refusal is a normal outcome that the caller is
    // about to be told about. Logging it would bury the genuine faults.
    return error.message;
  }

  /*
   * Everything else is a fault on this side. Logged at error level with the whole
   * object, because the code, the detail and the hint together are what identifies
   * the statement — and the request id is attached by the logger, so the line can
   * be found from the error the user was shown.
   */
  logger.error(`${context}: unexpected database error`, {
    code: error.code ?? null,
    message: error.message ?? null,
    details: typeof error.details === 'string' ? error.details : null,
    hint: typeof error.hint === 'string' ? error.hint : null,
  });

  return fallback;
}
