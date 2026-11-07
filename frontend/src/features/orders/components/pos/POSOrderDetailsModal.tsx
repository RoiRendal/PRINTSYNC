import { DateField, Label, Modal, Textarea } from '../../../../shared/components/ui';
import { CustomerSelector } from '../../../customers/components/CustomerSelector';
import type { Customer } from '../../../customers/types';
import type { PosMode } from '../../hooks/usePOSCart';

interface POSOrderDetailsModalProps {
  isOpen: boolean;
  posMode: PosMode;
  customers: Customer[];
  customerId: string | null;
  customerName: string;
  orderNotes: string;
  dueDate: string;
  /**
   * Both halves of the customer arrive together because that is how
   * `CustomerSelector` reports them — a name typed by hand has no id, and a name
   * picked from the list has both.
   */
  onCustomerChange: (customerId: string | null, customerName: string) => void;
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
  customerId,
  customerName,
  orderNotes,
  dueDate,
  onCustomerChange,
  onOrderNotesChange,
  onDueDateChange,
  onClose,
}: POSOrderDetailsModalProps) {
  const isCustom = posMode === 'custom';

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
        <label className="block space-y-1.5">
          <Label as="span" required={isCustom}>Customer</Label>
          <CustomerSelector
            customers={customers}
            customerId={customerId}
            customerName={customerName}
            onChange={onCustomerChange}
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
