import { useState } from 'react';
import { Minus, Plus, Trash2 } from '../../../../shared/components/ui/icons';
import type { Design } from '../../../designs/types';
import type { CartItem } from '../../types';
import type { CartTotals } from '../../hooks/useCartTotals';
import { Button, SurfaceCard, Input } from '../../../../shared/components/ui';
import { EmptyState } from '../../../../shared/components/feedback/EmptyState';
import { CustomerSelector } from '../../../customers/components/CustomerSelector';
import { POSItemDetails } from './POSItemDetails';
import type { Customer } from '../../../customers/types';

interface POSCartProps {
  cart: CartItem[];
  designs: Design[];
  posMode: 'retail' | 'custom';
  editingOrderId: string | null;
  customers: Customer[];
  customerId: string | null;
  customerName: string;
  orderNotes: string;
  /**
   * The job's promised date, `YYYY-MM-DD`, or `''` for "none set".
   *
   * Only rendered in Custom mode: a counter sale is paid for and done, so it has
   * no date to be promised by.
   */
  dueDate: string;
  cartDiscount: number;
  vatRatePercent: number;
  totals: CartTotals;
  currencySymbol: string;
  onCustomerNameChange: (value: string) => void;
  onCustomerIdChange: (id: string | null) => void;
  onOrderNotesChange: (value: string) => void;
  onDueDateChange: (value: string) => void;
  onCartDiscountChange: (value: number) => void;
  onVatRatePercentChange: (value: number) => void;
  onUpdateQty: (index: number, delta: number) => void;
  onSetLinePrice: (index: number, price: number) => void;
  onSetLineDiscount: (index: number, amount: number) => void;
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

export function POSCart({
  cart,
  designs,
  posMode,
  editingOrderId,
  customers,
  customerId,
  customerName,
  orderNotes,
  dueDate,
  cartDiscount,
  vatRatePercent,
  totals,
  currencySymbol,
  onCustomerNameChange,
  onCustomerIdChange,
  onOrderNotesChange,
  onDueDateChange,
  onCartDiscountChange,
  onVatRatePercentChange,
  onUpdateQty,
  onSetLinePrice,
  onSetLineDiscount,
  onRemoveFromCart,
  onOpenDesignSelector,
  onReset,
  onCheckout,
  onCancelEdit,
}: POSCartProps) {
  const { subtotal, discount: appliedDiscount, tax, total } = totals;
  /** Whether the discount field is open. Local, because it is a property of this
   *  panel's layout, not of the sale. */
  const [isEditingDiscount, setIsEditingDiscount] = useState(false);
  /**
   * Which line is open in Item Details, if any.
   *
   * Owned here rather than by the page: it is a property of this panel's layout,
   * not of the sale. `cart[selectedLine]` is read defensively below, so a line
   * removed from under the view falls back to the list instead of rendering an
   * empty detail — the index is only ever a pointer into `cart`, and the cart
   * can change while the detail is open (the design modal, a background refresh
   * of the catalogue).
   */
  const [selectedLine, setSelectedLine] = useState<number | null>(null);
  const detailItem = selectedLine !== null ? cart[selectedLine] : undefined;

  /**
   * Whether the job's header — customer, production notes, due date — is
   * unfolded.
   *
   * ⚠ It deliberately does NOT follow "a customer is set". `CustomerSelector` is
   * a typeahead that reports EVERY keystroke (`handleInputChange` calls
   * `onChange(null, value)` as you type), so a rule of "a name exists → fold"
   * would fold the block the instant the cashier typed the first letter — the
   * one moment they are using it. The fold is driven by focus leaving the block
   * instead, which is the honest signal for "finished with it".
   */
  const [isHeaderOpen, setIsHeaderOpen] = useState(true);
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
  const hasDiscount = cartDiscount > 0 || totals.lineDiscounts > 0;
  /*
   * The folded row is only ever shown when there is a name to put in it. After a
   * sale clears the customer, `isHeaderOpen` may still be false — without this
   * the block would collapse to an empty line instead of handing the fields back.
   */
  const showHeaderFields = isHeaderOpen || !hasCustomer;
  /*
   * A live discount forces the breakdown open, and the toggle is not rendered
   * while it does. Money that is currently being taken off a sale must never be
   * something the cashier has to go looking for.
   */
  const showBreakdown = isBreakdownOpen || hasDiscount;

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
        The header names the panel and counts its lines, and that is all it does.
        "Checkout panel" restated the obvious — this is the column the checkout
        swaps into, and the heading already says which mode it is — so the line
        went, and the wrapper that existed only to stack it went with it.

        `px-4 pt-4` rather than `p-4`: the rule below is drawn by the inner div's
        own `pb-3`, so an outer bottom padding stacked 16px of dead space on top
        of the customer block's own 16px and pushed "Customer" half a line away
        from the heading it belongs under.

        No `label-caps`: the app's one uppercase treatment is reserved for group
        headers, and a panel title reads as a title — sentence case, `text-sm`,
        the same treatment `CardTitle` gives every other card heading. The count
        is a figure, so it is muted ink like every other figure, not a tinted pill.
      */}
      <div className="relative shrink-0 px-4 pt-4">
        <div className="relative flex items-center justify-between gap-3 border-b pb-3">
          <h2 className="text-sm font-semibold text-app-ink dark:text-zinc-100">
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
          <span className="text-2xs font-regular tabular-nums text-app-text-muted dark:text-zinc-400">{cart.length} item(s)</span>
        </div>
      </div>

      {/*
        The customer is the sale's header, not one of its lines — so it is its
        own box above the list and never scrolls. It used to sit inside the
        scrolling area, which meant the name of the person you are building the
        job for scrolled away with the items. ERPNext puts the customer in its
        own card at the top of the right column for the same reason: it is who
        the sale is FOR, and everything below it is what they are buying.

        The tint went with the move. The block used to be a rounded, filled
        panel floating inside the cart; a rule under it separates just as
        clearly, and a tint inside an already-bounded panel is a frame worn for
        the sake of wearing one (R19–R21).
      */}
      {/*
        The customer is the sale's header, not one of its lines — so it is its
        own box above the list and never scrolls. ERPNext puts it in its own card
        at the top of the right column for the same reason: it is who the sale is
        FOR, and everything below it is what they are buying.

        Shown in BOTH modes now. A retail sale can name a customer; it simply
        does not have to. The difference between the two modes is that a custom
        order *requires* a name and a counter sale does not — which is enforced
        at the button below, not by hiding the field.
      */}
      {/*
        `px-4 pb-4`, not `p-4`: the 16px top padding was the last of the dead
        space above the "Customer" label. The rule over the heading already
        separates the two blocks, so the customer block needs no padding of its
        own above its first line — removing it drops the gap heading→"Customer"
        by another 16px (74 → 38 → ~22 measured).
      */}
      <div
        className="shrink-0 space-y-3 border-b border-[var(--app-border-hairline)] px-4 pb-4"
        /*
         * Focus leaving this block is what folds it — see `isHeaderOpen` above for
         * why the customer's own value cannot be the trigger. `relatedTarget`
         * inside the block means the move was between these three fields
         * (customer → notes → due date) and must fold nothing; anything else, or
         * nothing at all, means the cashier has gone back to the items, which is
         * exactly when the height should be handed to the list.
         */
        onFocus={() => setIsHeaderOpen(true)}
        onBlur={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
          if (hasCustomer) setIsHeaderOpen(false);
        }}
      >
        {showHeaderFields ? (
          <>
        <label className="block space-y-1.5">
          <span className="text-3xs font-regular text-app-accent dark:text-app-accent-soft">
            Customer{posMode === 'retail' && <span className="font-medium text-app-text-muted dark:text-zinc-400"> · optional</span>}
          </span>
          <CustomerSelector
            customers={customers}
            customerId={customerId}
            customerName={customerName}
            onChange={(id, name) => { onCustomerIdChange(id); onCustomerNameChange(name); }}
          />
        </label>
        {posMode === 'custom' && (
          <label className="block space-y-1.5">
            <span className="text-3xs font-regular text-app-accent dark:text-app-accent-soft">Production Notes</span>
            <Input className="text-xs" value={orderNotes} onChange={(e) => onOrderNotesChange(e.target.value)} aria-label="Production notes" />
          </label>
        )}
        {/*
          The promised date — the last field of the job's header, and the one the
          till was missing entirely. Before this, every custom order a user made
          was written with no due date at all, so the Orders table's Due Date
          column read `—` for all live work and the overdue warning could only
          ever fire on seeded rows.

          It belongs here rather than in the checkout panel because it describes
          the JOB, not the payment: the checkout panel is the payment container,
          and a scheduling field dropped into it would read as one more money
          figure in the totals column.

          A native date input on purpose — it is the platform's own calendar, it
          yields `YYYY-MM-DD` directly (exactly what the column and the API's
          schema want), and it gives keyboard entry for free. Empty means "no
          date promised", which is a legitimate state, not an error.
        */}
        {posMode === 'custom' && (
          <label className="block space-y-1.5">
            <span className="text-3xs font-regular text-app-accent dark:text-app-accent-soft">Due Date</span>
            <Input
              type="date"
              className="text-xs"
              value={dueDate}
              onChange={(e) => onDueDateChange(e.target.value)}
              aria-label="Due date"
            />
          </label>
        )}
          </>
        ) : (
          /*
           * The folded header: one line that still answers the two questions the
           * cashier asks of it — who is this for, and when is it promised — and
           * opens again on a click. Measured, it costs ~31px where the three
           * fields cost 197px, and every one of those 166px goes to the item list,
           * which is the whole reason the panel was cramped.
           *
           * "No due date" is stated rather than left blank on purpose: a missing
           * promise date is the exact defect this change exists to fix, so its
           * absence is worth saying out loud instead of hiding behind a click.
           */
          <button
            type="button"
            onClick={() => setIsHeaderOpen(true)}
            className="flex w-full cursor-pointer items-center gap-3 text-left"
            aria-label="Edit sale details"
          >
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-app-ink dark:text-zinc-100">
              {customerName}
            </span>
            {posMode === 'custom' && (
              <span className="shrink-0 text-2xs font-regular tabular-nums text-app-text-muted dark:text-zinc-400">
                {dueDate ? `Due ${dueDate}` : 'No due date'}
              </span>
            )}
            <span className="shrink-0 text-2xs font-regular text-app-accent dark:text-app-accent-soft">Edit</span>
          </button>
        )}
      </div>

      <div className="scrollbar-thin max-h-[60vh] space-y-2.5 overflow-y-auto px-4 pb-4 xl:max-h-none xl:min-h-0 xl:flex-1">
        {/*
          One occupant at a time inside a fixed span — the list and Item Details
          swap, they never stack. That is the mechanism ERPNext uses for its
          right column, and it is why the panel's geometry does not move when
          the cashier opens a line.
        */}
        {detailItem ? (
          <POSItemDetails
            item={detailItem}
            index={selectedLine as number}
            designs={designs}
            posMode={posMode}
            currencySymbol={currencySymbol}
            onUpdateQty={onUpdateQty}
            onSetLinePrice={onSetLinePrice}
            onSetLineDiscount={onSetLineDiscount}
            onRemove={(idx) => { onRemoveFromCart(idx); setSelectedLine(null); }}
            onOpenDesignSelector={onOpenDesignSelector}
            onBack={() => setSelectedLine(null)}
          />
        ) : cart.length === 0 ? (
          /*
           * One sentence, no glyph. The old pair of lines told the cashier what
           * to do and what the two modes are; the toolbar above already carries
           * Retail / Custom, and the totals below already read zero. A picture
           * of an empty tray said nothing the sentence does not.
           */
          <EmptyState title="No items in cart." icon={null} className="py-10" />
        ) : (
          cart.map((item, idx) => (
            <div key={`${item.id}-${idx}`} className="rounded-[var(--radius-card)] border p-2.5">
              <div className="flex gap-3">
                <div className="h-11 w-11 flex-shrink-0 overflow-hidden rounded-[0.75rem] bg-[var(--app-surface)] dark:bg-[var(--app-tint-gray)]">
                  {item.designId ? (
                    <img src={designs.find(d => d.id === item.designId)?.imageUrl} alt="Selected design" className="h-full w-full object-cover" />
                  ) : item.imageUrl ? (
                    <img src={item.imageUrl} alt={item.name} className="h-full w-full object-cover" />
                  ) : null}
                </div>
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
                      className="min-w-0 cursor-pointer truncate text-left text-2xs font-regular leading-tight text-app-ink hover:underline hover:decoration-dotted hover:underline-offset-2 dark:text-zinc-100"
                    >
                      {item.name}
                    </button>
                    <button type="button" onClick={() => onRemoveFromCart(idx)} className="cursor-pointer text-app-text-muted hover:text-app-danger dark:text-zinc-500 dark:hover:text-red-300" aria-label={`Remove ${item.name}`}>
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="mt-2 flex items-end justify-between">
                    <div className="flex overflow-hidden rounded-full bg-[var(--app-state-hover)] dark:bg-[var(--app-tint-neutral)]">
                      <button type="button" onClick={() => onUpdateQty(idx, -1)} className="cursor-pointer p-1.5 hover:bg-[var(--app-state-hover)]" aria-label={`Decrease ${item.name}`}><Minus className="h-2.5 w-2.5" aria-hidden="true" /></button>
                      <span className="w-7 select-none py-1.5 text-center tabular-nums text-2xs">{item.qty}</span>
                      <button type="button" onClick={() => onUpdateQty(idx, 1)} className="cursor-pointer p-1.5 hover:bg-[var(--app-state-hover)]" aria-label={`Increase ${item.name}`}><Plus className="h-2.5 w-2.5" aria-hidden="true" /></button>
                    </div>
                    <span className="tabular-nums text-2xs font-medium text-app-ink dark:text-zinc-100">
                      {currencySymbol}{(item.price * item.qty - Math.min(item.lineDiscount ?? 0, item.price * item.qty)).toFixed(2)}
                    </span>
                  </div>
                </div>
              </div>
              {posMode === 'custom' && (
                <div className="mt-2 flex gap-2 border-t pt-2">
                  {/*
                    This button's fill used to BE the status readout — dark once a
                    design was attached, grey before that. That is the inversion
                    the whole round is about: a button's fill says "press me",
                    not "this line is done", and spending the darkest value on a
                    per-row state left nothing for the one real action below.

                    The state is still legible without it, and in words rather
                    than in colour: the label swaps Select/Change Design, the
                    glyph swaps Edit/CheckCircle2, and the chip beside it names
                    the design that is set. No cue was dropped, only recoloured.
                  */}
                  {/*
                    No leading glyph: the label swaps Select/Change Design, so the
                    state is in the words. The Edit/CheckCircle2 pair used to
                    restate that — R20 dropped it everywhere else for the same
                    reason, and the row already names the design that is set
                    beside the button.
                  */}
                  <Button type="button" variant="secondary" fullWidth onClick={() => onOpenDesignSelector(idx)}>
                    {item.designId ? 'Change Design' : 'Select Design'}
                  </Button>
                  {item.designId && <div className="max-w-[100px] truncate rounded-full bg-[var(--app-state-hover)] px-2 py-2 text-3xs dark:bg-[var(--app-tint-neutral)]">{designs.find(d => d.id === item.designId)?.name}</div>}
                </div>
              )}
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

            While a discount is live the toggle is not rendered and the breakdown
            is forced open — money coming off a sale must never be something the
            cashier has to go looking for.
          */}
          {!hasDiscount && (
            <button
              type="button"
              onClick={() => setIsBreakdownOpen((open) => !open)}
              className="cursor-pointer text-2xs font-regular text-app-text-muted hover:text-app-ink dark:text-zinc-400 dark:hover:text-zinc-100"
            >
              {isBreakdownOpen ? 'Hide details' : 'Details'}
            </button>
          )}
          {showBreakdown && (
            <>
              <div className="flex justify-between text-2xs tabular-nums text-app-text-muted dark:text-zinc-500"><span className="font-regular">Subtotal</span><span className="text-app-ink dark:text-zinc-300">{currencySymbol}{subtotal.toFixed(2)}</span></div>
              {/*
                Shown only when there is one, and read-only: a line discount is set
                on its own line in Item Details. Listing the sum here is what stops
                the footer's "Discount" field from reading as the whole story — the
                grand discount is this figure PLUS whatever is typed below, which is
                also what the sale RPC is sent and checks.
              */}
              {totals.lineDiscounts > 0 && (
                <div className="flex justify-between text-2xs tabular-nums text-app-text-muted dark:text-zinc-500">
                  <span className="font-regular">Line discounts</span>
                  <span className="text-app-ink dark:text-zinc-300">{currencySymbol}{totals.lineDiscounts.toFixed(2)}</span>
                </div>
              )}
              {/*
                ERPNext's `add-discount-wrapper`: the discount is a dashed button
                until someone asks for one. Most sales have no discount, so a
                permanently visible numeric field spends footer height — the height
                the pinned totals need — on a control that is usually zero.

                Once a discount exists the field stays open, so the number you typed
                remains visible and editable; setting it back to 0 collapses it to
                the button again.
              */}
              {isEditingDiscount || cartDiscount > 0 ? (
                <div className="flex items-center justify-between gap-2 text-2xs tabular-nums text-app-text-muted dark:text-zinc-500">
                  <span className="shrink-0 font-regular">Discount ({currencySymbol})</span>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    autoFocus
                    className="w-24 max-w-[40%] px-2 text-right tabular-nums text-2xs"
                    value={cartDiscount}
                    onChange={(e) => { const v = parseFloat(e.target.value); onCartDiscountChange(Number.isFinite(v) ? Math.max(0, v) : 0); }}
                    onBlur={() => setIsEditingDiscount(false)}
                    aria-label="Cart discount"
                  />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsEditingDiscount(true)}
                  /*
                    A dashed full-width affordance, not a `Button`: ERPNext has no dashed button
                    at all (nothing in its espresso CSS uses `border-style: dashed`), so this is
                    PrintSync's own "add something here" shape. It is given the button height
                    explicitly — 29px — rather than being left to its border and padding, which
                    produced 31px and made it the one control in the app at a height nothing else
                    used. The label is regular weight for the same reason every other button is.
                  */
                  className="h-[29px] w-full rounded-[var(--radius-button)] border border-dashed border-[var(--app-border-control)] text-2xs font-regular text-app-text-muted hover:border-[var(--app-border-frame)] hover:text-app-ink dark:text-zinc-400 dark:hover:text-zinc-100"
                >
                  Add Discount
                </button>
              )}
              {appliedDiscount > 0 && <div className="flex justify-between text-2xs tabular-nums text-app-text-muted dark:text-zinc-500"><span className="font-regular">After discount</span><span className="text-app-ink dark:text-zinc-300">{currencySymbol}{totals.afterDiscount.toFixed(2)}</span></div>}
              <div className="flex items-center justify-between gap-2 text-2xs tabular-nums text-app-text-muted dark:text-zinc-500">
                <span className="shrink-0 font-regular">VAT rate (%)</span>
                <Input type="number" min={0} step="0.01" className="w-20 px-2 text-right tabular-nums text-2xs" value={vatRatePercent} onChange={(e) => { const v = parseFloat(e.target.value); onVatRatePercentChange(Number.isFinite(v) ? Math.max(0, v) : 0); }} aria-label="VAT rate" />
              </div>
              <div className="flex justify-between text-2xs tabular-nums text-app-text-muted dark:text-zinc-500"><span className="font-regular">VAT ({totals.vatRatePercent}%)</span><span className="text-app-ink dark:text-zinc-300">{currencySymbol}{tax.toFixed(2)}</span></div>
            </>
          )}
          {/*
            R25, applied to the till: a figure is never coloured. This Total used
            to be `text-app-accent` in custom mode, which made the amount the
            one accented thing on a screen whose accent is supposed to mean
            "press me". The label already says what kind of total it is.
          */}
          <div className="mt-2 flex justify-between border-t pt-3 text-xl font-medium text-app-ink dark:text-zinc-100">
            <span>{posMode === 'retail' ? 'Total' : 'Order value'}</span>
            <span className="tabular-nums">{currencySymbol}{total.toFixed(2)}</span>
          </div>
        </div>

        {posMode === 'custom' && editingOrderId && <div className="text-center text-3xs font-regular text-app-accent dark:text-app-accent-soft">Editing Order: {editingOrderId}</div>}
        <div className="space-y-2">
          {/*
            Reworking an order adds a row above the usual pair, because leaving
            an edit and emptying the basket are different decisions: Reset
            clears the cart and stays in the edit, Cancel abandons the edit and
            hands the order back to its own dialog. Cancel therefore gets its own
            control rather than displacing Reset.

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
            <Button type="button" variant="primary" onClick={onCheckout} disabled={cart.length === 0 || (posMode === 'custom' && !customerName)}>
              {posMode === 'retail' ? 'Quick Pay' : editingOrderId ? 'Update Order' : 'Create Order'}
            </Button>
          </div>
        </div>
        {/*
          Muted ink, no icon — the line is a precondition nudge, not a failure.
          The button below is already disabled while this is showing, so the
          words alone tell the cashier what to do. Per the R19–R22 rule, hue is
          reserved for status that no other cue carries.
        */}
        {posMode === 'custom' && !customerName && cart.length > 0 && (
          <div className="text-center text-3xs font-regular text-app-text-muted dark:text-zinc-400">Client Name Required</div>
        )}
      </div>
    </SurfaceCard>
  );
}
