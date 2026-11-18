import { Button, Checkbox, DateField, Input, Label, Modal, Textarea } from '../../../../shared/components/ui';
import { InlineAlert } from '../../../../shared/components/feedback/InlineAlert';
import { CustomerSelector } from '../../../customers/components/CustomerSelector';
import type { Customer } from '../../../customers/types';
import type { PosMode } from '../../hooks/usePOSCart';

interface POSOrderDetailsModalProps {
  isOpen: boolean;
  posMode: PosMode;
  customers: Customer[];
  customersLoading: boolean;
  customersError: string | null;
  onRefreshCustomers: () => void;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  allowDuplicateCustomer: boolean;
  onAllowDuplicateCustomerChange: (value: boolean) => void;
  orderNotes: string;
  dueDate: string;
  /**
   * Both halves of the customer arrive together because that is how
   * `CustomerSelector` reports them — a name typed by hand has no id, and a name
   * picked from the list has both.
   */
  onCustomerChange: (customerId: string | null, customerName: string, customerPhone: string, customerEmail: string) => void;
  onCustomerPhoneChange: (value: string) => void;
  onCustomerEmailChange: (value: string) => void;
  onOrderNotesChange: (value: string) => void;
  onDueDateChange: (value: string) => void;
  onClose: () => void;
}

/**
 * The job's details, in a dialog rather than in the cart panel.
 *
 * These three fields used to sit in the panel's header, and the panel's scarcest
 * resource is the height the ITEMS get: measured at 1366×768 the panel is 606px
 * and a custom cart row is 119px, so every pixel spent on chrome is a pixel an
 * item cannot use. A dialog is also the only place with room to give Production
 * Notes the box it always needed — it was a single-line input, and production
 * notes are not one line.
 *
 * **No footer, deliberately.** Every field here writes straight through to the
 * cart, so there is nothing to save and a "Done" button would be describing an
 * action it does not perform. The dialog closes on Escape, on the header's close
 * control, and on a click outside — three ways out, none of them a lie.
 *
 * `max-w-[575px]` is ERPNext's small dialog size, which is what a three-field
 * form takes.
 */
export function POSOrderDetailsModal({
  isOpen,
  posMode,
  customers,
  customersLoading,
  customersError,
  onRefreshCustomers,
  customerId,
  customerName,
  customerPhone,
  customerEmail,
  allowDuplicateCustomer,
  onAllowDuplicateCustomerChange,
  orderNotes,
  dueDate,
  onCustomerChange,
  onCustomerPhoneChange,
  onCustomerEmailChange,
  onOrderNotesChange,
  onDueDateChange,
  onClose,
}: POSOrderDetailsModalProps) {
  const isCustom = posMode === 'custom';
  const linkedCustomer = customerId ? customers.find((customer) => customer.id === customerId) : undefined;
  const matchingName = customerId === null && customerName.trim() !== '' && customers.some((customer) => customer.name.trim().toLowerCase() === customerName.trim().toLowerCase());
  const displayedPhone = customerId !== null ? linkedCustomer?.phone ?? '' : customerPhone;
  const displayedEmail = customerId !== null ? linkedCustomer?.email ?? '' : customerEmail;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isCustom ? 'Order Details' : 'Customer'}
      maxWidth="max-w-[575px]"
    >
      {/*
        The field rhythm, from `Label.tsx`: label → control 6px (`space-y-1.5`),
        field group → group 16px (`space-y-4`). Not the app's 20px page rhythm.
      */}
      <div className="space-y-4">
        {customersError && <div className="space-y-2"><InlineAlert message={customersError} /><Button type="button" variant="secondary" onClick={onRefreshCustomers}>Retry loading customers</Button></div>}
        <label className="block space-y-1.5">
          <Label as="span" required={isCustom}>Customer</Label>
          <CustomerSelector
            customers={customers}
            customerId={customerId}
            customerName={customerName}
            customerPhone={customerPhone}
            customerEmail={customerEmail}
            disabled={customersLoading || customersError !== null}
            onChange={onCustomerChange}
          />
        </label>

        {customerId !== null && !linkedCustomer && !customersLoading && !customersError && (
          <InlineAlert message="This customer is no longer available in this branch. Clear the selection and choose another customer." />
        )}

        {matchingName && <label className="flex items-center gap-2 text-sm text-ink-gray-8"><Checkbox checked={allowDuplicateCustomer} onChange={(event) => onAllowDuplicateCustomerChange(event.target.checked)} />This is a different customer with the same name</label>}

        <label className="block space-y-1.5">
          <Label as="span" required={posMode === 'custom' || (!customerId && Boolean(customerName.trim()))}>Phone number</Label>
          <Input
            type="tel"
            inputMode="numeric"
            pattern="[0-9]{10,11}"
            required={posMode === 'custom' || (!customerId && Boolean(customerName.trim()))}
            value={displayedPhone}
            readOnly={customerId !== null}
            onChange={(event) => onCustomerPhoneChange(event.target.value.replace(/\D/g, '').slice(0, 11))}
            placeholder="10- or 11-digit phone number"
            autoComplete="tel"
          />
          {posMode === 'custom' && customerId !== null && !displayedPhone && (
            <span className="block text-xs text-ink-gray-6">Add this customer’s 10- or 11-digit phone number in Customers before creating a trackable order.</span>
          )}
        </label>

        <label className="block space-y-1.5">
          <Label as="span">Email address</Label>
          <Input
            type="email"
            value={displayedEmail}
            readOnly={customerId !== null}
            onChange={(event) => onCustomerEmailChange(event.target.value)}
            placeholder="Email address"
            autoComplete="email"
          />
        </label>

        {isCustom && (
          <label className="block space-y-1.5">
            <Label as="span">Production Notes</Label>
            {/*
              A `Textarea`, not an `Input`. This is the whole reason the dialog
              exists: a production note reads like "client supplied print-ready
              artwork, two colours, fold to A4" — the single-line field it used
              to be showed about a third of that at a time. `resize-y` comes from
              the primitive, so the cashier can make it taller still.
            */}
            <Textarea
              rows={3}
              className="text-sm"
              value={orderNotes}
              onChange={(e) => onOrderNotesChange(e.target.value)}
              placeholder="Artwork, colours, finishing, anything the shop floor needs."
              aria-label="Production notes"
            />
          </label>
        )}

        {isCustom && (
          <label className="block space-y-1.5">
            <Label as="span" required>Due Date</Label>
            {/*
              PrintSync's own calendar rather than the browser's — ERPNext does
              the same, and a native picker cannot be styled to match the app.
              The wire format is unchanged (`YYYY-MM-DD`, exactly what the column
              and the API's schema want), and the field is still typeable, so
              staff who know the date can key it straight in.

              Empty means "no date promised", which is a legitimate state — the
              service turns a blank into an absent field rather than into a value,
              so it never clears a date by accident.
            */}
            <DateField
              value={dueDate}
              onChange={onDueDateChange}
              placeholder="YYYY-MM-DD"
              ariaLabel="Due date"
            />
          </label>
        )}
      </div>
    </Modal>
  );
}
