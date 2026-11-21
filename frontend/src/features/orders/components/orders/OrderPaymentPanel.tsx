import { useEffect, useState } from 'react';
import {
  Button,
  Card,
  DeleteConfirmModal,
  Input,
  Label,
  NumberField,
  Skeleton,
} from '../../../../shared/components/ui';
import { Undo } from '../../../../shared/components/ui/icons';
import { InlineAlert } from '../../../../shared/components/feedback/InlineAlert';
import { showSuccessToast } from '../../../../shared/lib/toast';
import { useBusinessBranding } from '../../../../app/providers/BusinessBrandingProvider';
import { ApiError } from '../../../../shared/api/errors';
import { emitDataChange } from '../../../../shared/store/dataEvents';
import { orderBalanceDue } from '../../utils/orderBalance';
import { orderPaymentsApi, type OrderPayment } from '../../api/orderPaymentsApi';
import type { Order } from '../../types';

interface OrderPaymentPanelProps {
  order: Order;
  readOnly?: boolean;
  writeBranch?: string;
  /** Re-reads the order after a payment is recorded, so the figures move. */
  onRefreshOrder: (id: string) => Promise<Order>;
}

/**
 * What has been paid against this order, and the form that records the next
 * payment.
 *
 * The panel owns its own state and fetch. The figures beside the form are read through
 * `utils/orderBalance` — the same derivation the specifications card uses, so
 * "what is owed" cannot be answered two ways on one screen.
 */
export function OrderPaymentPanel({ order, onRefreshOrder, readOnly = false, writeBranch }: OrderPaymentPanelProps) {
  const { currencySymbol } = useBusinessBranding();
  const [payments, setPayments] = useState<OrderPayment[]>([]);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentNotes, setPaymentNotes] = useState('');
  /** The payment whose undo is being confirmed, or `null` when none is. */
  const [undoPayment, setUndoPayment] = useState<OrderPayment | null>(null);
  /** True while the confirmed undo is in flight — the dialog's busy state. */
  const [isUndoing, setIsUndoing] = useState(false);

  const balanceDue = orderBalanceDue(order);

  useEffect(() => {
    setPayments([]);
    setPaymentError(null);
    setPaymentAmount('');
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
      await orderPaymentsApi.create({ orderId: order.id, amount, method: 'Cash', notes: paymentNotes, tendered }, writeBranch);
      emitDataChange('orders', 'payments');
      setPaymentAmount('');
      setPaymentNotes('');
      setPaymentError(null);
      const [freshPayments] = await Promise.all([
        orderPaymentsApi.list(order.id),
        onRefreshOrder(order.id),
      ]);
      setPayments(freshPayments);
      showSuccessToast('Payment recorded');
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

  /*
   * How a payment names itself — in the row's undo button, and in the
   * confirmation that stands behind it. The money and the day are what make one
   * row distinguishable from the next; the note rides along when there was one,
   * so the dialog can name a deposit without opening the order's paperwork.
   */
  const paymentLabel = (payment: OrderPayment) =>
    `payment of ${currencySymbol}${payment.amount.toFixed(2)} on ${payment.createdAt.slice(0, 10)}` +
    (payment.notes.trim() !== '' ? ` (${payment.notes.trim()})` : '');

  /*
   * Takes the payment back off the order.
   *
   * The undo is a correction, not a receipt move: the server deletes the row,
   * and the figures the card shows — Total Paid down, Balance Due back up — are
   * re-read from the server afterwards, the same pair of re-reads recording a
   * payment makes. The confirmation already named the payment and said the
   * balance returns, so on success the dialog closes and the row is gone.
   *
   * Either way the question has been answered, so the dialog always closes: a
   * refusal comes back through the panel's own alert — the same surface that
   * reports a refused recording — in the person's words the server gave us,
   * and the row it could not take back stays on screen.
   */
  const confirmUndoPayment = async () => {
    if (!undoPayment || isUndoing) return;
    setIsUndoing(true);
    try {
      await orderPaymentsApi.remove(undoPayment.id, writeBranch);
      emitDataChange('orders', 'payments');
      const [freshPayments] = await Promise.all([
        orderPaymentsApi.list(order.id),
        onRefreshOrder(order.id),
      ]);
      setPayments(freshPayments);
      setPaymentError(null);
      showSuccessToast('Payment removed');
    } catch (err: unknown) {
      setPaymentError(err instanceof ApiError ? err.message : 'The payment could not be undone.');
    } finally {
      setUndoPayment(null);
      // Always cleared: a throw must never leave Confirm spinning on a dialog
      // that never goes away.
      setIsUndoing(false);
    }
  };

  return (
    <Card variant="raised" padding="md" className="space-y-4" role="region" aria-labelledby="order-payment-history-heading">
      <h3 id="order-payment-history-heading" className="label-caps text-ink-gray-6">
        Payment History
      </h3>
      {paymentError && <InlineAlert message={paymentError} className="text-2xs" />}
      {paymentsLoading ? (
        <PaymentHistorySkeleton />
      ) : payments.length === 0 ? (
        <p className="text-xs text-ink-gray-6">No payments recorded yet.</p>
      ) : (
        <div className="space-y-2">
          {payments.map((payment) => (
            <div key={payment.id} className="flex items-center justify-between rounded-[var(--radius-card)] border p-2.5">
              <div>
                <p className="text-2xs text-ink-gray-6">{payment.createdAt.slice(0, 10)}</p>
                {payment.notes.trim() !== '' && (
                  <p className="mt-1 text-2xs text-ink-gray-6">{payment.notes}</p>
                )}
              </div>
              <div className="flex items-center gap-2">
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
                  {payment.refund && (
                    <p className="mt-1 tabular-nums text-2xs font-medium text-ink-red-8">
                      Refunded {currencySymbol}{payment.refund.amount.toFixed(2)} · {payment.refund.createdAt.slice(0, 10)}
                    </p>
                  )}
                </div>
                {/*
                  The undo, on the row it undoes. A recording is a
                  bookkeeping act, and a mistake in one is corrected here
                  rather than by editing the order — the dialog behind it
                  names the money and says the balance goes back up
                  before anything is written.
                */}
                {!readOnly && <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  onClick={() => setUndoPayment(payment)}
                  aria-label={`Undo ${paymentLabel(payment)}`}
                  title={`Undo ${paymentLabel(payment)}`}
                >
                  <Undo className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>}
              </div>
            </div>
          ))}
        </div>
      )}

      {!readOnly && <form onSubmit={handleRecordPayment} className="space-y-2 border-t pt-3">
        <p className="text-2xs font-semibold text-ink-gray-6">Record Payment</p>
        <div className="space-y-1.5">
          <Label as="span" required className="text-2xs">Amount tendered</Label>
          <NumberField
            required
            aria-label="Amount tendered"
            min={0.01}
            inputClassName="text-xs"
            placeholder="Amount tendered"
            value={paymentAmount}
            onChange={setPaymentAmount}
          />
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
        <div className="space-y-1.5">
          <Label as="span" className="text-2xs">Notes</Label>
          <Input className="text-xs" placeholder="Notes" value={paymentNotes} onChange={(e) => setPaymentNotes(e.target.value)} />
        </div>
        <Button type="submit" fullWidth disabled={balanceDue <= 0}>Record Payment</Button>
        {balanceDue <= 0 && (
          <p className="text-2xs text-ink-gray-6">This order is paid in full.</p>
        )}
      </form>}

      {/*
        The question that stands between the undo and the write.

        The shared dialog, with the wording it was built to take from its
        caller: it is not a deletion, so the title and the verb say "undo", and
        the note states what actually happens — the money comes off the order
        and the balance due goes back up — rather than the default warning
        about permanence, which is the one sentence an undo must not say.
      */}
      {!readOnly && <DeleteConfirmModal
        isOpen={undoPayment !== null}
        itemLabels={undoPayment ? [paymentLabel(undoPayment)] : []}
        isBusy={isUndoing}
        onClose={() => setUndoPayment(null)}
        onConfirm={() => void confirmUndoPayment()}
        title="Undo Recorded Payment"
        verb="undo"
        note={
          undoPayment
            ? `The payment is taken off this order and the balance due goes back up by ${currencySymbol}${undoPayment.amount.toFixed(2)}. You can record it again if this was a mistake.`
            : ''
        }
      />}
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
 * Two rows with placeholders for the date and amount.
 */
function PaymentHistorySkeleton() {
  return (
    <div className="space-y-2" role="status" aria-busy="true" aria-label="Loading payments">
      {[0, 1].map((key) => (
        <div key={key} className="flex items-center justify-between rounded-[var(--radius-card)] border p-2.5">
          <Skeleton className="h-2.5 w-14" />
          <Skeleton className="h-2.5 w-14" />
        </div>
      ))}
    </div>
  );
}
