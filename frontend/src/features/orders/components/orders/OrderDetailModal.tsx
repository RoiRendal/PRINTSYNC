import { useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Label,
  Modal,
} from '../../../../shared/components/ui';
import { cn } from '../../../../shared/lib/cn';
import { InlineAlert } from '../../../../shared/components/feedback/InlineAlert';
import { useBusinessBranding } from '../../../../app/providers/BusinessBrandingProvider';
import type { Order } from '../../types';
import { isCustomOrder } from '../../utils/orderType';
import { getOrderLineItems } from '../../utils/orderLines';
import { orderBalanceDue } from '../../utils/orderBalance';
import { canEditOrder, ORDER_EDIT_LOCKED_REASON } from '../../utils/orderEditability';
import { documentFromOrder, type PrintableDocument } from '../../types/printableDocument';
import { ReceiptModal } from '../pos/ReceiptModal';
import { orderPaymentsApi, type OrderPayment } from '../../api/orderPaymentsApi';
import { OrderPhaseControl } from './OrderPhaseControl';
import { OrderSpecificationsCard } from './OrderSpecificationsCard';
import { OrderVisualAssets } from './OrderVisualAssets';
import { OrderPaymentPanel } from './OrderPaymentPanel';

/**
 * Prints a document and names the saved file after it.
 *
 * Local to this dialog until the order's page grows the same button: the shared
 * printer in `hooks/usePOSReceipts` names its file after the document KIND
 * (`Order-<ref>`), while the floor's ticket has always been saved as
 * `JobTicket-<ref>`. When the page takes the button over, one of the two wins —
 * the shared one is renamed or gains the ticket's label — and this copy goes.
 */
function printDocument(document: PrintableDocument) {
  const previousTitle = window.document.title;
  window.document.title = `JobTicket-${document.reference.replace(/[^a-zA-Z0-9-]/g, '')}`;
  try {
    window.print();
  } finally {
    window.document.title = previousTitle;
  }
}

interface OrderDetailModalProps {
  order: Order | null;
  onClose: () => void;
  onEditOrder: (order: Order) => void;
  onAdvancePhase: (order: Order, direction: -1 | 1) => void;
  onRefreshOrder: (id: string) => Promise<Order>;
}

export function OrderDetailModal({ order, onClose, onEditOrder, onAdvancePhase, onRefreshOrder }: OrderDetailModalProps) {
  const { currencySymbol } = useBusinessBranding();
  const [selectedLineItemIndex, setSelectedLineItemIndex] = useState(0);
  /** The order whose job ticket is currently open, or `null`. */
  const [ticketOrder, setTicketOrder] = useState<Order | null>(null);
  /**
   * The payments behind the open job ticket.
   *
   * The ticket prints the change that went back over the counter, and change is
   * only knowable from the order's own payments — which the payment panel used
   * to hold for this dialog. The panel owns that fetch now, so the ticket asks
   * for the rows it needs when it opens: one small read, on the one surface that
   * prints money back.
   */
  const [ticketPayments, setTicketPayments] = useState<OrderPayment[]>([]);

  const selectedOrderLineItems = useMemo(() => {
    if (!order) return [];
    return getOrderLineItems(order);
  }, [order]);

  const activeLineItem = selectedOrderLineItems[selectedLineItemIndex];
  const selectedOrderIsCustom = order ? isCustomOrder(order) : false;
  const balanceDue = order ? orderBalanceDue(order) : 0;

  /**
   * Whether the order on screen can still be edited.
   *
   * The rule itself lives in `utils/orderEditability` — it is asked by the
   * dialog and by the order's page, and one question must have one answer. What
   * is local is the pair of effects below: this button is the only way into the
   * till's edit flow, so disabling it closes the whole path.
   *
   * The API still accepts an edit at any phase (there is no server-side rule),
   * so this is a UI gate — see the note in `CONVENTIONS.md`.
   */
  const editable = order ? canEditOrder(order) : false;

  /*
   * The order's money rows, its payment history and the record-payment form are
   * `OrderPaymentPanel`'s now: it owns that fetch and that state, so the dialog
   * and the order's page cannot hold two copies of the same figures.
   */
  useEffect(() => {
    if (selectedLineItemIndex < selectedOrderLineItems.length) return;
    setSelectedLineItemIndex(0);
  }, [selectedLineItemIndex, selectedOrderLineItems.length]);

  useEffect(() => {
    if (!ticketOrder) {
      setTicketPayments([]);
      return;
    }
    // A ticket that closes while its payments are in flight must not be handed
    // the answer — the same guard the panel's own refresh carries.
    let live = true;
    void orderPaymentsApi
      .list(ticketOrder.id)
      .then((data) => { if (live) setTicketPayments(data); })
      .catch(() => { if (live) setTicketPayments([]); });
    return () => { live = false; };
  }, [ticketOrder]);

  return (
    <Modal
      isOpen={!!order}
      onClose={onClose}
      title="Order Production Detail"
      maxWidth="max-w-5xl"
    >
      {order && (
        <div className="space-y-4">
          <div className="flex flex-col gap-4 border-b pb-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              {/* `neutral`, explicitly: a work phase carries no colour — the
                  words name it. See the note in `Badge.tsx`. */}
              <Badge variant="neutral" size="md" className="mb-2">{order.status}</Badge>
              <h3 className="text-xl font-semibold text-ink-gray-8">{order.customer}</h3>
              <p className="tabular-nums text-xs text-ink-gray-6">#{order.id}</p>
            </div>
            <div className="flex flex-col gap-2 sm:text-right">
              <div>
                <Label as="span">Order Date</Label>
                <p className="text-sm font-regular text-ink-gray-8">{order.date}</p>
              </div>
              {order.dueDate && (
                <div>
                  <Label as="span">Due Date</Label>
                  <p className={cn(
                    'text-sm font-medium',
                    new Date(order.dueDate) < new Date(new Date().toISOString().slice(0, 10)) && order.status !== 'Completed' && order.status !== 'Delivered'
                      ? 'text-ink-red-8'
                      : 'text-ink-gray-8',
                  )}>
                    {order.dueDate}
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-4">
              <OrderSpecificationsCard
                order={order}
                lineItems={selectedOrderLineItems}
                selectedLineItemIndex={selectedLineItemIndex}
                onSelectLineItem={setSelectedLineItemIndex}
              />

              {order.notes && (
                <section className="space-y-2">
                  <h4 className="label-caps text-ink-gray-6">
                    Production Notes
                  </h4>
                  <div className="rounded-[var(--radius-card)] border p-3 text-xs italic text-ink-gray-8">
                    &ldquo;{order.notes}&rdquo;
                  </div>
                </section>
              )}
            </div>

            <div className="space-y-4">
              <OrderVisualAssets order={order} activeLineItem={activeLineItem} />
            </div>
          </div>

          {selectedOrderIsCustom && (
            <OrderPaymentPanel order={order} onRefreshOrder={onRefreshOrder} />
          )}

          {order.dueDate && new Date(order.dueDate) < new Date(new Date().toISOString().slice(0, 10)) && order.status !== 'Completed' && order.status !== 'Delivered' && (
            <InlineAlert
              className="text-2xs"
              message={`This order is overdue (due ${order.dueDate}). Prioritize completion or update the customer.`}
            />
          )}

          {selectedOrderIsCustom && balanceDue > 0 && order.status === 'Ready for Pickup' && (
            <InlineAlert
              tone="warning"
              className="text-2xs"
              message={`Balance due of ${currencySymbol}${balanceDue.toFixed(2)} remains unpaid. Confirm payment before delivery.`}
            />
          )}

          <OrderPhaseControl order={order} onAdvancePhase={onAdvancePhase} />

          <div className="flex gap-3 pt-2">
            <Button
              type="button"
              variant="secondary"
              fullWidth
              onClick={() => order && setTicketOrder(order)}
            >
              Print Job Ticket
            </Button>
            {/*
              Disabled once the job has left Pending — see `utils/orderEditability`. The
              `title` is the only place the reason is stated, which is the
              pattern the list tables' delete control already uses: a button that
              cannot be pressed has to say why on hover rather than leaving the
              user to guess. `disabled` rather than hiding it, so the footer keeps
              its two-button geometry and the action stays discoverable.
            */}
            <Button
              type="button"
              fullWidth
              disabled={!editable}
              onClick={() => order && onEditOrder(order)}
              title={editable ? undefined : ORDER_EDIT_LOCKED_REASON}
            >
              Edit Order
            </Button>
          </div>
        </div>
      )}

      {/*
        A separate dialog rather than a re-skin of this one. The job ticket is a
        physical, printable sheet that travels to the shop floor; this modal is
        an interactive console with payment forms. Printing is driven by
        `#receipt-content` in `index.css`, so nesting a ticket inside the larger
        modal would print the console around it.

        `payments` is attached here because change is only knowable from the
        order's own payments, and this modal is already holding them — the list
        endpoint does not carry them, so there is nothing to attach anywhere else.
      */}
      <ReceiptModal
        isOpen={ticketOrder !== null}
        onClose={() => setTicketOrder(null)}
        document={ticketOrder ? documentFromOrder({ ...ticketOrder, payments: ticketPayments }) : null}
        onPrint={() => ticketOrder && printDocument(documentFromOrder({ ...ticketOrder, payments: ticketPayments }))}
        title="Job Ticket"
      />
    </Modal>
  );
}
