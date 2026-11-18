import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Badge, Button, ButtonLink, Card, DeleteConfirmModal, Skeleton, Textarea } from '../../../shared/components/ui';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import { cn } from '../../../shared/lib/cn';
import { useBusinessBranding } from '../../../app/providers/BusinessBrandingProvider';
import { useOrders } from '../../../app/stores/useOrderStore';
import { useAuthStore } from '../../../app/stores/useAuthStore';
import { useOrderPhaseAdvance } from '../hooks/useOrderPhaseAdvance';
import { withBranchScope } from '../../../shared/lib/branchScope';
import { useOrderReschedule } from '../hooks/useOrderReschedule';
import { canReschedule } from '../utils/orderEditability';
import { canEditOrder, ORDER_EDIT_LOCKED_REASON } from '../utils/orderEditability';
import { getOrderLineItems } from '../utils/orderLines';
import { orderBalanceDue } from '../utils/orderBalance';
import { isCustomOrder } from '../utils/orderType';
import { phaseTone } from '../utils/phaseTone';
import { overdueNotice } from '../utils/overdueNotice';
import { OrderJobTicketDialog } from '../components/orders/OrderJobTicketDialog';
import { OrderPaymentPanel } from '../components/orders/OrderPaymentPanel';
import { OrderPhaseControl } from '../components/orders/OrderPhaseControl';
import { OrderContactPromptDialog } from '../components/orders/OrderContactPromptDialog';
import { OrderSpecificationsCard } from '../components/orders/OrderSpecificationsCard';
import { OrderVisualAssets } from '../components/orders/OrderVisualAssets';
import { OrderDueDateConfirmDialog } from '../components/calendar/OrderDueDateConfirmDialog';
import { ordersApi } from '../api/ordersApi';
import { ApiError, describeApiError, readApiErrorBody } from '../../../shared/api/errors';
import { showSuccessToast } from '../../../shared/lib/toast';
import { RefreshCw } from '../../../shared/components/ui/icons';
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
  const branchScope = new URLSearchParams(location.search).get('branch') || undefined;
  const canViewAllBranches = useAuthStore((state) => state.currentUser?.canViewAllBranches === true);
  const readOnlyScope = branchScope === 'all' && !canViewAllBranches;
  const navigate = useNavigate();
  const { orders, refreshOrder, updateOrder } = useOrders();
  const { advance, pendingOrderIds, error: phaseError, dismissError } = useOrderPhaseAdvance();
  const { reschedule, isSaving: isSavingDueDate } = useOrderReschedule();
  const { currencySymbol } = useBusinessBranding();
  const hasCancelPermission = useAuthStore((state) => state.permissions.includes('orders.cancel'));
  const hasUpdatePermission = useAuthStore((state) => state.permissions.includes('orders.update'));
  const [order, setOrder] = useState<Order | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [selectedLineItemIndex, setSelectedLineItemIndex] = useState(0);
  /** The order whose job ticket is currently open, or `null`. */
  const [ticketOrder, setTicketOrder] = useState<Order | null>(null);
  /** The order whose phase has just moved and whose customer should be told, or `null`. */
  const [contactOrder, setContactOrder] = useState<Order | null>(null);
  const [isMoveDueDateOpen, setIsMoveDueDateOpen] = useState(false);
  const [nextDueDate, setNextDueDate] = useState('');
  const [moveDueDateError, setMoveDueDateError] = useState<string | null>(null);
  const [isCancelOpen, setIsCancelOpen] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState<{ orderId: string; version: string; text: string } | null>(null);
  const [isSavingNotes, setIsSavingNotes] = useState(false);
  const [notesError, setNotesError] = useState<string | null>(null);
  const canEditNotes = Boolean(order && order.id === orderId && hasUpdatePermission && !readOnlyScope && canReschedule(order));
  const activeNotesDraft = notesDraft?.orderId === orderId ? notesDraft : null;
  const notesVersionChanged = activeNotesDraft !== null && activeNotesDraft.version !== order?.updatedAt;

  const handleSaveNotes = async () => {
    if (!order || !canEditNotes || !activeNotesDraft || notesVersionChanged || isLoading || isSavingNotes) return;
    const notes = activeNotesDraft.text.trim();
    if (notes === (order.notes ?? '').trim()) return;
    setIsSavingNotes(true);
    setNotesError(null);
    try {
      const fresh = await updateOrder(order.id, { notes }, activeNotesDraft.version, branchScope === 'all' ? order.branchId : branchScope);
      setOrder((current) => current?.id === fresh.id ? fresh : current);
      setNotesDraft(null);
      showSuccessToast('Production notes saved');
    } catch (error: unknown) {
      setNotesError(describeApiError(error, 'The production notes could not be saved.'));
      const code = readApiErrorBody(error)?.code;
      if (code === 'ORDER_CONFLICT' || code === 'ORDER_PHASE_LOCKED') {
        try {
          const fresh = await refreshOrder(order.id);
          setOrder((current) => current?.id === fresh.id ? fresh : current);
        } catch {
          // Keep the draft and original save error visible.
        }
      }
    } finally {
      setIsSavingNotes(false);
    }
  };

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
   * Where the back link goes, and what it calls itself.
   *
   * The list arrives here carrying its own URL — filters included — so the way
   * back lands on the list the reader came from. A deep link has no such memory,
   * so it falls back to the list itself.
   *
   * Since 2026-10-24 the Workspace's worklist opens orders too, so the label can
   * no longer be a constant: a link that reads "Back to Orders" and lands on the
   * dashboard is a small lie, and the reader has no reason to expect it.
   */
  const backTo = (location.state as { from?: string } | null)?.from ?? '/orders';
  const backLabel = backTo.startsWith('/dashboard') ? 'Back to Dashboard' : 'Back to Orders';

  const handleAdvancePhase = async (target: Order, direction: -1 | 1) => {
    // Delivered is terminal and read-only. Keep the guard even though its
    // visible phase arrows are disabled, so a stale callback cannot reopen it.
    if (target.status === 'Delivered' || target.status === 'Cancelled') return;
    const fresh = await advance(target, direction, branchScope === 'all' ? target.branchId : undefined);
    // The move is optimistic on the list's rows, and this page is one of them:
    // without the write-back the phase on screen would stay the old one.
    if (fresh) {
      setOrder(fresh);
      // The write landed, so the customer should hear it — the prompt is the
      // Boss's call (2026-10-21) and opens only for a move that actually
      // happened: a refused write has nothing to tell anyone.
      setContactOrder(fresh);
    }
  };

  const handleRefreshOrder = async (id: string) => {
    const fresh = await refreshOrder(id);
    setOrder(fresh);
    return fresh;
  };

  const handleManualRefresh = async () => {
    if (!order || isRefreshing) return;
    setIsRefreshing(true);
    setRefreshError(null);
    try {
      setOrder(await refreshOrder(order.id));
    } catch (error: unknown) {
      setRefreshError(error instanceof ApiError ? error.message : 'The order could not be refreshed. Try again.');
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleCancelOrder = async () => {
    if (!order || order.status !== 'Pending' || !isCustom || isCancelling) return;
    setIsCancelling(true);
    setCancelError(null);
    try {
      setOrder(await ordersApi.cancel(order.id, branchScope === 'all' ? order.branchId : undefined));
      setIsCancelOpen(false);
      showSuccessToast('Order cancelled');
    } catch (error: unknown) {
      setCancelError(error instanceof ApiError ? error.message : 'The order could not be cancelled.');
      try { setOrder(await refreshOrder(order.id)); } catch { /* Keep the cancellation error visible. */ }
    } finally {
      setIsCancelling(false);
    }
  };

  const handleDueDateMove = async () => {
    const dueDate = nextDueDate;
    if (!order || isSavingDueDate || dueDate === (order.dueDate ?? '')) return;
    setMoveDueDateError(null);
    const refusal = await reschedule({
      id: order.id,
      branchId: order.branchId,
      customer: order.customer,
      status: order.status,
      date: order.date,
      ...(order.dueDate ? { dueDate: order.dueDate } : {}),
      amount: order.amount,
      isCustom: order.isCustom,
      updatedAt: order.updatedAt,
    }, dueDate, branchScope === 'all' ? order.branchId : undefined);
    if (refusal) {
      setMoveDueDateError(refusal);
      // The compare-and-swap refused a stale date. Refresh so the page shows
      // the version that won, while keeping the explanation visible.
      try {
        setOrder(await refreshOrder(order.id));
      } catch {
        // Preserve the original save error; a later page refresh can retry.
      }
      return;
    }
    try {
      setOrder(await refreshOrder(order.id));
      setIsMoveDueDateOpen(false);
    } catch {
      setMoveDueDateError('The date was saved, but the order could not be refreshed. Reload this page to see the latest details.');
    }
  };

  const handleEditOrder = () => {
    if (!order) return;
    // `returnTo` is this page's own address, so Cancel in the till comes back
    // here — the same hand-off the list used to make, minus the router-state
    // dance that put a dialog back on screen afterwards.
    navigate(withBranchScope('/pos', branchScope === 'all' ? order.branchId : branchScope), { state: { editOrderId: order.id, returnTo: `${location.pathname}${location.search}` } });
  };

  if (isLoading && !order) {
    return (
      <div className="space-y-3">
        <BackLink to={backTo} label={backLabel} />
        <Skeleton className="h-9 w-64" />
        {/*
          The placeholder follows the page it stands in for — the #193 lesson,
          twice over: it kept the OLD shape for a round, and nobody can catch
          that with an eye because the placeholder is gone in a few hundred
          milliseconds. Now it is the page's own stack: specifications, artwork,
          notes, phase — one band per thing that is coming, in the order it
          comes. The money is not here: its panel only exists on the loaded page.
        */}
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }

  if (missing || !order) {
    return (
      <div className="space-y-3">
        <BackLink to={backTo} label={backLabel} />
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
  const isDelivered = order.status === 'Delivered';
  const balanceDue = orderBalanceDue(order);
  const editable = canEditOrder(order);
  const isOverdue = Boolean(
    order.dueDate &&
      new Date(order.dueDate) < new Date(new Date().toISOString().slice(0, 10)) &&
      order.status !== 'Delivered' && order.status !== 'Cancelled',
  );

  return (
    <div className="space-y-4">
      <BackLink to={backTo} label={backLabel} />

      <div className="flex flex-col gap-4 border-b pb-4 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          {/* The phase's own colour — the same table the row, the calendar chip
              and the quick-look dialog read, so a job cannot change hue between
              the list and the record it opens. */}
          <Badge variant={phaseTone(order.status)} size="md" className="mb-2">{order.status}</Badge>
          <h2 className="text-xl font-semibold text-ink-gray-8">{order.customer}</h2>
          <p className="tabular-nums text-xs text-ink-gray-6">#{order.id}</p>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-gray-6">
            <span>Order date {order.date}</span>
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn('tabular-nums', isOverdue && 'text-ink-red-8')}>
                {order.dueDate ? `Due ${order.dueDate}` : 'No due date'}
              </span>
              {!readOnlyScope && <Button
                type="button"
                variant="secondary"
                disabled={!canReschedule(order) || isSavingDueDate}
                onClick={() => {
                  setNextDueDate(order.dueDate ?? '');
                  setMoveDueDateError(null);
                  setIsMoveDueDateOpen(true);
                }}
              >
                Move Due Date
              </Button>}
            </div>
          </div>
        </div>
        {/*
          The actions sit beside the name rather than under the fold: a page
          scrolls, and the two things this screen exists to do — hand the floor
          its ticket, and fix a job that is still Pending — should not be at the
          bottom of it.
        */}
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => void handleManualRefresh()}
            disabled={isRefreshing}
            aria-label="Refresh order"
            title="Refresh order"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', isRefreshing && 'animate-spin')} aria-hidden="true" />
          </Button>
          <Button type="button" variant="secondary" onClick={() => setTicketOrder(order)}>
            Print Job Ticket
          </Button>
          {/*
            Disabled once the job has left Pending — see `utils/orderEditability`.
            The `title` is the only place the reason is stated, the same place the
            list tables' delete control puts it. Gated rather than hidden, so the
            action stays discoverable.
          */}
          {!readOnlyScope && <Button
            type="button"
            disabled={!editable}
            onClick={handleEditOrder}
            title={editable ? undefined : ORDER_EDIT_LOCKED_REASON}
          >
            Edit Order
          </Button>}
          {!readOnlyScope && isCustom && hasCancelPermission && order.status === 'Pending' && <Button
            type="button"
            variant="danger"
            onClick={() => { setCancelError(null); setIsCancelOpen(true); }}
          >
            Cancel Order
          </Button>}
        </div>
      </div>

      {phaseError && <InlineAlert message={phaseError} onDismiss={dismissError} className="text-2xs" />}
      {refreshError && <InlineAlert message={refreshError} onDismiss={() => setRefreshError(null)} className="text-2xs" />}
      {isOverdue && (
        <InlineAlert
          className="text-2xs"
          message={overdueNotice(order)}
        />
      )}

      <div className="space-y-4">
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(18rem,1fr)]">
          <OrderSpecificationsCard
            order={order}
            lineItems={lineItems}
            selectedLineItemIndex={selectedLineItemIndex}
            onSelectLineItem={setSelectedLineItemIndex}
          />
          <OrderVisualAssets order={order} activeLineItem={activeLineItem} />
        </div>

        <section className="space-y-2" aria-labelledby="production-notes-heading">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="production-notes-heading" className="label-caps text-ink-gray-6">Production Notes</h3>
            {canEditNotes && !activeNotesDraft && (
              <Button type="button" variant="secondary" disabled={isLoading || isSavingNotes} onClick={() => {
                setNotesError(null);
                setNotesDraft({ orderId: order.id, version: order.updatedAt, text: order.notes ?? '' });
              }}>
                {order.notes ? 'Edit Notes' : 'Add Notes'}
              </Button>
            )}
          </div>
          <div className="whitespace-pre-wrap break-words rounded-[var(--radius-card)] border p-3 text-xs text-ink-gray-8">
            {order.notes || 'No production notes.'}
          </div>
          {activeNotesDraft && (
            <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void handleSaveNotes(); }}>
              <Textarea
                aria-label="Edit production notes"
                rows={4}
                value={activeNotesDraft.text}
                disabled={isSavingNotes}
                onChange={(event) => setNotesDraft({ ...activeNotesDraft, text: event.target.value })}
              />
              {notesError && <InlineAlert message={notesError} className="text-2xs" />}
              {notesVersionChanged && canEditNotes && (
                <InlineAlert message="Review the latest notes above. Copy your draft before cancelling if you want to use it in a new edit." className="text-2xs" />
              )}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={!canEditNotes || isLoading || isSavingNotes || notesVersionChanged || activeNotesDraft.text.trim() === (order.notes ?? '').trim()}>
                  {isSavingNotes ? 'Saving Notes…' : 'Save Notes'}
                </Button>
                <Button type="button" variant="secondary" disabled={isSavingNotes} onClick={() => setNotesDraft(null)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}
        </section>

      </div>

      {!readOnlyScope && order.status !== 'Cancelled' && <div aria-busy={pendingOrderIds.has(order.id)}>
        <OrderPhaseControl
          order={order}
          onAdvancePhase={(target, direction) => void handleAdvancePhase(target, direction)}
        />
      </div>}
      {isCustom && (
        <>
          {balanceDue > 0 && order.status === 'In Transit' && (
            <InlineAlert
              tone="warning"
              className="text-2xs"
              message={`Balance due of ${currencySymbol}${balanceDue.toFixed(2)} remains unpaid. Confirm payment before delivery.`}
            />
          )}
          <OrderPaymentPanel order={order} onRefreshOrder={handleRefreshOrder} writeBranch={branchScope === 'all' ? order.branchId : undefined} readOnly={readOnlyScope || isDelivered || order.status === 'Cancelled'} />
        </>
      )}

      <OrderJobTicketDialog order={ticketOrder} onClose={() => setTicketOrder(null)} />
      <OrderContactPromptDialog order={contactOrder} onClose={() => setContactOrder(null)} />
      <OrderDueDateConfirmDialog
        isOpen={isMoveDueDateOpen}
        onClose={() => {
          setIsMoveDueDateOpen(false);
          setMoveDueDateError(null);
        }}
        event={order ? {
          id: order.id,
          branchId: order.branchId,
          customer: order.customer,
          status: order.status,
          date: order.date,
          ...(order.dueDate ? { dueDate: order.dueDate } : {}),
          amount: order.amount,
          isCustom: order.isCustom,
          updatedAt: order.updatedAt,
        } : null}
        nextDate={nextDueDate}
        onDateChange={setNextDueDate}
        isSaving={isSavingDueDate}
        error={moveDueDateError}
        onConfirm={() => void handleDueDateMove()}
      />
      <DeleteConfirmModal
        isOpen={isCancelOpen}
        itemLabels={[`${order.customer} — order #${order.id}`]}
        isBusy={isCancelling}
        onClose={() => { setIsCancelOpen(false); setCancelError(null); }}
        onConfirm={() => void handleCancelOrder()}
        title="Cancel Custom Order"
        verb="cancel this order"
        note="The order will be locked, tracked inventory will be returned, and recorded customer payments will be marked as refunded. Process any cash or card refund separately."
      >
        {cancelError && <InlineAlert message={cancelError} className="text-2xs" />}
      </DeleteConfirmModal>
    </div>
  );
}

/**
 * The way back to the list this order was found on.
 *
 * A button-style link, keeping native navigation semantics while reading as an
 * action users can press.
 */
function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <ButtonLink to={to}>
      {label}
    </ButtonLink>
  );
}
