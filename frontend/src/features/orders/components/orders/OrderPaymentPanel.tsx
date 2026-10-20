import { useEffect, useState } from 'react';
import {
  Button,
  Card,
  Input,
  NumberField,
  Select,
  Skeleton,
} from '../../../../shared/components/ui';
import { InlineAlert } from '../../../../shared/components/feedback/InlineAlert';
import { useBusinessBranding } from '../../../../app/providers/BusinessBrandingProvider';
import { ApiError } from '../../../../shared/api/errors';
import { cn } from '../../../../shared/lib/cn';
import { orderBalanceDue } from '../../utils/orderBalance';
import { orderPaymentsApi, type OrderPayment } from '../../api/orderPaymentsApi';
import type { Order } from '../../types';

interface OrderPaymentPanelProps {
  order: Order;
  /** Re-reads the order after a payment is recorded, so the figures move. */
  onRefreshOrder: (id: string) => Promise<Order>;
}

/**
 * What has been paid against this order, and the form that records the next
 * payment.
 *
 * The panel owns its own state and its own fetch because that is what both
 * surfaces need: the dialog and the order's page each hold an order and must not
 * know how payments are listed. The figures beside the form are read through
 * `utils/orderBalance` — the same derivation the specifications card uses, so
 * "what is owed" cannot be answered two ways on one screen.
 */
export function OrderPaymentPanel({ order, onRefreshOrder }: OrderPaymentPanelProps) {
  const { currencySymbol } = useBusinessBranding();
  const [payments, setPayments] = useState<OrderPayment[]>([]);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'Cash' | 'Card' | 'Other'>('Cash');
  const [paymentNotes, setPaymentNotes] = useState('');

  const balanceDue = orderBalanceDue(order);

  useEffect(() => {
    setPayments([]);
    setPaymentError(null);
    setPaymentAmount('');
    setPaymentMethod('Cash');
    setPaymentNotes('');
    if (!order?.id) return;
    setPaymentsLoading(true);
    void orderPaymentsApi.list(order.id)
      .then((data) => { setPayments(data); setPaymentError(null); })
      .catch((err: unknown) => setPaymentError(err instanceof ApiError ? err.message : 'Failed to load payments.'))
      .finally(() => setPaymentsLoading(false));
  }, [order]);

  const handleRecordPayment = async (event: React.FormEvent) => {
    event.preventDefault();
    const tendered = parseFloat(paymentAmount);
    if (!Number.isFinite(tendered) || tendered <= 0) return;
    /*
     * What the customer handed over is what the cashier types, and the applied
     * amount is the smaller of that and the balance — the same clamp the server
     * applies. It is computed here as well so the change note below the field can
     * be truthful while the form is still being filled in; the server stays the
     * authority, and it is what actually decides the numbers written down.
     */
    const amount = Math.min(tendered, balanceDue);
    try {
      await orderPaymentsApi.create({ orderId: order.id, amount, method: paymentMethod, notes: paymentNotes, tendered });
      setPaymentAmount('');
      setPaymentNotes('');
      setPaymentError(null);
      const [freshPayments] = await Promise.all([
        orderPaymentsApi.list(order.id),
        onRefreshOrder(order.id),
      ]);
      setPayments(freshPayments);
    } catch (err: unknown) {
      setPaymentError(err instanceof ApiError ? err.message : 'Payment could not be recorded.');
    }
  };

  /*
   * What the cashier has typed, against what is still owed.
   *
   * Shown as a live sentence rather than a validation error, because a tender
   * larger than the balance is not a mistake — it is a customer paying with a
   * bigger note. The change is the difference, and it never reaches the ledger:
   * the form submits `min(tendered, balanceDue)`, so `Total Paid` cannot climb
   * past `Total Value` the way it used to.
   */
  const tenderedPreview = parseFloat(paymentAmount);
  const tenderedChange =
    Number.isFinite(tenderedPreview) && tenderedPreview > balanceDue
      ? tenderedPreview - balanceDue
      : 0;

  return (
    <Card variant="raised" padding="md" className="space-y-4">
      <h4 className="label-caps text-ink-gray-6">
        Payment History
      </h4>
      {paymentError && <InlineAlert message={paymentError} className="text-2xs" />}
      {paymentsLoading ? (
        <PaymentHistorySkeleton />
      ) : payments.length === 0 ? (
        <p className="text-xs text-ink-gray-6">No payments recorded yet.</p>
      ) : (
        <div className="space-y-2">
          {payments.map((payment) => (
            <div key={payment.id} className="flex items-center justify-between rounded-[var(--radius-card)] border p-2.5">
              <div className="flex items-center gap-2">
                <span className={cn('flex h-6 w-6 items-center justify-center rounded-full text-2xs font-regular', payment.method === 'Cash' ? 'bg-[var(--color-surface-green-2)] text-ink-green-8' : payment.method === 'Card' ? 'bg-[var(--color-surface-gray-3)] text-surface-gray-10' : 'bg-[var(--color-surface-purple-2)] text-ink-violet-7')}>
                  {payment.method[0]}
                </span>
                <div>
                  <p className="text-2xs font-regular text-ink-gray-8">{payment.method}</p>
                  <p className="text-2xs text-ink-gray-6">{payment.createdAt.slice(0, 10)}</p>
                  {/*
                    The note travels with the payment — it is what the cashier
                    typed when this money was recorded, so it is read beside the
                    money, not hunted for. The server stores an empty string when
                    nothing was typed, and a payment without a note renders no
                    line at all rather than a blank one.
                  */}
                  {payment.notes.trim() !== '' && (
                    <p className="mt-1 text-2xs text-ink-gray-6">{payment.notes}</p>
                  )}
                </div>
              </div>
              <div className="text-right">
                <span className="tabular-nums text-2xs font-medium text-ink-gray-8">{currencySymbol}{payment.amount.toFixed(2)}</span>
                {/*
                  The change is printed under the applied amount, not
                  added to it. It is what went back over the counter, so
                  the row keeps a record of the tender without that
                  money ever counting as paid.
                */}
                {payment.change > 0 && (
                  <p className="tabular-nums text-2xs text-ink-gray-6">
                    Change {currencySymbol}{payment.change.toFixed(2)}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <form onSubmit={handleRecordPayment} className="space-y-2 border-t pt-3">
        <p className="text-2xs font-semibold text-ink-gray-6">Record Payment</p>
        <div className="grid grid-cols-2 gap-2">
          <NumberField
            required
            aria-label="Amount tendered"
            min={0.01}
            inputClassName="text-xs"
            placeholder="Amount tendered"
            value={paymentAmount}
            onChange={(raw) => setPaymentAmount(raw)}
          />
          <Select className="text-xs" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as 'Cash' | 'Card' | 'Other')}>
            <option value="Cash">Cash</option>
            <option value="Card">Card</option>
            <option value="Other">Other</option>
          </Select>
        </div>
        {/*
          Not an error: a customer handing over a ₱1,000 note for a ₱900
          balance is the ordinary case this field exists for. The message
          says what will be recorded and what goes back, so the cashier
          can confirm the change before submitting rather than
          discovering the split in the day's figures.
        */}
        {tenderedChange > 0 && (
          <InlineAlert
            tone="warning"
            variant="inline"
            className="text-2xs"
            message={`This order only owes ${currencySymbol}${balanceDue.toFixed(2)}. ${currencySymbol}${balanceDue.toFixed(2)} will be recorded as paid and ${currencySymbol}${tenderedChange.toFixed(2)} change goes back to the customer.`}
          />
        )}
        <Input className="text-xs" placeholder="Notes (optional)" value={paymentNotes} onChange={(e) => setPaymentNotes(e.target.value)} />
        <Button type="submit" fullWidth disabled={balanceDue <= 0}>Record Payment</Button>
        {balanceDue <= 0 && (
          <p className="text-2xs text-ink-gray-6">This order is paid in full.</p>
        )}
      </form>
    </Card>
  );
}

/**
 * What the history looks like while it is in flight.
 *
 * A shape, never a sentence — the rule in `CONVENTIONS.md`, "Loading states — a
 * shape, never a spinner". The Boss asked for the "Loading payments..." line to
 * go: a sentence that appears and then is replaced by rows is the one loading
 * state that does not tell you anything about what is coming, and on the order's
 * page it appeared for a beat while the order was already on screen.
 *
 * Two rows of the real row's geometry — badge, two lines, amount — built from
 * the same primitives, so the delta when the data lands is small. Two, not more:
 * "a placeholder must never OVER-reserve", and no third row's height would be a
 * guess about data that has not arrived.
 *
 * No change line on the placeholder rows. That line exists only when the
 * customer overpaid, and every real row does not carry one.
 */
function PaymentHistorySkeleton() {
  return (
    <div className="space-y-2" role="status" aria-busy="true" aria-label="Loading payments">
      {[0, 1].map((key) => (
        <div key={key} className="flex items-center justify-between rounded-[var(--radius-card)] border p-2.5">
          <div className="flex items-center gap-2">
            <Skeleton className="h-6 w-6 rounded-full" />
            <div className="space-y-1">
              <Skeleton className="h-2.5 w-14" />
              <Skeleton className="h-2 w-16" />
            </div>
          </div>
          <Skeleton className="h-2.5 w-14" />
        </div>
      ))}
    </div>
  );
}
