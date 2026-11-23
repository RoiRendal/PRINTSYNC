import { useState } from 'react';
import { Trash2 } from '../../../../shared/components/ui/icons';
import type { Design } from '../../../designs/types';
import type { CartItem, PrintType } from '../../types';
import type { CartTotals } from '../../hooks/useCartTotals';
import { Button, Input, Modal, NumberField, SurfaceCard, Stepper } from '../../../../shared/components/ui';
import { EmptyState } from '../../../../shared/components/feedback/EmptyState';
import { POSItemDetailsModal } from './POSItemDetailsModal';
import { cartLineTotal } from '../../utils/cartLineTotal';
import { POSOrderDetailsModal } from './POSOrderDetailsModal';
import type { Customer } from '../../../customers/types';
import { buy12Get1FreeQuantity } from '../../utils/quantityDiscount';
import { useBusinessBranding } from '../../../../app/providers/BusinessBrandingProvider';

interface POSCartProps {
  cart: CartItem[];
  designs: Design[];
  posMode: 'retail' | 'custom';
  editingOrderId: string | null;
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
  /**
   * The job's promised date, `YYYY-MM-DD`, or `''` for "none set".
   *
   * Only rendered in Custom mode: a counter sale is paid for and done, so it has
   * no date to be promised by.
   */
  dueDate: string;
  vatRatePercent: number;
  totals: CartTotals;
  quantityDiscountEnabled: boolean;
  onQuantityDiscountEnabledChange: (enabled: boolean) => void;
  currencySymbol: string;
  onCustomerNameChange: (value: string) => void;
  onCustomerIdChange: (id: string | null) => void;
  onCustomerPhoneChange: (value: string) => void;
  onCustomerEmailChange: (value: string) => void;
  onOrderNotesChange: (value: string) => void;
  onDueDateChange: (value: string) => void;
  onVatRatePercentChange: (value: number) => void;
  onUpdateQty: (index: number, delta: number) => void;
  /** Sets one line's quantity outright, for the typed path. */
  onSetQty: (index: number, qty: number) => void;
  onSetLinePrice: (index: number, price: number) => void;
  onSetBuy12Get1Enabled: (index: number, enabled: boolean) => void;
  /** Sets one line's apparel printing charge, in currency. */
  onSetLinePrintingCost: (index: number, amount: number) => void;
  /** Sets one line's printing process, or clears it (`null` = no printing). */
  onSetPrintType: (index: number, printType: PrintType | null, specs?: Pick<CartItem, 'dtfFrontPrintSize' | 'dtfBackPrintSize' | 'printSides'>) => void;
  onAddCustomerSuppliedApparel: (name: string) => void;
  onRemoveFromCart: (index: number) => void;
  onOpenDesignSelector: (index: number) => void;
  onReset: () => void;
  onCheckout: () => void;
  /**
   * Leaves an edit without saving and returns to the order's own dialog.
   *
   * Only reachable while `editingOrderId` is set — a new sale has nothing to
   * cancel back to, so the control is not rendered at all in that case.
   */
  onCancelEdit: () => void;
}

/**
 * The name of the design a line carries, or `undefined` when it has none.
 *
 * `undefined` also covers the case where the line names a design the catalogue no
 * longer holds — the caller falls back to "Select design" either way, which is
 * the honest reading of a line whose artwork cannot be shown.
 */
function designNameFor(item: CartItem, designs: Design[]): string | undefined {
  return item.designId ? designs.find((d) => d.id === item.designId)?.name : undefined;
}

export function POSCart({
  cart,
  designs,
  posMode,
  editingOrderId,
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
  vatRatePercent,
  totals,
  quantityDiscountEnabled,
  onQuantityDiscountEnabledChange,
  currencySymbol,
  onCustomerNameChange,
  onCustomerIdChange,
  onCustomerPhoneChange,
  onCustomerEmailChange,
  onOrderNotesChange,
  onDueDateChange,
  onVatRatePercentChange,
  onUpdateQty,
  onSetQty,
  onSetLinePrice,
  onSetBuy12Get1Enabled,
  onSetLinePrintingCost,
  onSetPrintType,
  onAddCustomerSuppliedApparel,
  onRemoveFromCart,
  onOpenDesignSelector,
  onReset,
  onCheckout,
  onCancelEdit,
}: POSCartProps) {
  const [isCustomerApparelOpen, setCustomerApparelOpen] = useState(false);
  const [customerApparelName, setCustomerApparelName] = useState('');
  const { buyXGetOneThreshold } = useBusinessBranding();
  const { subtotal, discount: appliedDiscount, tax, total } = totals;
  /**
   * Which line is open in Item Details, if any.
   *
   * Owned here rather than by the page: it is a property of this panel's layout,
   * not of the sale. `cart[selectedLine]` is read defensively when the dialog
   * renders, so a line removed from under an open dialog closes it instead of
   * showing an empty detail — the index is only ever a pointer into `cart`, and
   * the cart can change while the dialog is open (the design modal, a background
   * refresh of the catalogue).
   */
  const [selectedLine, setSelectedLine] = useState<number | null>(null);
  const detailItem = selectedLine !== null ? cart[selectedLine] : undefined;

  /**
   * Whether the job-details dialog is open.
   *
   * The customer, the production notes and the due date live in a DIALOG rather
   * than in this panel, because the panel's scarcest resource is the height the
   * ITEMS get: measured at 1366×768 it is 606px tall and a custom cart row is
   * 119px, so every pixel of chrome is a pixel an item cannot use. The panel
   * keeps a one-line summary of the same facts instead, which is what still tells
   * the cashier whose order they are building.
   *
   * The state is local, like `selectedLine`: it is a property of this panel's
   * layout, not of the sale. It also means the panel needs no new props — it
   * already receives every value and setter the dialog needs.
   */
  const [isOrderDetailsOpen, setIsOrderDetailsOpen] = useState(false);
  /**
   * Whether the money breakdown under the Total is unfolded.
   *
   * Folded by default, because the panel's scarcest resource is the height the
   * items get and the footer was spending 231px of a 606px panel: most sales
   * carry no discount and never touch the VAT rate, and the Total is the one
   * figure the cashier actually reads.
   */
  const [isBreakdownOpen, setIsBreakdownOpen] = useState(false);

  const hasCustomer = customerName.trim().length > 0;
  /*
   * Money the breakdown is currently holding: anything taken off, and the
   * printing charge added on. The name says "adjustment" rather than "discount"
   * because the printing charge is the other direction — but the rule is the
   * same one, and it is about money the cashier must be able to see.
   */
  const hasMoneyAdjustment = totals.discount > 0 || totals.printingCost > 0;
  /**
   * Whether that money was live on the PREVIOUS render.
   *
   * The money used to force the breakdown open AND keep the toggle unrendered
   * while it did — money coming off a sale, or added to it, was never to be
   * something the cashier had to go looking for. But that dropped the
   * "Hide details" toggle out from under the cashier the moment a line
   * discount or a printing charge was on the sale (reported from the till,
   * 2026-10-18), and a fold the cashier cannot fold is not their fold: the
   * control's whole job is to let THEM decide what the panel shows, and
   * nothing about money changes that.
   *
   * What survives of the old rule is the moment money APPEARS: the first live
   * discount or charge still unfolds the breakdown by itself, so the money is
   * never something to go looking for — it is simply there. After that the
   * fold is the cashier's again, exactly as it is with no money on the sale.
   * `moneyWasLive` is what tells the two renderings apart: money that was
   * already live on the previous render is money the cashier has seen, and
   * re-unfolding on every keystroke of it would take the fold back off them.
   *
   * It starts `false` on purpose: money live on the very first render — an
   * order being reworked, opened with its discount already in place — counts
   * as money APPEARING, and unfolds the breakdown the same way.
   */
  const [moneyWasLive, setMoneyWasLive] = useState(false);
  if (hasMoneyAdjustment !== moneyWasLive) {
    /*
     * React's documented render-phase state update for "adjusting state when
     * props change": the component re-renders immediately with the new value,
     * no intermediate paint. Money appearing unfolds the breakdown; money
     * disappearing leaves the fold wherever the cashier last put it — clearing
     * a discount is not a reason to unfold anything.
     */
    setMoneyWasLive(hasMoneyAdjustment);
    if (hasMoneyAdjustment) setIsBreakdownOpen(true);
  }

  /*
   * Header and footer are `shrink-0`; only the list between them takes the
   * leftover height and scrolls. That is what keeps the totals and the action
   * row in the same place whether the cart holds one line or forty — a cashier
   * should not have to hunt for the button that finishes the sale.
   *
   * The footer no longer needs a `max-h` guess: below `xl` the panel keeps the
   * 60vh cap it always had, from `xl` up the grid gives it a real height and the
   * list answers to that instead.
   */
  return (
    <SurfaceCard className="flex w-full min-w-0 shrink-0 flex-col overflow-hidden p-0 xl:h-full xl:shrink">
      {/*
        The heading carries three things: what this panel is, how many lines are
        in it, and — on a second line — whose order it is and when it is promised.
        That last one is the job-details SUMMARY, and it lives here rather than in
        a block of its own because the panel's height is a budget the items pay
        for: this line costs ~20px where the three fields it stands for cost 197px.

        It is a button, and it is the only way into the job-details dialog. The
        customer's name stays on screen deliberately — it is the sale's HEADER,
        the one thing that says whose order is being built, and it was moved out
        of the scrolling list for exactly that reason. The dialog holds the
        FIELDS; this line holds the FACT.

        `px-4 pt-4` rather than `p-4`: the rule below is drawn by the inner div's
        own padding, so an outer bottom padding would stack dead space on top of
        the list's own.

        No `label-caps`: the app's one uppercase treatment is reserved for group
        headers, and a panel title reads as a title — sentence case, `text-sm`,
        the same treatment `CardTitle` gives every other card heading. The count
        is a figure, so it is muted ink like every other figure, not a tinted pill.
      */}
      <div className="relative shrink-0 px-4 pt-4">
        <div className="relative border-b border-[var(--color-outline-gray-1)] pb-2.5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-ink-gray-8">
              {posMode === 'retail' ? 'Item Cart' : editingOrderId ? 'Custom Order Update' : 'Custom Cart'}
            </h2>
            {/*
              `dark:text-zinc-400`, not the `-500` the footer labels use. The pill's
              tint used to carry the contrast; on the bare panel fill the same
              `zinc-500` measures 3.52:1 against `--app-surface`, under the 4.5:1
              floor for 10px type. `zinc-400` measures 6.49:1 and is the step the
              "· optional" hint beside it already uses.
            */}
            {/*
              "item(s)" rather than "items": the count reads the same whether there
              is one line or forty, so the label never flickers between singular and
              plural as the cashier adds and removes stock.
            */}
            <span className="text-sm font-regular tabular-nums text-ink-gray-6">{cart.length} item(s)</span>
          </div>

          {/*
            The summary line. Named, it reads as the fact it is — who, and when —
            with "Edit" as the explicit way in; unnamed, it reads as the errand,
            in the accent the old "Customer" field label used, because accent in
            this app means "press me".

            "No due date" is stated rather than left blank on purpose: a missing
            promise date is the exact defect the due date was added to fix, so its
            absence is worth saying out loud rather than hiding behind a click.
          */}
          {posMode === 'custom' && <Button
            type="button"
            variant="secondary"
            fullWidth
            onClick={() => setIsOrderDetailsOpen(true)}
            className={hasCustomer ? 'mt-1 h-auto min-h-10 justify-center px-3 py-2 text-center' : 'mt-1'}
            aria-label={hasCustomer ? 'Edit sale details' : 'Add customer, notes and due date'}
            aria-haspopup="dialog"
          >
            {hasCustomer ? (
              <>
                <span className="min-w-0 truncate text-sm font-medium text-ink-gray-8">
                  {customerName}
                </span>
                {posMode === 'custom' && (
                  <span className="shrink-0 text-sm font-regular tabular-nums text-ink-gray-6">
                    ({dueDate ? `Due ${dueDate}` : 'No due date'})
                  </span>
                )}
              </>
            ) : (
              <span className="min-w-0 truncate text-center text-sm font-regular text-surface-gray-10 dark:text-app-accent-soft">
                Add customer, notes and due date
              </span>
            )}
          </Button>}
          {posMode === 'custom' && (
            <Button type="button" variant="secondary" fullWidth className="mt-3" onClick={() => setCustomerApparelOpen(true)}>
              Add customer-supplied apparel
            </Button>
          )}
        </div>
      </div>

      {/*
        The customer, the production notes and the due date used to be a block
        HERE, and before that they were a fold driven by focus leaving them. Both
        are gone: the three fields now live in `POSOrderDetailsModal`, and this
        panel keeps only the one-line summary in its heading above.

        What did NOT change is the reason the customer was ever moved out of the
        scrolling list — it is the sale's HEADER, and the name of the person the
        job is being built for must not scroll away with the items. The summary
        line is what holds that line, and it is never folded away.
      */}

      <div className="scrollbar-thin max-h-[60vh] space-y-2.5 overflow-y-auto px-4 pb-4 xl:max-h-none xl:min-h-0 xl:flex-1">
        {/*
          The list is always on screen. Tapping a name opens the line's details
          in a DIALOG — the same way "Add customer" opens the job details — so
          the row's less-frequent edits (rate, discount, print type, printing
          cost) no longer displace the list, and the other lines stay exactly
          where the cashier left them.
        */}
        {cart.length === 0 ? (
          /*
           * One sentence, no glyph. The old pair of lines told the cashier what
           * to do and what the two modes are; the toolbar above already carries
           * Retail / Custom, and the totals below already read zero. A picture
           * of an empty tray said nothing the sentence does not.
           */
          <EmptyState title="No items in cart." className="py-10" />
        ) : (
          cart.map((item, idx) => (
            <div key={`${item.id}-${idx}`} className="rounded-[var(--radius-card)] border p-2.5">
              <div className="flex gap-3">
                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="flex items-start justify-between gap-2">
                    {/*
                      The name is the way into Item Details. It is a real button
                      rather than a click handler on the row because the row also
                      contains a stepper and a trash control, and a button cannot
                      contain buttons — wrapping the whole row would nest them.
                      The stepper stays inline: bumping a quantity is the edit a
                      cashier makes constantly, and sending it through a second
                      screen to save one click would be a regression.
                    */}
                    <button
                      type="button"
                      onClick={() => setSelectedLine(idx)}
                      title={`Edit ${item.name}`}
                      className="min-w-0 cursor-pointer truncate text-left text-sm font-regular leading-tight text-ink-gray-8 hover:underline hover:decoration-dotted hover:underline-offset-2"
                    >
                      {item.name}
                    </button>
                    <button type="button" onClick={() => onRemoveFromCart(idx)} className="cursor-pointer text-ink-gray-6 hover:text-ink-red-8 dark:hover:text-red-300" aria-label={`Remove ${item.name}`}>
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  {item.customerSupplied && <span className="mt-1 text-xs text-ink-gray-6">Customer supplied</span>}
                  {/*
                    The line's controls, on ONE row: quantity, design, line total.

                    The design control used to be a full-width button on a row of
                    its own behind a rule — 46px of every custom line, spent on the
                    control a line is touched least. Measured, that is what made a
                    custom row 119px; folding it in here takes the row to ~73px,
                    which is 3 -> 4 visible items at 1366x768.

                    ⚠ What did NOT change: the state is still carried by the WORDS,
                    and a fill still only says "press me". This button's fill used
                    to BE the status readout — dark once artwork was attached — and
                    a state painted as a button's fill is the inversion this whole
                    round removed. The label carries the state now: the design's
                    NAME when one is set, "Select design" when none is. The chip
                    that used to sit beside the button went because the label IS the
                    name, and the full name comes back on hover the way every
                    clipped value in this app does. No cue was dropped, only merged.
                  */}
                  <div className="mt-2 flex items-center justify-between gap-2">
                    {/*
                      Two free-standing buttons, not a pill.

                      The pill was the same shell as `SegmentedControl` — one
                      track with things inside it — and inside a track a hover can
                      only ever be a step off the TRACK. That is why this control's
                      hover measured 1.00:1 in light mode: `--app-state-hover` on a
                      `--app-state-hover` parent, the same value, so pressing gave
                      no feedback at all.

                      `onDecrement`/`onIncrement` still go through `updateQty`
                      rather than the new exact setter, because stepping below one
                      REMOVES the line — a rule that belongs to the cart. Only the
                      typed path needs the absolute setter.

                      No `max` is passed. The stock ceiling belongs to `setQty`,
                      which reads the CATALOGUE rather than this line's snapshot,
                      and a stale ceiling on the input would only contradict it.
                    */}
                    <Stepper
                      aria-label={item.name}
                      value={item.qty}
                      min={1}
                      onDecrement={() => onUpdateQty(idx, -1)}
                      onIncrement={() => onUpdateQty(idx, 1)}
                      onSetValue={(qty) => onSetQty(idx, qty)}
                    />
                    {posMode === 'custom' && item.buy12Get1Enabled !== false && buy12Get1FreeQuantity(item.qty, buyXGetOneThreshold) > 0 && (
                      <span className="shrink-0 text-xs text-ink-green-7" aria-label={`${buy12Get1FreeQuantity(item.qty, buyXGetOneThreshold)} free`}>+{buy12Get1FreeQuantity(item.qty, buyXGetOneThreshold)} free</span>
                    )}
                    {/*
                      No leading glyph: the label IS the state, so an Edit /
                      CheckCircle2 pair would only restate it — R20 dropped that
                      everywhere else for the same reason.
                    */}
                    {posMode === 'custom' && (
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => onOpenDesignSelector(idx)}
                        className="min-w-0 flex-1 px-2 text-sm"
                        title={item.designId ? (designNameFor(item, designs) ?? 'Design attached') : `Select a design for ${item.name}`}
                      >
                        <span className="truncate">{designNameFor(item, designs) ?? 'Select design'}</span>
                      </Button>
                    )}
                    <span aria-label={`Line total for ${item.name}`} className="shrink-0 tabular-nums text-sm font-medium text-ink-gray-8">
                      {currencySymbol}{cartLineTotal(item, buyXGetOneThreshold).toFixed(2)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="shrink-0 space-y-3 border-t p-4">
        <div className="space-y-1.5">
          {/*
            The money breakdown, folded by default.

            The panel's scarcest resource is the height the ITEMS get, and this
            footer was spending 231px of a 606px panel — 38% of it — on lines most
            sales never touch. The Total stays out here, always: it is the one
            figure the cashier reads, and the reason the block is pinned at all.

            The toggle is always rendered — including while money is on the
            sale. It used to be dropped whenever a discount or printing charge
            was live, on the grounds that the money must not be hidden behind
            a fold; that was overruled (2026-10-18) because it took away the
            one control that decides what the cashier sees, at the exact
            moment a discount made the panel busiest. The same money is now
            guaranteed by the breakdown unfolding ITSELF when it first appears
            (`moneyWasLive` above) — a default, not a cage.
          */}
          <Button
            type="button"
            variant="secondary"
            fullWidth
            onClick={() => setIsBreakdownOpen((open) => !open)}
            aria-expanded={isBreakdownOpen}
          >
            {isBreakdownOpen ? 'Hide details' : 'Details'}
          </Button>
          {isBreakdownOpen && (
            <div id="pos-breakdown" className="space-y-1.5">
              <div className="flex justify-between text-sm tabular-nums text-ink-gray-6"><span className="font-regular">Subtotal</span><span className="text-ink-gray-8">{currencySymbol}{subtotal.toFixed(2)}</span></div>
              <label className="flex items-center gap-2 text-sm text-ink-gray-7">
                <input type="checkbox" aria-label="Apply cart quantity discount" checked={quantityDiscountEnabled} onChange={(event) => onQuantityDiscountEnabledChange(event.target.checked)} />
                Apply cart quantity discount
              </label>
              {totals.cartDiscount > 0 && <div className="flex justify-between text-sm tabular-nums text-ink-gray-6"><span className="font-regular">Cart quantity discount</span><span className="text-ink-gray-8">−{currencySymbol}{totals.cartDiscount.toFixed(2)}</span></div>}
              {totals.discount > 0 && (
                <div className="flex justify-between text-sm tabular-nums text-ink-gray-6">
                  <span className="font-regular">Discount</span>
                  <span className="text-ink-gray-8">{currencySymbol}{totals.discount.toFixed(2)}</span>
                </div>
              )}
              {appliedDiscount > 0 && <div className="flex justify-between text-sm tabular-nums text-ink-gray-6"><span className="font-regular">After discount</span><span className="text-ink-gray-8">{currencySymbol}{totals.afterDiscount.toFixed(2)}</span></div>}
              {/*
                The printing charge — what the apparel printing service costs on
                this job, added on top of the items and taxed with them.

                Read-only here, like Line discounts above it: since the charge
                became a per-line figure it is typed on each line in Item
                Details, and listing the sum is what stops this footer from
                looking like a second place to set it. A custom job carries no
                charge until a line has one, so the row is dropped entirely at
                zero rather than printing a figure the cashier did not type.
              */}
              {totals.printingCost > 0 && (
                <div className="flex justify-between text-sm tabular-nums text-ink-gray-6">
                  <span className="font-regular">Printing cost</span>
                  <span className="text-ink-gray-8">+{currencySymbol}{totals.printingCost.toFixed(2)}</span>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm tabular-nums text-ink-gray-6">
                <span className="shrink-0 font-regular">VAT rate (%)</span>
                <NumberField
                  aria-label="VAT rate"
                  min={0}
                  className="w-28"
                  inputClassName="pr-2 text-right tabular-nums text-sm"
                  value={String(vatRatePercent)}
                  onChange={(raw) => { const v = parseFloat(raw); onVatRatePercentChange(Number.isFinite(v) ? Math.max(0, v) : 0); }}
                  arrowSide="left"
                />
              </div>
              <div className="flex justify-between text-sm tabular-nums text-ink-gray-6"><span className="font-regular">VAT ({totals.vatRatePercent}%)</span><span className="text-ink-gray-8">{currencySymbol}{tax.toFixed(2)}</span></div>
            </div>
          )}
          {/*
            R25, applied to the till: a figure is never coloured. This Total used
            to be `text-surface-gray-10` in custom mode, which made the amount the
            one accented thing on a screen whose accent is supposed to mean
            "press me". The label already says what kind of total it is.
          */}
          <div className="mt-2 flex justify-between border-t pt-3 text-xl font-medium text-ink-gray-8">
            <span>{posMode === 'retail' ? 'Total' : 'Order value'}</span>
            <span className="tabular-nums">{currencySymbol}{total.toFixed(2)}</span>
          </div>
        </div>

        {posMode === 'custom' && editingOrderId && <div className="text-center text-xs font-regular text-surface-gray-10 dark:text-app-accent-soft">Editing Order: {editingOrderId}</div>}
        <div className="space-y-2">
          {/*
            Reworking an order adds a row above the usual pair, because leaving
            an edit and emptying the basket are different decisions: Reset
            clears the cart and stays in the edit, Cancel abandons the edit and
            returns to the order's own page — the screen the edit started from.
            Cancel therefore gets its own control rather than displacing Reset.

            It sits on its own row rather than as a third column: "Update Order"
            already fills its column, and three buttons across the two-column
            row would overflow the panel on a narrow screen.
          */}
          {editingOrderId && (
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" variant="secondary" onClick={onCancelEdit}>Cancel</Button>
              <Button type="button" variant="secondary" onClick={onReset}>Reset</Button>
            </div>
          )}
          {/*
            The primary takes the full width while editing — it is alone on its
            row, and it is the one action that commits the change.
          */}
          <div className={editingOrderId ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-2 gap-2'}>
            {!editingOrderId && <Button type="button" variant="secondary" onClick={onReset}>Reset</Button>}
            {/*
              No left icon: the label alone (Quick Pay / Update Order / Create
              Order) names the action, and the button is the one dark fill on the
              screen, so a glyph in front of it would compete with the label for the
              same eye.
            */}
            <Button
              type="button"
              variant="primary"
              title="Open checkout (Ctrl+Enter or Command+Enter)"
              aria-keyshortcuts="Control+Enter Meta+Enter"
              onClick={onCheckout}
              /*
                Two preconditions for a custom order, and they are the same two
                the nudge below names: who it is for, and when it is promised.
                Retail has neither — a walk-in sale is anonymous and instant.
              */
              disabled={cart.length === 0 || cart.some((item) => item.customerSupplied && (!item.printType || (item.printingCost ?? 0) <= 0)) || (posMode === 'custom' && (!customerName || !dueDate))}
            >
              {posMode === 'retail' ? 'Quick Pay' : editingOrderId ? 'Update Order' : 'Create Order'}
            </Button>
          </div>
        </div>
        {/*
          Muted ink, no icon — the line is a precondition nudge, not a failure.
          The button below is already disabled while this is showing, so the
          words alone tell the cashier what to do. Per the R19–R22 rule, hue is
          reserved for status that no other cue carries.

          ONE line, naming the first thing still missing, rather than a list: the
          button unlocks the moment the last one is filled, so the sentence should
          read as the next step, not as a checklist. A customer comes first
          because it is the order's header — the date is meaningless until the
          shop knows who is waiting for it.
        */}
        {posMode === 'custom' && cart.length > 0 && (!customerName || !dueDate) && (
          <div className="text-center text-xs font-regular text-ink-gray-6">
            {!customerName ? 'Add a customer to continue' : 'Add a due date to continue'}
          </div>
        )}
        {posMode === 'custom' && cart.some((item) => item.customerSupplied && (!item.printType || (item.printingCost ?? 0) <= 0)) && <div className="text-center text-xs text-ink-gray-6">Add printing details to each customer-supplied garment</div>}
      </div>

      {/*
        Rendered from here, but not INSIDE the panel: `Modal` portals to
        `document.body`, so the card's `overflow-hidden` cannot clip it and it
        costs the panel's flex column nothing. It is kept here rather than lifted
        into `POSPage` because this panel already receives every value and setter
        the dialog needs — hoisting it would mean re-declaring nine props on the
        page to pass straight back down.
      */}
      <POSOrderDetailsModal
        isOpen={isOrderDetailsOpen}
        posMode={posMode}
        customers={customers}
        customersLoading={customersLoading}
        customersError={customersError}
        onRefreshCustomers={onRefreshCustomers}
        customerId={customerId}
        customerName={customerName}
        customerPhone={customerPhone}
        customerEmail={customerEmail}
        allowDuplicateCustomer={allowDuplicateCustomer}
        onAllowDuplicateCustomerChange={onAllowDuplicateCustomerChange}
        orderNotes={orderNotes}
        dueDate={dueDate}
        onCustomerChange={(id, name, phone, email) => { onCustomerIdChange(id); onCustomerNameChange(name); onCustomerPhoneChange(phone); onCustomerEmailChange(email); onAllowDuplicateCustomerChange(false); }}
        onCustomerPhoneChange={onCustomerPhoneChange}
        onCustomerEmailChange={onCustomerEmailChange}
        onOrderNotesChange={onOrderNotesChange}
        onDueDateChange={onDueDateChange}
        onClose={() => setIsOrderDetailsOpen(false)}
      />

      {/*
        The open line's details, in the same dialog pattern as the job details
        above. `detailItem` is read defensively — a line removed from under an
        open dialog makes it undefined, and the dialog closes itself rather than
        showing a detail about nothing.
      */}
      <POSItemDetailsModal
        isOpen={detailItem !== undefined}
        item={detailItem}
        index={selectedLine ?? 0}
        designs={designs}
        posMode={posMode}
        currencySymbol={currencySymbol}
        onUpdateQty={onUpdateQty}
        onSetQty={onSetQty}
        onSetLinePrice={onSetLinePrice}
        onSetBuy12Get1Enabled={onSetBuy12Get1Enabled}
        onSetLinePrintingCost={onSetLinePrintingCost}
        onSetPrintType={onSetPrintType}
        onOpenDesignSelector={onOpenDesignSelector}
        onRemove={(idx) => { onRemoveFromCart(idx); setSelectedLine(null); }}
        onClose={() => setSelectedLine(null)}
      />
      <Modal isOpen={isCustomerApparelOpen} onClose={() => setCustomerApparelOpen(false)} title="Customer-supplied apparel" footer={<><Button variant="secondary" onClick={() => setCustomerApparelOpen(false)}>Cancel</Button><Button variant="primary" disabled={!customerApparelName.trim()} onClick={() => { onAddCustomerSuppliedApparel(customerApparelName); setCustomerApparelName(''); setCustomerApparelOpen(false); }}>Add apparel</Button></>}>
        <label className="block space-y-1 text-sm"><span>Garment name</span><Input autoFocus value={customerApparelName} onChange={(event) => setCustomerApparelName(event.target.value)} placeholder="e.g. Customer's cotton shirt, blue" /></label>
        <p className="mt-3 text-sm text-ink-gray-6">The customer provides the garment. Set quantity and printing details after adding it.</p>
      </Modal>
    </SurfaceCard>
  );
}
