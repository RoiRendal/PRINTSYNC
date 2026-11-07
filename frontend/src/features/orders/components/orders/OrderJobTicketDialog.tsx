import { useEffect, useState } from 'react';
import { ReceiptModal } from '../pos/ReceiptModal';
import { orderPaymentsApi, type OrderPayment } from '../../api/orderPaymentsApi';
import { printDocument } from '../../hooks/usePOSReceipts';
import { documentFromOrder, type PrintableDocument } from '../../types/printableDocument';
import type { Order } from '../../types';

interface OrderJobTicketDialogProps {
  /** The order whose ticket is open, or `null` when the dialog is closed. */
  order: Order | null;
  onClose: () => void;
}

/**
 * The job ticket for one order, in the print dialog it has always used.
 *
 * A separate dialog rather than a re-skin of whatever opened it: the ticket is a
 * physical sheet that travels to the shop floor, and printing is driven by
 * `#receipt-content` in `index.css` — nesting it inside a larger surface would
 * print that surface around it.
 *
 * It owns the payments read because two lines on the ticket are only knowable
 * from the order's own payments: the change given on them, and the rows the
 * Payments block now lists — without them the sheet said "No payment collected
 * at the till" under an `Amount Paid` figure. The rows are fetched when the
 * ticket opens and the fetch is dropped if it closes first — the same guard the
 * payment panel carries.
 *
 * The printed file keeps its name: `JobTicket-<order id>`, the floor's
 * convention, which is why `printDocument` is handed the label rather than
 * naming the document after its kind ("Order").
 */
export function OrderJobTicketDialog({ order, onClose }: OrderJobTicketDialogProps) {
  const [paymentRead, setPaymentRead] = useState<
    { orderId: string; status: 'loading' } |
    { orderId: string; status: 'loaded'; payments: OrderPayment[] } |
    { orderId: string; status: 'error' } |
    null
  >(null);
  const [retryVersion, setRetryVersion] = useState(0);

  useEffect(() => {
    if (!order) {
      setPaymentRead(null);
      return;
    }
    let live = true;
    setPaymentRead({ orderId: order.id, status: 'loading' });
    void orderPaymentsApi
      .list(order.id)
      .then((payments) => { if (live) setPaymentRead({ orderId: order.id, status: 'loaded', payments }); })
      .catch(() => { if (live) setPaymentRead({ orderId: order.id, status: 'error' }); });
    return () => { live = false; };
  }, [order, retryVersion]);

  const currentRead = order && paymentRead?.orderId === order.id ? paymentRead : null;
  const isLoading = order !== null && (currentRead === null || currentRead.status === 'loading');
  const loadError = currentRead?.status === 'error'
    ? 'Retry to include the recorded payment methods and any change given. If you print now, the ticket will mark those details as unavailable.'
    : null;
  let document: PrintableDocument | null = null;
  if (order && currentRead && currentRead.status !== 'loading') {
    const prepared = documentFromOrder({
      ...order,
      payments: currentRead.status === 'loaded' ? currentRead.payments : [],
    });
    document = currentRead.status === 'error' && prepared.balance
      ? { ...prepared, balance: { ...prepared.balance, paymentDetailsUnavailable: true } }
      : prepared;
  }

  const retryPaymentRead = () => {
    if (!order) return;
    setPaymentRead({ orderId: order.id, status: 'loading' });
    setRetryVersion((version) => version + 1);
  };

  return (
    <ReceiptModal
      isOpen={order !== null}
      onClose={onClose}
      document={document}
      onPrint={() => document && printDocument(document, 'JobTicket')}
      isLoading={isLoading}
      loadError={loadError}
      onRetry={retryPaymentRead}
      printLabel="Print Job Ticket"
      title="Job Ticket"
    />
  );
}
