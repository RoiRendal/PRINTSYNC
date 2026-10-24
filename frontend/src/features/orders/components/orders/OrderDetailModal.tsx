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
import { phaseTone } from '../../utils/phaseTone';
import { OrderPhaseControl } from './OrderPhaseControl';
import { OrderSpecificationsCard } from './OrderSpecificationsCard';

interface OrderDetailModalProps {
  order: Order | null;
  onClose: () => void;
  /**
   * Where the whole record lives.
   *
   * This dialog is a quick look over the list — enough to decide what to do
   * next, and nothing that needs room. The order's page at `/orders/<id>` is the
   * record, and this is the one way to it: an address that survives a refresh
   * and can be sent to the shop floor.
   */
  onSeeFull: (order: Order) => void;
}

/**
 * A quick look at one order, opened from the Orders table's row click.
 *
 * It keeps what a person glancing at a row needs — who the job is for, when it
 * is due, what it is, what is still owed, and where it stands in production —
 * and hands everything else to the order's page. Nothing here edits: a job is
 * moved along the board and reworked on the page, where the whole record is on
 * screen and the arrows sit beside the history they affect.
 */
export function OrderDetailModal({ order, onClose, onSeeFull }: OrderDetailModalProps) {
  const { currencySymbol } = useBusinessBranding();
  const [selectedLineItemIndex, setSelectedLineItemIndex] = useState(0);

  const selectedOrderLineItems = useMemo(() => {
    if (!order) return [];
    return getOrderLineItems(order);
  }, [order]);

  const selectedOrderIsCustom = order ? isCustomOrder(order) : false;
  const balanceDue = order ? orderBalanceDue(order) : 0;

  // A new order must not inherit the previous order's selected line. The
  // specifications card reads the index for the line it shows as current, and it
  // is state only this dialog holds.
  useEffect(() => {
    setSelectedLineItemIndex(0);
  }, [order]);

  return (
    <Modal
      isOpen={!!order}
      onClose={onClose}
      title="Order Production Detail"
      maxWidth="max-w-2xl"
    >
      {order && (
        <div className="space-y-4">
          <div className="flex flex-col gap-4 border-b pb-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              {/* The phase's own colour, from the one table that decides it —
                  the same one the table row and the calendar chip read. */}
              <Badge variant={phaseTone(order.status)} size="md" className="mb-2">{order.status}</Badge>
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
                    {order.dueDate}</p>
                </div>
              )}
            </div>
          </div>

          <OrderSpecificationsCard
            order={order}
            lineItems={selectedOrderLineItems}
            selectedLineItemIndex={selectedLineItemIndex}
            onSelectLineItem={setSelectedLineItemIndex}
          />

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

          {/*
            Where the job stands — the progress bar and the phase words, and no
            arrows: the Boss asked for this card to read as a fact in the dialog.
            The moves live on the order's page, which is also the only place a
            click can change anything about the record.
          */}
          <OrderPhaseControl order={order} />

          {/*
            The way out to the whole record — ERPNext's "Edit Full Form" move,
            adapted: this dialog is a quick look, the page is the record.

            `primary` on purpose: it is now the dialog's ONLY action, which is
            exactly the case the button budget reserves the dark fill for. While
            it sat above Print and Edit it was secondary, because three buttons
            cannot all be the dominant one.
          */}
          <Button
            type="button"
            variant="primary"
            fullWidth
            onClick={() => order && onSeeFull(order)}
          >
            See Full Details
          </Button>
        </div>
      )}
    </Modal>
  );
}
