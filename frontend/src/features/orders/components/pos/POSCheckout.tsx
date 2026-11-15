import { useState } from 'react';
import { CheckCircle2, ChevronLeft } from '../../../../shared/components/ui/icons';
import type { InsufficientStockDetails, Transaction } from '@printsync/shared-types';
import type { CartItem } from '../../types';
import type { CartTotals } from '../../hooks/useCartTotals';
import { Badge, Button, Label, NumberField, SegmentedControl, SurfaceCard } from '../../../../shared/components/ui';
import { InlineAlert, type InlineAlertTone } from '../../../../shared/components/feedback/InlineAlert';
import { cn } from '../../../../shared/lib/cn';
import { buy12Get1FreeQuantity, buy12Get1Gross } from '../../utils/quantityDiscount';
import { useBusinessBranding } from '../../../../app/providers/BusinessBrandingProvider';

/**
 * What the server said about a checkout whose fate was uncertain.
 *
 * A checkout can fail without the till learning whether the customer was
 * charged — the connection dropped, the request timed out, the API answered 5xx
 * after the sale had already committed. The idempotency key makes retrying safe,
 * but the cashier still should not have to guess, because the instinct on a
 * failed payment is to ring it up again.
 *
 * `unknown` is a real outcome and must be presented as one. Reporting "nothing
 * was written" when the till could not actually ask is the single most expensive
 * mistake this UI can make.
 */
export type ReconciliationOutcome =
  | { kind: 'committed'; reference: string; transaction: Transaction }
  | { kind: 'unknown' };

/**
 * The outcomes that can reach this component as a **failure**.
 *
 * `committed` is excluded at the type level rather than handled at runtime. A
 * committed attempt is a completed sale and the page presents it as one — with a
 * receipt — so it has no business travelling down the error path. Leaving it in
 * the union would let a future caller do exactly that, and the generic branch
 * below would then render "The transaction could not be completed." in red over a
 * sale the customer has already paid for. Making the state unrepresentable is
 * cheaper than remembering not to create it.
 */
export type CheckoutFailureOutcome = Exclude<ReconciliationOutcome, { kind: 'committed' }>;

/**
 * Why the last checkout attempt did not go through.
 *
 * `stock` is populated only for a short-stock rejection, which is the one
 * failure the cashier can act on without leaving the till — so the panel flags
 * the exact cart line instead of leaving them to guess which item is short.
 *
 * `reconciliation` is populated only when the failure carried no verdict and the
 * till then went and asked the server what actually happened.
 */
export interface CheckoutError {
  message: string;
  stock: InsufficientStockDetails | null;
  reconciliation?: CheckoutFailureOutcome | null;
}

/**
 * How to present a checkout whose commit status remains unknown.
 *
 * A null lookup is not proof that an in-flight request cannot still commit. The
 * till must preserve the original attempt and tell the cashier to retry that same
 * frozen payload, rather than asserting that nothing was charged.
 */
const RECONCILIATION_PANEL: Record<
  CheckoutFailureOutcome['kind'],
  { heading: string; tone: InlineAlertTone }
> = {
  unknown: {
    // A missing row at lookup time does not prove the original request will not
    // arrive later. Only retry the exact frozen attempt under its saved key.
    heading: 'Could not confirm — retry the same checkout only',
    tone: 'warning',
  },
};

interface POSCheckoutProps {
  checkoutSuccess: boolean;
  isSubmitting: boolean;
  checkoutError: CheckoutError | null;
  posMode: 'retail' | 'custom';
  /**
   * `true` when the till was opened to change an order that already exists
   * rather than to write a new one.
   *
   * The cart already says "Update Order" in this state, so the panel it hands
   * over to has to say the same thing: a confirm button reading "Create Order"
   * over an order that is being edited invites the cashier to expect a second
   * job in the pipeline, and a "Order Created" heading after the save says one
   * was made. Both labels are the same fact — this is an edit — so they are
   * driven by the one flag.
   */
  isEditing?: boolean;
  cart: CartItem[];
  totals: CartTotals;
  paymentMethod: 'Cash' | 'Card';
  currencySymbol: string;
  /**
   * `true` when the sale on screen was rescued by reconciliation — the cashier's
   * earlier attempt had committed even though the response never arrived — as
   * opposed to being created by the click that just happened. Worth saying out
   * loud, because the cashier believes the sale failed.
   */
  recovered?: boolean;
  onPaymentMethodChange: (method: 'Cash' | 'Card') => void;
  onConfirm: () => void;
  /** Leaves the checkout and gives the right column back to the cart. */
  onBack: () => void;
  onPrintReceipt: () => void;
  onNext?: () => void;
}

/**
 * Checkout, as the right column's occupant rather than a dialog over it.
 *
 * ERPNext's `.payment-container` is a mode of the same column the cart lives in,
 * not an overlay: the cashier looks at one panel and the panel changes what it
 * is for. That is why this is a `SurfaceCard` with the cart's own proportions
 * rather than a `Modal` — a dialog floating over a fixed-height shell is exactly
 * the state-dependent geometry the fixed shell exists to remove, and it also hid
 * the failure message behind its own scrim (the old modal had to say so in a
 * comment).
 */
export function POSCheckout({
  checkoutSuccess,
  isSubmitting,
  checkoutError,
  posMode,
  isEditing = false,
  cart,
  totals,
  paymentMethod,
  currencySymbol,
  recovered = false,
  onPaymentMethodChange,
  onConfirm,
  onBack,
  onPrintReceipt,
  onNext,
}: POSCheckoutProps) {
  const { buyXGetOneThreshold } = useBusinessBranding();
  const { subtotal, discount: appliedDiscount, tax, total } = totals;

  /**
   * Cash the customer put down. `null` means "exactly the total", which is the
   * overwhelmingly common case and needs no typing — so the field starts empty
   * and an empty field is not a shortfall.
   */
  const [cashReceived, setCashReceived] = useState<number | null>(null);
  const isCash = posMode === 'retail' && paymentMethod === 'Cash';
  const paid = isCash && cashReceived !== null ? cashReceived : total;
  const remaining = total - paid;

  /** The panel to show for an unconfirmed checkout, or `null` for an ordinary failure. */
  const reconciliation = checkoutError?.reconciliation ?? null;
  const panel = reconciliation ? RECONCILIATION_PANEL[reconciliation.kind] : null;

  /**
   * The shortfall that applies to one cart line, or `null`.
   *
   * Done per line rather than once up front so TypeScript can narrow `stock` to
   * non-null where it is rendered.
   */
  const shortfallFor = (itemId: string): InsufficientStockDetails | null =>
    checkoutError?.stock && checkoutError.stock.itemId === itemId ? checkoutError.stock : null;

  return (
    <SurfaceCard className="flex w-full min-w-0 shrink-0 flex-col overflow-hidden p-0 xl:h-full xl:shrink">
      <div className="shrink-0 border-b border-[var(--color-outline-gray-1)] p-4">
        <div className="flex items-center justify-between gap-3">
          <Button
            type="button"
            variant="secondary"
            onClick={checkoutSuccess ? onNext : onBack}
            disabled={isSubmitting || reconciliation?.kind === 'unknown'}
          >
            {(!checkoutSuccess || isEditing) && <ChevronLeft className="h-3 w-3" aria-hidden="true" />}
            {checkoutSuccess ? (isEditing ? 'Back to order' : 'Next sale') : 'Back to cart'}
          </Button>
          <Badge variant="accent">{cart.length} items</Badge>
        </div>
      </div>

      <div className="scrollbar-thin min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {checkoutSuccess ? (
          <div role="status" className="flex flex-col items-center justify-center space-y-4 py-10 text-center">
            {/* The tick is bare and carries no hue — the 64px ringed green tile
                around it drew a box around an icon, and the green only repeated
                what the check shape and the heading below it already say. It
                takes the same muted ink as the rest of the feedback family, so a
                success reads as a state the page is in rather than a status light. */}
            <span className="text-ink-gray-6">
              <CheckCircle2 className="h-10 w-10" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-lg font-semibold text-ink-gray-8">
                {posMode === 'retail'
                  ? 'Transaction Successful'
                  : isEditing
                    ? 'Order Updated'
                    : 'Order Created'}
              </h2>
              <p className="text-xs text-ink-gray-6">
                {posMode === 'retail'
                  ? 'Inventory updated and record saved.'
                  : isEditing
                    ? 'Changes saved to this order.'
                    : 'Custom job entered into production pipeline.'}
              </p>
              {recovered && (
                <p className="mt-3 rounded-[var(--radius-card)] border bg-[var(--color-surface-gray-3)] px-3 py-2 text-sm font-semibold leading-relaxed text-surface-gray-10 dark:text-app-accent-soft">
                  This sale had already been saved — the earlier attempt did go through. Do not ring it up again.
                </p>
              )}
            </div>
            <Button type="button" variant="secondary" onClick={onPrintReceipt}>
              {posMode === 'retail' ? 'Print Receipt' : 'Print Order Summary'}
            </Button>
            <Button type="button" variant="primary" onClick={onNext}>
              {isEditing ? 'Back to order' : 'Next sale'}
            </Button>
          </div>
        ) : (
          <>
            {/* The failure lives in this panel, which is now the column the
                cashier is looking at — there is no overlay to hide it behind. */}
            {checkoutError && (panel ? (
              <InlineAlert
                tone={panel.tone}
                title={panel.heading}
                message={checkoutError.message}
                className="text-sm"
              />
            ) : (
              <InlineAlert message={checkoutError.message} className="text-sm" />
            ))}

            <div className="space-y-1 border-b border-[var(--color-outline-gray-1)] pb-3 tabular-nums text-sm text-ink-gray-6">
              <div className="flex justify-between"><span>Subtotal</span><span>{currencySymbol}{subtotal.toFixed(2)}</span></div>
              {totals.lineDiscounts > 0 && (
                <div className="flex justify-between"><span>Line discounts</span><span>−{currencySymbol}{totals.lineDiscounts.toFixed(2)}</span></div>
              )}
              {appliedDiscount > 0 && <div className="flex justify-between"><span>Discount</span><span>−{currencySymbol}{appliedDiscount.toFixed(2)}</span></div>}
              {/*
                The printing charge, when the job carries one. Shown here as well
                as in the cart's breakdown because this is the panel the cashier
                confirms payment from: a figure that shaped the total must be
                visible on the screen the total is agreed on.
              */}
              {totals.printingCost > 0 && (
                <div className="flex justify-between"><span>Printing cost</span><span>+{currencySymbol}{totals.printingCost.toFixed(2)}</span></div>
              )}
              <div className="flex justify-between"><span>VAT ({totals.vatRatePercent}%)</span><span>{currencySymbol}{tax.toFixed(2)}</span></div>
            </div>

            {posMode === 'retail' && (
              <div className="space-y-2">
                <Label as="span">Payment Method</Label>
                {/*
                  Cash/Card was a Button pair with `variant` keyed off the
                  selection, so one of the two was always the darkest thing in the
                  panel — competing with "Confirm & Pay" directly beneath it for
                  the same attention. As a segmented control the choice reads as a
                  choice and the confirm button keeps the one dark slot.
                */}
                <SegmentedControl
                  aria-label="Payment method"
                  fill
                  disabled={isSubmitting || reconciliation?.kind === 'unknown'}
                  value={paymentMethod}
                  onChange={onPaymentMethodChange}
                  options={[
                    { value: 'Cash', label: 'Cash' },
                    { value: 'Card', label: 'Card' },
                  ]}
                />
              </div>
            )}

            {/*
              Cash received. Only for cash: a card is tendered for the exact
              amount by definition, so there is nothing for the cashier to type
              and nothing to give back.
            */}
            {isCash && (
              /*
                ⚠ A `<div>`, not a `<label>`: `NumberField` contains BUTTONS, and a
                label forwards a click anywhere inside it to its first one — so a
                label wrapper would make clicking the caption step the amount.
              */
              <div className="space-y-1.5">
                <Label as="span">Cash received ({currencySymbol})</Label>
                <NumberField
                  aria-label="Cash received"
                  min={0}
                  inputClassName="text-right tabular-nums text-sm"
                  value={cashReceived === null ? '' : String(cashReceived)}
                  placeholder={total.toFixed(2)}
                  onChange={(raw) => {
                    const v = parseFloat(raw);
                    setCashReceived(raw === '' ? null : Number.isFinite(v) ? Math.max(0, v) : null);
                  }}
                />
              </div>
            )}

            <div className="max-h-40 space-y-2 overflow-y-auto border-t border-[var(--color-outline-gray-1)] pt-4 pr-2">
              {cart.map((item, idx) => {
                const shortfall = shortfallFor(item.id);
                const lineGross = buy12Get1Gross(item.price, item.qty, item.buy12Get1Enabled ?? true, buyXGetOneThreshold);
                const lineNet = lineGross - Math.min(item.lineDiscount ?? 0, lineGross);
                return (
                  <div key={`${item.id}-${idx}`} className="space-y-0.5">
                    <div className="flex justify-between text-sm">
                      <span className={cn('font-medium', shortfall ? 'text-ink-red-8' : 'text-ink-gray-6')}>
                        {item.qty}{item.buy12Get1Enabled !== false && buy12Get1FreeQuantity(item.qty, buyXGetOneThreshold) > 0 ? ` + ${buy12Get1FreeQuantity(item.qty, buyXGetOneThreshold)} free` : 'x'} {item.name}
                      </span>
                      <span className={cn('tabular-nums', shortfall ? 'text-ink-red-8' : 'text-ink-gray-8')}>
                        {currencySymbol}{lineNet.toFixed(2)}
                      </span>
                    </div>
                    {shortfall && (
                      <InlineAlert
                        variant="inline"
                        className="text-sm"
                        message={`Only ${shortfall.available} left — ${shortfall.requested} requested`}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {!checkoutSuccess && (
        <div className="shrink-0 space-y-3 border-t border-[var(--color-outline-gray-1)] p-4">
          {/*
            ERPNext's three-cell totals strip. It only says anything because the
            cashier can enter what the customer handed over: with `Paid Amount`
            pinned to the total, `Remaining Amount` would be a hard-coded zero in
            a coloured box — ornament, which R19–R25 spent four rounds removing.
            The strip is what the tendered field is FOR.

            Only the Remaining VALUE carries a hue, and only when it means
            something: red while the customer is short (and the sale cannot be
            confirmed), green when change is due. That is the D5 carve-out, and
            it stays inside this strip — no other figure on the till is coloured.
          */}
          <div className="grid grid-cols-3 divide-x divide-[var(--color-outline-gray-1)] rounded-[var(--radius-card)] border border-[var(--color-outline-gray-1)]">
            <div className="px-3 py-2">
              <span className="block text-xs font-regular text-ink-gray-6">Grand Total</span>
              <span className="tabular-nums text-xs font-medium text-ink-gray-8">{currencySymbol}{total.toFixed(2)}</span>
            </div>
            <div className="px-3 py-2">
              <span className="block text-xs font-regular text-ink-gray-6">Paid Amount</span>
              <span className="tabular-nums text-xs font-medium text-ink-gray-8">{currencySymbol}{paid.toFixed(2)}</span>
            </div>
            <div className="px-3 py-2">
              <span className="block text-xs font-regular text-ink-gray-6">
                {remaining > 0 ? 'Remaining' : 'Change'}
              </span>
              <span
                className={cn(
                  'tabular-nums text-xs font-medium',
                  remaining > 0
                    ? 'text-ink-red-8'
                    : remaining < 0
                      ? 'text-ink-green-8'
                      : 'text-ink-gray-8',
                )}
              >
                {currencySymbol}{Math.abs(remaining).toFixed(2)}
              </span>
            </div>
          </div>

          <div className="flex gap-3">
            <Button type="button" variant="secondary" fullWidth disabled={isSubmitting || reconciliation?.kind === 'unknown'} onClick={onBack}>Cancel</Button>
            {/*
              Disabled while a sale is in flight. The idempotency key already
              makes a repeat harmless, but stopping the second request at the
              button is what keeps a double-click from looking like a hang.
              Also disabled while the customer is short: the sale RPC requires the
              received amount to equal the total, so confirming a short payment
              could only ever come back as a server error.
            */}
            <Button
              type="button"
              variant="primary"
              fullWidth
              isLoading={isSubmitting}
              disabled={remaining > 0}
              onClick={onConfirm}
            >
              {isSubmitting
                ? 'Processing…'
                : posMode === 'retail'
                  ? 'Confirm & Pay'
                  : isEditing
                    ? 'Update Order'
                    : 'Create Order'}
            </Button>
          </div>
        </div>
      )}
    </SurfaceCard>
  );
}
