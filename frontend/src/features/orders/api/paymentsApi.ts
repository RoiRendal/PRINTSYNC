import { apiClient, type ApiClient } from '../../../shared/api/client';
import { readApiErrorBody } from '../../../shared/api/errors';
import type {
  Transaction as PaymentTransaction,
  TransactionItem as PaymentTransactionItem,
  CreateTransaction,
  InsufficientStockDetails,
  PaginatedResponse,
} from '@printsync/shared-types';

// The till's transaction row is the shared contract (`Transaction`); it is re-exported
// under the name this module has always used so no caller changes. `CreatePaymentTransaction`
// is that contract plus the one field the POS owns: the idempotency key.
export type { PaymentTransaction, PaymentTransactionItem };

export type CreatePaymentTransaction = CreateTransaction & {
  /**
   * Identifies one checkout attempt. Minted once when the cashier commits to
   * paying, then reused for every retry of that same attempt, so a double-click
   * or a retry after a dropped response cannot charge the customer twice — the
   * server replays the original sale instead of inserting a second one.
   */
  idempotencyKey: string;
};

/**
 * Reads the structured stock shortfall off a failed checkout.
 *
 * The API answers a short-stock rejection with `409 INSUFFICIENT_STOCK` and the
 * offending item's numbers, so the POS can flag the exact cart line instead of
 * showing a bare banner. Returns `null` for every other failure, letting the
 * caller fall back to the generic message rather than mistaking an unrelated
 * error for a stock problem.
 */
export function readInsufficientStock(error: unknown): InsufficientStockDetails | null {
  const body = readApiErrorBody(error);
  if (!body || body.code !== 'INSUFFICIENT_STOCK') return null;

  const details = body.details;
  if (!details || typeof details !== 'object') return null;

  const candidate = details as Record<string, unknown>;
  if (
    typeof candidate.itemId !== 'string' ||
    typeof candidate.itemName !== 'string' ||
    typeof candidate.available !== 'number' ||
    typeof candidate.requested !== 'number'
  ) {
    return null;
  }

  return {
    itemId: candidate.itemId,
    itemName: candidate.itemName,
    available: candidate.available,
    requested: candidate.requested,
  };
}

export function createPaymentsApi(client: ApiClient = apiClient) {
  return {
    /**
     * `query.archived` reads the archive instead of the live history.
     *
     * The wire value is the string `'true'`: the server reads exactly that, and
     * treats anything else — including a boolean `false` serialized as
     * `archived=false` — as "the live history". Sending a value the endpoint does
     * not model is a request that lies about itself, so the flag is omitted rather
     * than sent as `false`. Translated here so no caller has to know.
     */
    list: (query?: { page?: number; limit?: number; archived?: boolean; branch?: string }) => {
      const { archived, ...rest } = query ?? {};
      return client.get<PaginatedResponse<PaymentTransaction>>(
        '/payments/transactions',
        archived ? { ...rest, archived: 'true' } : rest,
      );
    },
    create: (payload: CreatePaymentTransaction) => client.post<PaymentTransaction, CreatePaymentTransaction>('/payments/transactions', payload),
    void: (id: string, branch?: string) => client.post<PaymentTransaction, Record<string, never>>(`/payments/transactions/${id}/void${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`, {}),
    /**
     * Erases a voided sale outright.
     *
     * The deliberate sibling of `void`, not a second name for it: voiding reverses
     * a sale and keeps the record, so the slip in the customer's hand still has
     * something to be checked against; this removes the receipt from the history
     * altogether. The server refuses anything not already `voided`, so a caller
     * cannot reach it with a live sale by mistake.
     *
     * Answers `204`, so there is no body to map — the row's absence from the next
     * read is the confirmation.
     */
    remove: (id: string, branch?: string) => client.delete<void>(`/payments/transactions/${id}${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`),
    /**
     * Hides a receipt from the till history without touching the books.
     *
     * The deliberate sibling of `remove`, not a softer name for it: `remove`
     * reverses the sale first, which returns its stock. That is right for a
     * mis-rung sale but wrong for a real one the shop is simply tidying away — the
     * goods went out months ago, and putting them back would overstate the shelf.
     * A delete also drops the sale out of revenue; this keeps it counting.
     */
    archive: (id: string, branch?: string) =>
      client.post<void, Record<string, never>>(`/payments/transactions/${id}/archive${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`, {}),
    /**
     * Puts an archived receipt back in the history.
     *
     * The counterpart of `archive`, and why archiving is reversible: nothing was
     * destroyed, so only the flag is cleared. No stock is returned — archiving never
     * took any.
     */
    restore: (id: string, branch?: string) =>
      client.post<void, Record<string, never>>(`/payments/transactions/${id}/restore${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`, {}),
    /**
     * Finds the sale a checkout attempt committed under `key`, if it committed.
     *
     * Resolves to `null` when nothing carries the key, which is an ordinary
     * answer rather than an error — most calls happen after a checkout failed and
     * nothing landed. It throws only when the lookup itself could not be
     * performed, and the caller must treat that as "unknown" rather than "no
     * sale": telling a cashier nothing was written when the till simply could not
     * ask is how a customer gets charged twice.
     */
    findByIdempotencyKey: (key: string) =>
      client.get<PaymentTransaction | null>(`/payments/transactions/by-key/${encodeURIComponent(key)}`),
  };
}

export const paymentsApi = createPaymentsApi();
