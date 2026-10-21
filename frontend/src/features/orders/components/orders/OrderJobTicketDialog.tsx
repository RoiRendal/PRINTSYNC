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
  const [payments, setPayments] = useState<OrderPayment[]>([]);

  useEffect(() => {
    if (!order) {
      setPayments([]);
      return;
    }
    let live = true;
    void orderPaymentsApi
      .list(order.id)
      .then((data) => { if (live) setPayments(data); })
      .catch(() => { if (live) setPayments([]); });
    return () => { live = false; };
  }, [order]);

  const document: PrintableDocument | null = order
    ? documentFromOrder({ ...order, payments })
    : null;

  return (
    <ReceiptModal
      isOpen={order !== null}
      onClose={onClose}
      document={document}
      onPrint={() => document && printDocument(document, 'JobTicket')}
      title="Job Ticket"
    />
  );
}
