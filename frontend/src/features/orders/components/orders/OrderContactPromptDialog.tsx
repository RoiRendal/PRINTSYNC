import { useEffect, useState } from 'react';
import { Button, Modal, Skeleton } from '../../../../shared/components/ui';
import { customersApi } from '../../../customers/api/customersApi';
import type { Customer } from '@printsync/shared-types';
import type { Order } from '../../types';

interface OrderContactPromptDialogProps {
  /**
   * The order whose phase has just moved, or `null` when there is nothing to
   * prompt about. Closed-is-unrendered, the same decision `OrderJobTicketDialog`
   * makes with its order prop.
   */
  order: Order | null;
  onClose: () => void;
}

/**
 * The nudge to tell the customer where their job stands.
 *
 * The Boss's call (2026-10-21): the moment a phase moves, someone should be
 * prompted to pick up the phone or fire off an email — the shop knows the job
 * advanced and the customer does not, which is exactly the gap this dialog
 * closes. It opens on a successful move only: a refused write (a lost race,
 * a conflict) has nothing to tell the customer.
 *
 * The contact details are read from the linked customer when the order names
 * one (`customerId`), and the two links are the point — `mailto:` and `tel:`
 * open the customer's mail program or dialer directly, because a number the
 * user has to retype is a number that does not get called. An order with no
 * linked customer, or a read that fails, falls back to the name and says so
 * plainly rather than guessing at contact details.
 */
export function OrderContactPromptDialog({ order, onClose }: OrderContactPromptDialogProps) {
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!order) {
      setCustomer(null);
      setFailed(false);
      return;
    }
    if (!order.customerId) {
      // Nothing to look up: the order was made against a name, not a record.
      setCustomer(null);
      setIsLoading(false);
      return;
    }
    let live = true;
    setIsLoading(true);
    void customersApi
      .get(order.customerId)
      .then((data) => { if (live) { setCustomer(data); setFailed(false); } })
      .catch(() => { if (live) setFailed(true); })
      .finally(() => { if (live) setIsLoading(false); });
    return () => { live = false; };
  }, [order]);

  if (!order) return null;

  const email = customer?.email?.trim() ?? '';
  const phone = customer?.phone?.trim() ?? '';
  const hasContact = email.length > 0 || phone.length > 0;

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Contact the Customer"
      maxWidth="max-w-sm"
      footer={
        <div className="flex justify-end">
          <Button type="button" variant="primary" onClick={onClose} data-autofocus>
            Done
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-ink-gray-8">
          {order.customer}&rsquo;s order is now {order.status}. Let them know:
        </p>

        {isLoading && (
          /* A shape, never a spinner — the two rows the contact block is
             about to have, in the geometry they will have. */
          <div className="space-y-2" role="status" aria-label="Loading customer contact details">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-5 w-52" />
          </div>
        )}

        {!isLoading && failed && (
          <p className="text-sm text-ink-gray-6">
            Their contact details could not be loaded. You can find them on the Customers page.
          </p>
        )}

        {!isLoading && !failed && !hasContact && (
          <p className="text-sm text-ink-gray-6">
            No email or phone number on file for this customer. Their details can be added on the
            Customers page.
          </p>
        )}

        {!isLoading && !failed && hasContact && (
          <div className="space-y-2">
            <p className="text-sm font-medium text-ink-gray-8">{order.customer}</p>
            {email.length > 0 && (
              <p className="flex items-baseline gap-2 text-sm">
                <span className="w-12 shrink-0 text-xs text-ink-gray-6">Email</span>
                <a
                  href={`mailto:${email}`}
                  className="text-ink-gray-8 underline underline-offset-2 hover:text-ink-gray-6"
                >
                  {email}
                </a>
              </p>
            )}
            {phone.length > 0 && (
              <p className="flex items-baseline gap-2 text-sm">
                <span className="w-12 shrink-0 text-xs text-ink-gray-6">Phone</span>
                <a
                  href={`tel:${phone.replace(/[^\d+]/g, '')}`}
                  className="text-ink-gray-8 underline underline-offset-2 hover:text-ink-gray-6"
                >
                  {phone}
                </a>
              </p>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
