import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Image as ImageIcon } from '../../../../shared/components/ui/icons';
import {
  Badge,
  Button,
  Card,
  Input,
  Label,
  Modal,
  Select,
} from '../../../../shared/components/ui';
import { cn } from '../../../../shared/lib/cn';
import { InlineAlert } from '../../../../shared/components/feedback/InlineAlert';
import { useDesigns } from '../../../../app/stores/useDesignStore';
import { useInventory } from '../../../../app/stores/useInventoryStore';
import { useBusinessBranding } from '../../../../app/providers/BusinessBrandingProvider';
import type { Design } from '../../../designs/types';
import type { InventoryItem } from '../../../inventory/types';
import type { Order, OrderLineItem } from '../../types';
import { isCustomOrder } from '../../utils/orderType';
import { documentFromOrder, type PrintableDocument } from '../../types/printableDocument';
import { ReceiptModal } from '../pos/ReceiptModal';
import { PhaseProgress, workPhases } from './PhaseProgress';
import { orderPaymentsApi, type OrderPayment } from '../../api/orderPaymentsApi';
import { ApiError } from '../../../../shared/api/errors';

/**
 * Prints a document and names the saved file after it.
 *
 * Duplicated from `POSPage` deliberately rather than exported through a shared
 * module: it is four lines of browser plumbing, and the alternative is a
 * "print utils" file that exists to hold one function used in two places.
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

function ImageFallback({ label }: { label: string }) {
  return (
    <div className="flex aspect-square flex-col items-center justify-center gap-2 rounded-[var(--radius-card)] border border-dashed bg-[var(--app-state-hover)] text-app-text-muted dark:bg-[var(--app-state-hover)] dark:text-zinc-500">
      <ImageIcon className="h-8 w-8 opacity-35" aria-hidden="true" />
      <p className="px-3 text-center text-2xs font-regular">{label}</p>
    </div>
  );
}

function getOrderLineItems(order: Order): OrderLineItem[] {
  if (order.lineItems && order.lineItems.length > 0) return order.lineItems;
  return order.item
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => ({
      name,
      quantity: order.quantity,
      designId: order.designId,
      // A legacy order names its items in one string and carries no per-line
      // price, so there is none to recover here; the money shown comes from the
      // order's own `amount`. The field is required by the contract, so it is
      // stated as zero rather than omitted.
      unitPrice: 0,
    }));
}

interface OrderDetailModalProps {
  order: Order | null;
  onClose: () => void;
  onEditOrder: (order: Order) => void;
  onAdvancePhase: (order: Order, direction: -1 | 1) => void;
  onRefreshOrder: (id: string) => Promise<Order>;
}

export function OrderDetailModal({ order, onClose, onEditOrder, onAdvancePhase, onRefreshOrder }: OrderDetailModalProps) {
  const { items: inventoryItems } = useInventory();
  const { designs } = useDesigns();
  const { currencySymbol } = useBusinessBranding();
  const [selectedLineItemIndex, setSelectedLineItemIndex] = useState(0);
  const [payments, setPayments] = useState<OrderPayment[]>([]);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'Cash' | 'Card' | 'Other'>('Cash');
  const [paymentNotes, setPaymentNotes] = useState('');
  /** The order whose job ticket is currently open, or `null`. */
  const [ticketOrder, setTicketOrder] = useState<Order | null>(null);

  const getDesign = (id?: string): Design | undefined => designs.find((d) => d.id === id);

  const selectedOrderLineItems = useMemo(() => {
    if (!order) return [];
    return getOrderLineItems(order);
  }, [order]);

  const activeLineItem = selectedOrderLineItems[selectedLineItemIndex];
  const activeLineItemDesign = getDesign(activeLineItem?.designId || order?.designId);
  const activeLineInventoryItem: InventoryItem | undefined = activeLineItem
    ? (activeLineItem.itemId
        ? inventoryItems.find((i) => i.id === activeLineItem.itemId)
        : inventoryItems.find((i) => i.name.toLowerCase() === activeLineItem.name.toLowerCase()))
    : undefined;
  const selectedOrderIsCustom = order ? isCustomOrder(order) : false;

  /**
   * Whether the order on screen can still be edited.
   *
   * Only a Pending order is editable. Once a job has entered production the
   * shop floor is working to the printed ticket, so an edit from here would
   * leave the record and the floor disagreeing about the same job — the reason
   * the manager's professor gave for the button, and the reason the gate is a
   * rule about the phase rather than about the button.
   *
   * It lives here because this modal is the only way into the till's edit flow:
   * `OrdersPage.handleEditOrder` is its sole caller, so disabling this one
   * control closes the whole path. The API still accepts an edit at any phase
   * (there is no server-side rule), so this is a UI gate — see the note in
   * `CONVENTIONS.md`.
   */
  const canEditOrder = order?.status === 'Pending';

  useEffect(() => {
    setSelectedLineItemIndex(0);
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

  useEffect(() => {
    if (selectedLineItemIndex < selectedOrderLineItems.length) return;
    setSelectedLineItemIndex(0);
  }, [selectedLineItemIndex, selectedOrderLineItems.length]);

  const handleRecordPayment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!order) return;
    const amount = parseFloat(paymentAmount);
    if (!Number.isFinite(amount) || amount <= 0) return;
    try {
      await orderPaymentsApi.create({ orderId: order.id, amount, method: paymentMethod, notes: paymentNotes });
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

  const balanceDue = order ? (order.balanceDue ?? Math.max(0, order.amount - (order.totalPaid ?? 0))) : 0;
  const totalPaid = order ? (order.totalPaid ?? 0) : 0;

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
              <h3 className="text-xl font-semibold text-app-ink dark:text-zinc-100">{order.customer}</h3>
              <p className="tabular-nums text-xs text-app-text-muted dark:text-zinc-500">#{order.id}</p>
            </div>
            <div className="flex flex-col gap-2 sm:text-right">
              <div>
                <Label as="span">Order Date</Label>
                <p className="text-sm font-regular text-app-ink dark:text-zinc-100">{order.date}</p>
              </div>
              {order.dueDate && (
                <div>
                  <Label as="span">Due Date</Label>
                  <p className={cn(
                    'text-sm font-medium',
                    new Date(order.dueDate) < new Date(new Date().toISOString().slice(0, 10)) && order.status !== 'Completed' && order.status !== 'Delivered'
                      ? 'text-app-danger dark:text-red-300'
                      : 'text-app-ink dark:text-zinc-100',
                  )}>
                    {order.dueDate}
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-4">
              <section className="space-y-2">
                <h4 className="label-caps text-app-text-muted dark:text-zinc-500">
                  Job Specifications
                </h4>
                <Card variant="raised" padding="sm" className="divide-y">
                  <div className="flex items-start justify-between gap-4 py-2 text-xs">
                    <span className="pt-1 text-app-text-muted dark:text-zinc-500">Item</span>
                    <div className="space-y-1 text-right font-medium">
                      {selectedOrderLineItems.map((lineItem, index) => (
                        <button
                          key={`${lineItem.name}-${index}`}
                          type="button"
                          onClick={() => setSelectedLineItemIndex(index)}
                          className={cn(
                            'block w-full cursor-pointer text-right underline-offset-2 hover:underline',
                            selectedLineItemIndex === index ? 'text-app-accent dark:text-app-accent-soft' : 'text-app-ink dark:text-zinc-100',
                          )}
                        >
                          {lineItem.name}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex justify-between py-2 text-xs">
                    <span className="text-app-text-muted dark:text-zinc-500">Quantity</span>
                    <span className="font-medium tabular-nums">{order.quantity} Units</span>
                  </div>
                  <div className="flex justify-between py-2 text-xs">
                    <span className="text-app-text-muted dark:text-zinc-500">Unit Price</span>
                    <span className="tabular-nums font-medium">{currencySymbol}{(order.amount / order.quantity).toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between py-2 text-xs">
                    <span className="font-regular text-app-text-muted dark:text-zinc-500">Total Value</span>
                    <span className="tabular-nums font-medium text-app-ink dark:text-zinc-100">{currencySymbol}{order.amount.toFixed(2)}</span>
                  </div>
                  {selectedOrderIsCustom && (
                    <>
                      <div className="flex justify-between py-2 text-xs">
                        <span className="font-regular text-app-text-muted dark:text-zinc-500">Total Paid</span>
                        <span className="tabular-nums font-medium text-app-success dark:text-green-300">{currencySymbol}{totalPaid.toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between py-2 text-xs">
                        <span className="font-regular text-app-text-muted dark:text-zinc-500">Balance Due</span>
                        <span className={cn('tabular-nums font-medium', balanceDue > 0 ? 'text-app-danger dark:text-red-300' : 'text-app-ink dark:text-zinc-100')}>
                          {currencySymbol}{balanceDue.toFixed(2)}
                        </span>
                      </div>
                    </>
                  )}
                </Card>
              </section>

              {order.notes && (
                <section className="space-y-2">
                  <h4 className="label-caps text-app-text-muted dark:text-zinc-500">
                    Production Notes
                  </h4>
                  <div className="rounded-[var(--radius-card)] border p-3 text-xs italic text-app-ink dark:text-zinc-300">
                    &ldquo;{order.notes}&rdquo;
                  </div>
                </section>
              )}
            </div>

            <div className="space-y-4">
              <section className="space-y-2">
                <h4 className="label-caps text-app-text-muted dark:text-zinc-500">
                  Visual Assets
                </h4>
                {selectedOrderIsCustom ? (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label as="span">Product</Label>
                      {activeLineInventoryItem?.imageUrl ? (
                        <div className="relative aspect-square overflow-hidden rounded-[var(--radius-card)] border">
                          <img src={activeLineInventoryItem.imageUrl} alt={activeLineInventoryItem.name} className="h-full w-full object-contain" />
                        </div>
                      ) : <ImageFallback label="No product image" />}
                    </div>
                    <div className="space-y-1.5">
                      <Label as="span">Custom design</Label>
                      {activeLineItemDesign ? (
                        <div className="relative aspect-square overflow-hidden rounded-[var(--radius-card)] border">
                          <img src={activeLineItemDesign.imageUrl} alt="Custom design" className="h-full w-full object-contain" />
                          <div className="absolute right-2 top-2 rounded-full bg-[var(--app-scrim-badge)] px-2 py-1 text-3xs font-regular text-white">
                            Ref: {activeLineItem?.designId || order.designId}
                          </div>
                        </div>
                      ) : <ImageFallback label="No design attached" />}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label as="span">Product</Label>
                    {activeLineInventoryItem?.imageUrl ? (
                      <div className="relative aspect-square max-w-md overflow-hidden rounded-[var(--radius-card)] border">
                        <img src={activeLineInventoryItem.imageUrl} alt={activeLineInventoryItem.name} className="h-full w-full object-contain" />
                      </div>
                    ) : <ImageFallback label="No product image" />}
                  </div>
                )}
              </section>
            </div>
          </div>

          {selectedOrderIsCustom && (
            <Card variant="raised" padding="md" className="space-y-4">
              <h4 className="label-caps text-app-text-muted dark:text-zinc-500">
                Payment History
              </h4>
              {paymentError && <InlineAlert message={paymentError} className="text-2xs" />}
              {paymentsLoading ? (
                <p className="text-xs text-app-text-muted dark:text-zinc-500">Loading payments...</p>
              ) : payments.length === 0 ? (
                <p className="text-xs text-app-text-muted dark:text-zinc-500">No payments recorded yet.</p>
              ) : (
                <div className="space-y-2">
                  {payments.map((payment) => (
                    <div key={payment.id} className="flex items-center justify-between rounded-[var(--radius-card)] border p-2.5">
                      <div className="flex items-center gap-2">
                        <span className={cn('flex h-6 w-6 items-center justify-center rounded-full text-2xs font-regular', payment.method === 'Cash' ? 'bg-[var(--app-tint-green)] text-app-success' : payment.method === 'Card' ? 'bg-[var(--app-tint-accent)] text-app-accent' : 'bg-[var(--app-tint-purple)] text-app-violet')}>
                          {payment.method[0]}
                        </span>
                        <div>
                          <p className="text-2xs font-regular text-app-ink dark:text-zinc-100">{payment.method}</p>
                          <p className="text-2xs text-app-text-muted dark:text-zinc-500">{payment.createdAt.slice(0, 10)}</p>
                        </div>
                      </div>
                      <span className="tabular-nums text-2xs font-medium text-app-ink dark:text-zinc-100">{currencySymbol}{payment.amount.toFixed(2)}</span>
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={handleRecordPayment} className="space-y-2 border-t pt-3">
                <p className="text-2xs font-semibold text-app-text-muted dark:text-zinc-500">Record Payment</p>
                <div className="grid grid-cols-2 gap-2">
                  <Input type="number" min={0.01} step="0.01" className="text-xs" placeholder="Amount" value={paymentAmount} onChange={(e) => setPaymentAmount(e.target.value)} required />
                  <Select className="text-xs" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as 'Cash' | 'Card' | 'Other')}>
                    <option value="Cash">Cash</option>
                    <option value="Card">Card</option>
                    <option value="Other">Other</option>
                  </Select>
                </div>
                <Input className="text-xs" placeholder="Notes (optional)" value={paymentNotes} onChange={(e) => setPaymentNotes(e.target.value)} />
                <Button type="submit" fullWidth>Record Payment</Button>
              </form>
            </Card>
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

          <Card variant="raised" padding="md">
            <h4 className="mb-3 label-caps text-app-text-muted dark:text-zinc-500">Update Work Phase</h4>
            <div className="flex items-center gap-3">
              <Button
                type="button"
                variant="secondary"
                size="icon"
                onClick={() => onAdvancePhase(order, -1)}
                disabled={workPhases.indexOf(order.status) === 0}
                className="rounded-full"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </Button>
              <div className="flex-1 space-y-2">
                <PhaseProgress status={order.status} />
                <Badge variant="neutral" size="md">{order.status}</Badge>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="icon"
                onClick={() => {
                  if (selectedOrderIsCustom && balanceDue > 0 && order.status === 'Ready for Pickup') {
                    if (!window.confirm(`This order has an unpaid balance of ${currencySymbol}${balanceDue.toFixed(2)}. Proceed to Delivered anyway?`)) return;
                  }
                  onAdvancePhase(order, 1);
                }}
                disabled={workPhases.indexOf(order.status) === workPhases.length - 1}
                className="rounded-full"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </Card>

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
              Disabled once the job has left Pending — see `canEditOrder`. The
              `title` is the only place the reason is stated, which is the
              pattern the list tables' delete control already uses: a button that
              cannot be pressed has to say why on hover rather than leaving the
              user to guess. `disabled` rather than hiding it, so the footer keeps
              its two-button geometry and the action stays discoverable.
            */}
            <Button
              type="button"
              fullWidth
              disabled={!canEditOrder}
              onClick={() => order && onEditOrder(order)}
              title={
                canEditOrder
                  ? undefined
                  : 'Only Pending orders can be edited. Once a job is in production its details are locked.'
              }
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
      */}
      <ReceiptModal
        isOpen={ticketOrder !== null}
        onClose={() => setTicketOrder(null)}
        document={ticketOrder ? documentFromOrder(ticketOrder) : null}
        onPrint={() => ticketOrder && printDocument(documentFromOrder(ticketOrder))}
        title="Job Ticket"
      />
    </Modal>
  );
}
