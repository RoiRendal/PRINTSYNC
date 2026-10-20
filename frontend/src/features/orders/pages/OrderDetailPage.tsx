import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Badge, Button, Card, Skeleton } from '../../../shared/components/ui';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import { cn } from '../../../shared/lib/cn';
import { useBusinessBranding } from '../../../app/providers/BusinessBrandingProvider';
import { useOrders } from '../../../app/stores/useOrderStore';
import { useOrderPhaseAdvance } from '../hooks/useOrderPhaseAdvance';
import { canEditOrder, ORDER_EDIT_LOCKED_REASON } from '../utils/orderEditability';
import { getOrderLineItems } from '../utils/orderLines';
import { orderBalanceDue } from '../utils/orderBalance';
import { isCustomOrder } from '../utils/orderType';
import { OrderJobTicketDialog } from '../components/orders/OrderJobTicketDialog';
import { OrderPaymentPanel } from '../components/orders/OrderPaymentPanel';
import { OrderPhaseControl } from '../components/orders/OrderPhaseControl';
import { OrderSpecificationsCard } from '../components/orders/OrderSpecificationsCard';
import { OrderVisualAssets } from '../components/orders/OrderVisualAssets';
import type { Order } from '../types';

/**
 * The whole record for one order, at its own address.
 *
 * The Orders table's row click opens a quick look; this is where the same order
 * lives in full — its specifications, notes, artwork, payments and phase. It is
 * built from the same pieces the dialog shows, so there is one implementation
 * of every figure rather than two.
 *
 * The address is the point: a URL survives a refresh, can be sent to the shop
 * floor, and arrives at the order it names rather than at the list that has to
 * find it again.
 */
export default function OrderDetailPage() {
  const { orderId } = useParams<{ orderId: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const { orders, refreshOrder } = useOrders();
  const { advance, pendingOrderIds, error: phaseError, dismissError } = useOrderPhaseAdvance();
  const { currencySymbol } = useBusinessBranding();
  const [order, setOrder] = useState<Order | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [selectedLineItemIndex, setSelectedLineItemIndex] = useState(0);
  /** The order whose job ticket is currently open, or `null`. */
  const [ticketOrder, setTicketOrder] = useState<Order | null>(null);

  /*
   * Read the record the address names.
   *
   * Seeded from the list when the row is there — the way from the list paints
   * instantly — and then always read from the server, because the list holds one
   * page of orders and a deep link has no list at all. The list is read once per
   * address rather than watched: a background revalidation of the table must not
   * refetch the record the reader is standing on.
   */
  useEffect(() => {
    if (!orderId) {
      setMissing(true);
      setIsLoading(false);
      return;
    }
    const known = orders.find((candidate) => candidate.id === orderId);
    if (known) setOrder(known);
    setIsLoading(true);
    void refreshOrder(orderId)
      .then((fresh) => {
        setOrder(fresh);
        setMissing(false);
      })
      .catch(() => setMissing(true))
      .finally(() => setIsLoading(false));
  }, [orderId, refreshOrder]);

  const lineItems = useMemo(() => (order ? getOrderLineItems(order) : []), [order]);

  const activeLineItem = lineItems[selectedLineItemIndex];

  useEffect(() => {
    if (selectedLineItemIndex < lineItems.length) return;
    setSelectedLineItemIndex(0);
  }, [selectedLineItemIndex, lineItems.length]);

  /**
   * Where "Back to Orders" goes.
   *
   * The list arrives here carrying its own URL — filters included — so the way
   * back lands on the list the reader came from. A deep link has no such memory,
   * so it falls back to the list itself.
   */
  const backTo = (location.state as { from?: string } | null)?.from ?? '/orders';

  const handleAdvancePhase = async (target: Order, direction: -1 | 1) => {
    const fresh = await advance(target, direction);
    // The move is optimistic on the list's rows, and this page is one of them:
    // without the write-back the phase on screen would stay the old one.
    if (fresh) setOrder(fresh);
  };

  const handleRefreshOrder = async (id: string) => {
    const fresh = await refreshOrder(id);
    setOrder(fresh);
    return fresh;
  };

  const handleEditOrder = () => {
    if (!order) return;
    // `returnTo` is this page's own address, so Cancel in the till comes back
    // here — the same hand-off the list used to make, minus the router-state
    // dance that put a dialog back on screen afterwards.
    navigate('/pos', { state: { editOrderId: order.id, returnTo: location.pathname } });
  };

  if (isLoading && !order) {
    return (
      <div className="space-y-3">
        <BackLink to={backTo} label="Back to Orders" />
        <Skeleton className="h-9 w-64" />
        {/*
          The placeholder follows the page it stands in for: two panels in a
          row, then the phase card, then the money. It kept the OLD shape for a
          round — a narrow column beside a wide one — which is exactly the lie a
          skeleton is not allowed to tell, since its whole job is to say what is
          coming. Caught by grepping the deployed bundle for the old grid class,
          not by looking at the screen: the skeleton is gone before an eye lands
          on it.
        */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Skeleton className="h-64 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }

  if (missing || !order) {
    return (
      <div className="space-y-3">
        <BackLink to={backTo} label="Back to Orders" />
        <Card variant="raised" padding="md" className="space-y-2">
          <h2 className="text-sm font-semibold text-ink-gray-8">That order could not be found.</h2>
          <p className="text-xs text-ink-gray-6">
            It may have been deleted, or it may belong to the other shop. Go back to the orders
            list to see what is still there.
          </p>
        </Card>
      </div>
    );
  }

  const isCustom = isCustomOrder(order);
  const balanceDue = orderBalanceDue(order);
  const editable = canEditOrder(order);
  const isOverdue = Boolean(
    order.dueDate &&
      new Date(order.dueDate) < new Date(new Date().toISOString().slice(0, 10)) &&
      order.status !== 'Completed' &&
      order.status !== 'Delivered',
  );

  return (
    <div className="space-y-4">
      <BackLink to={backTo} label="Back to Orders" />

      <div className="flex flex-col gap-4 border-b pb-4 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          {/* `neutral`, explicitly: a work phase carries no colour — the words
              name it. See the note in `Badge.tsx`. */}
          <Badge variant="neutral" size="md" className="mb-2">{order.status}</Badge>
          <h2 className="text-xl font-semibold text-ink-gray-8">{order.customer}</h2>
          <p className="tabular-nums text-xs text-ink-gray-6">#{order.id}</p>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-gray-6">
            <span>Order date {order.date}</span>
            {order.dueDate && (
              <span className={cn('tabular-nums', isOverdue && 'text-ink-red-8')}>Due {order.dueDate}</span>
            )}
          </div>
        </div>
        {/*
          The actions sit beside the name rather than under the fold: a page
          scrolls, and the two things this screen exists to do — hand the floor
          its ticket, and fix a job that is still Pending — should not be at the
          bottom of it.
        */}
        <div className="flex shrink-0 gap-2">
          <Button type="button" variant="secondary" onClick={() => setTicketOrder(order)}>
            Print Job Ticket
          </Button>
          {/*
            Disabled once the job has left Pending — see `utils/orderEditability`.
            The `title` is the only place the reason is stated, the same place the
            list tables' delete control puts it. Gated rather than hidden, so the
            action stays discoverable.
          */}
          <Button
            type="button"
            disabled={!editable}
            onClick={handleEditOrder}
            title={editable ? undefined : ORDER_EDIT_LOCKED_REASON}
          >
            Edit Order
          </Button>
        </div>
      </div>

      {phaseError && <InlineAlert message={phaseError} onDismiss={dismissError} className="text-2xs" />}

      {isOverdue && (
        <InlineAlert
          className="text-2xs"
          message={`This order is overdue (due ${order.dueDate}). Prioritize completion or update the customer.`}
        />
      )}

      {/*
        One row: the job's specifications on the left, its artwork on the right.

        The Boss's call (2026-10-20) — these two panels used to sit in the left
        column of a two-column page, which read as a long narrow stack beside
        the phase card. As a row, the two halves of "what this job is" are read
        side by side, and the phase and the money follow underneath rather
        than beside. It collapses to one column below `lg`, where half a screen
        is too narrow for either panel.
      */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <OrderSpecificationsCard
          order={order}
          lineItems={lineItems}
          selectedLineItemIndex={selectedLineItemIndex}
          onSelectLineItem={setSelectedLineItemIndex}
        />
        <OrderVisualAssets order={order} activeLineItem={activeLineItem} />
      </div>

      {/*
        The notes sit under the row rather than under the specifications alone:
        in the left column they pushed the artwork panel down and made the row's
        two halves different heights, and what they say — how the job is meant
        to be made — applies to both halves.
      */}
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

      {/*
        Then the board, then the money — the order the Boss asked for: where the
        job stands, then what is owed against it.
      */}
      <div aria-busy={pendingOrderIds.has(order.id)}>
        <OrderPhaseControl
          order={order}
          onAdvancePhase={(target, direction) => void handleAdvancePhase(target, direction)}
        />
      </div>
      {isCustom && (
        <>
          {balanceDue > 0 && order.status === 'Ready for Pickup' && (
            <InlineAlert
              tone="warning"
              className="text-2xs"
              message={`Balance due of ${currencySymbol}${balanceDue.toFixed(2)} remains unpaid. Confirm payment before delivery.`}
            />
          )}
          <OrderPaymentPanel order={order} onRefreshOrder={handleRefreshOrder} />
        </>
      )}

      <OrderJobTicketDialog order={ticketOrder} onClose={() => setTicketOrder(null)} />
    </div>
  );
}

/**
 * The way back to the list this order was found on.
 *
 * Plain text and no glyph — the same rule the analytics history pages follow.
 */
function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <Link
      to={to}
      className="inline-block rounded-md text-xs text-ink-gray-6 underline-offset-2 hover:text-ink-gray-8 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-gray-10"
    >
      {label}
    </Link>
  );
}
