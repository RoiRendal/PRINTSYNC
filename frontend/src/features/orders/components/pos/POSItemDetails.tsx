import { RotateCw } from '../../../../shared/components/ui/icons';
import type { Design } from '../../../designs/types';
import type { CartItem, PrintType } from '../../types';
import { Button, Label, NumberField, Select, Stepper } from '../../../../shared/components/ui';
import { PRINT_TYPE_OPTIONS } from '../../utils/printType';
import { DTF_BACK_SIZE_OPTIONS, DTF_FRONT_SIZE_OPTIONS, DTF_FRONT_RATES, DTF_BACK_RATES, SUBLIMATION_RATE_PER_PIECE } from '../../utils/printingPricing';
import { cartLineTotal as calculateCartLineTotal } from '../../utils/cartLineTotal';
import { buy12Get1FreeQuantity, buy12Get1Gross, currentDiscountPercent, quantityDiscountPercent } from '../../utils/quantityDiscount';
import { useBusinessBranding } from '../../../../app/providers/BusinessBrandingProvider';

export interface POSItemDetailsProps {
  /** The line being inspected. Owned by `POSCart`. */
  item: CartItem;
  /** Its position in the cart — every mutation is addressed by index. */
  index: number;
  designs: Design[];
  posMode: 'retail' | 'custom';
  currencySymbol: string;
  onUpdateQty: (index: number, delta: number) => void;
  /** Sets one line's quantity outright, for the typed path. */
  onSetQty: (index: number, qty: number) => void;
  onSetLinePrice: (index: number, price: number) => void;
  onSetLineDiscount: (index: number, amount: number) => void;
  onSetQuantityDiscountEnabled: (index: number, enabled: boolean) => void;
  onSetBuy12Get1Enabled: (index: number, enabled: boolean) => void;
  /** Sets this line's apparel printing charge, in currency. */
  onSetLinePrintingCost: (index: number, amount: number) => void;
  /** Sets this line's printing process, or clears it (`null` = no printing). */
  onSetPrintType: (index: number, printType: PrintType | null, specs?: Pick<CartItem, 'dtfFrontPrintSize' | 'dtfBackPrintSize' | 'printSides'>) => void;
  onRemove: (index: number) => void;
  onOpenDesignSelector: (index: number) => void;
}

/**
 * One cart line, on its own — reached through `POSItemDetailsModal`.
 *
 * ERPNext reaches this by tapping a row (`.item-details-container`), and the
 * point of the surface there is to give the row's less-frequent edits a place
 * with room: quantity, rate, discount, and — for an apparel job — the printing
 * process and its cost.
 *
 * The row itself keeps its inline −/+ stepper. That is the one edit a cashier
 * makes constantly, and this surface is one click further away on purpose — it
 * is for the edits you make deliberately, not the ones you make forty times an
 * hour.
 */
export function POSItemDetails({
  item,
  index,
  designs,
  posMode,
  currencySymbol,
  onUpdateQty,
  onSetQty,
  onSetLinePrice,
  onSetLineDiscount,
  onSetQuantityDiscountEnabled,
  onSetBuy12Get1Enabled,
  onSetLinePrintingCost,
  onSetPrintType,
  onRemove,
  onOpenDesignSelector,
}: POSItemDetailsProps) {
  const { quantityDiscountTiers, buyXGetOneThreshold } = useBusinessBranding();
  const design = item.designId ? designs.find((d) => d.id === item.designId) : undefined;
  const image = design?.imageUrl ?? item.imageUrl;
  const buy12Enabled = posMode === 'custom' && (item.buy12Get1Enabled ?? true);
  const freeQuantity = buy12Enabled ? buy12Get1FreeQuantity(item.qty, buyXGetOneThreshold) : 0;
  const lineGross = buy12Get1Gross(item.price, item.qty, buy12Enabled, buyXGetOneThreshold);
  const lineDiscount = Math.min(item.lineDiscount ?? 0, lineGross);
  const lineTotal = calculateCartLineTotal(item, buyXGetOneThreshold);
  const tierPercent = quantityDiscountPercent(item.qty, quantityDiscountTiers);
  const customPercent = currentDiscountPercent(item.price * item.qty, Math.max(0, lineDiscount - freeQuantity * item.price));
  const discountEnabled = item.quantityDiscountEnabled ?? true;
  const cataloguePrice = item.cataloguePrice ?? item.price;
  const isOverridden = cataloguePrice !== item.price;

  return (
    /*
     * `gap-3`, not `gap-4`, and a shorter image: this pane shares its height
     * with the cart footer, and at a 900px viewport the fields that matter —
     * rate and discount — were falling below the fold. The pane scrolls, so
     * nothing was unreachable, but a control you have to scroll to find on a
     * till is a control that gets missed.
     */
    <div className="flex flex-col gap-3">
      {/*
        Image and name share a row rather than stacking. Stacked, the picture
        alone took a third of the pane and pushed the rate and discount fields
        below the fold — the pane scrolls, so nothing was unreachable, but a
        control you have to scroll to find is one that gets missed. Side by side
        it still identifies the line at a glance.
      */}
      <div className={item.customerSupplied ? 'flex items-center' : 'flex items-center gap-3'}>
        {!item.customerSupplied && (
          <div className="h-16 w-16 shrink-0 overflow-hidden rounded-[var(--radius-card)] border bg-[var(--color-surface-gray-2)]">
            {image ? (
              <img src={image} alt={item.name} className="h-full w-full object-contain" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-xs text-ink-gray-6">None</div>
            )}
          </div>
        )}
        <div className="min-w-0">
          {!item.customerSupplied && (
            <h3 className="truncate text-sm font-semibold text-ink-gray-8">{item.name}</h3>
          )}
          {design && (
            <p className="mt-0.5 truncate text-sm text-ink-gray-6">Design · {design.name}</p>
          )}
        </div>
      </div>

      {!item.customerSupplied && posMode === 'custom' && (
        <div className="space-y-1.5 rounded-[var(--radius-card)] border p-3">
          <label className="flex items-start gap-2 text-xs text-ink-gray-7">
            <input
              type="checkbox"
              aria-label={`Apply Buy 12, Get 1 free to ${item.name}`}
              checked={buy12Enabled}
              onChange={(event) => onSetBuy12Get1Enabled(index, event.target.checked)}
            />
            <span>
              <span className="block font-medium">Buy 12, Get 1 free</span>
              <span className="block text-ink-gray-6">
                {freeQuantity > 0 ? `${freeQuantity} free · ${item.qty + freeQuantity} units supplied` : 'One free for every 12 ordered'}
              </span>
            </span>
          </label>
        </div>
      )}

      {/*
        A `<div>`, not a `<label>`.

        It was a `<label>`, and a label forwards a click anywhere inside it to
        its first labelable child — which here is a BUTTON. So clicking the word
        "Quantity" ran the minus button. The stepper's own controls are named by
        `aria-label`, so the wrapper was carrying no association worth keeping,
        and it could only misfire now that a text field lives inside it too.
      */}
      <div className="space-y-1.5">
        <span className="text-xs font-regular text-ink-gray-6">Quantity</span>
        <Stepper
          aria-label={item.name}
          value={item.qty}
          focusValueOnOpen
          min={1}
          fullWidth
          onDecrement={() => onUpdateQty(index, -1)}
          onIncrement={() => onUpdateQty(index, 1)}
          onSetValue={(qty) => onSetQty(index, qty)}
        />
      </div>

      {!item.customerSupplied && <div className="space-y-1.5">
        {/*
          The unit rides on the rate, which is where ERPNext prints it too
          (`250.00 / Nos`). It is a property of the item, so it is read-only
          here — the till overrides the price, never the unit of measure.
        */}
        <span className="block text-xs font-regular text-ink-gray-6">
          Rate ({currencySymbol} / {item.uom})
        </span>
        <NumberField
          aria-label={`Rate for ${item.name}`}
          min={0}
          className="w-32"
          inputClassName="text-right tabular-nums text-xs"
          value={String(item.price)}
          onChange={(raw) => {
            const v = parseFloat(raw);
            onSetLinePrice(index, Number.isFinite(v) ? v : 0);
          }}
        />
        {/*
          An override has to be visible, or a mistyped rate is unfindable and
          unfixable. The line says what the catalogue wanted and offers the way
          back; nothing is shown at all while the two agree.
        */}
        {isOverridden && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-ink-gray-6">
              Catalogue {currencySymbol}{cataloguePrice.toFixed(2)}
            </span>
            <button
              type="button"
              onClick={() => onSetLinePrice(index, cataloguePrice)}
              aria-label="Reset rate to catalogue"
              className="flex cursor-pointer items-center gap-1 text-xs font-regular text-ink-gray-6 underline decoration-dotted underline-offset-2 hover:text-ink-gray-8"
            >
              <RotateCw className="h-2.5 w-2.5" aria-hidden="true" />
              Reset
            </button>
          </div>
        )}
      </div>}

      {/*
        The per-line discount. It could not exist before the column did — a
        discount held only in the browser would print on the receipt and vanish
        from the record the moment the order was reopened. The server now stores
        it, so the field is honest.
      */}
      {!item.customerSupplied && (
        <div className="space-y-1.5">
          <span className="block text-xs font-regular text-ink-gray-6">
            {tierPercent === null ? 'Custom discount (%)' : tierPercent === 0 ? 'Regular price' : `Discount (${tierPercent}%)`}
          </span>
          {tierPercent !== 0 && (
            <label className="flex items-center gap-2 text-xs text-ink-gray-7">
              <input
                type="checkbox"
                aria-label={`Apply quantity discount to ${item.name}`}
                checked={discountEnabled}
                onChange={(event) => onSetQuantityDiscountEnabled(index, event.target.checked)}
              />
              Apply quantity discount
            </label>
          )}
          {tierPercent === null && discountEnabled && <NumberField
            aria-label={`Discount for ${item.name}`}
            min={0}
            max={100}
            className="w-32"
            inputClassName="text-right tabular-nums text-xs"
            value={String(tierPercent === null ? customPercent : tierPercent)}
            onChange={(raw) => {
              const v = parseFloat(raw);
              onSetLineDiscount(index, Number.isFinite(v) ? v : 0);
            }}
          />}
          {tierPercent === null && <span className="block text-xs text-ink-gray-6">{currencySymbol}{lineDiscount.toFixed(2)} off</span>}
        </div>
      )}

      {/*
        The printing process and the printing charge, for THIS line.

        Both per line rather than per order because one job can carry a
        sublimated jersey and a DTF-printed shirt, and each is its own line with
        its own cost; both travel to the order RPC with the line item, so the job
        ticket and the shop floor read them off the same row they were rung up
        on. Custom mode only — a counter sale has no printing step, and offering
        the fields there would invite values the retail sale has nowhere to
        store.

        The picker is a dropdown, per the house rule for pickers. "No printing"
        is the first option and is a real answer, not a blank: a line that is
        not printed is stated rather than left looking unset. The charge has no
        upper clamp — it is money ADDED for a service, and the till does not
        presume to know the shop's price.
      */}
      {posMode === 'custom' && (
        <>
          <div className="space-y-1.5">
            <span className="block text-xs font-regular text-ink-gray-6">Print type</span>
            <Select
              aria-label={`Print type for ${item.name}`}
              className="text-xs"
              value={item.printType ?? ''}
              onChange={(event) => {
                const value = event.target.value;
                onSetPrintType(index, value === '' ? null : (value as PrintType));
              }}
            >
              {PRINT_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </Select>
          </div>

          {item.printType === 'dtf' && (
            <>
              <div className="space-y-1.5">
                <span className="block text-xs font-regular text-ink-gray-6">Front Print Size</span>
                <Select
                  aria-label={`Front print size for ${item.name}`}
                  value={item.dtfFrontPrintSize ?? ''}
                  onChange={(event) => onSetPrintType(index, 'dtf', { dtfFrontPrintSize: event.target.value ? event.target.value as NonNullable<CartItem['dtfFrontPrintSize']> : undefined })}
                >
                  {!item.dtfFrontPrintSize && <option value="">Select a size</option>}
                  {DTF_FRONT_SIZE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label} · {currencySymbol}{DTF_FRONT_RATES[option.value]}</option>)}
                </Select>
              </div>
              <div className="space-y-1.5">
                <span className="block text-xs font-regular text-ink-gray-6">Print Sides</span>
                <Select
                  aria-label={`Print sides for ${item.name}`}
                  value={item.printSides ?? 'front-only'}
                  onChange={(event) => onSetPrintType(index, 'dtf', { printSides: event.target.value as CartItem['printSides'] })}
                >
                  <option value="front-only">Front only</option>
                  <option value="front-back">Front + Back</option>
                </Select>
              </div>
              <div className="space-y-1.5">
                <span className="block text-xs font-regular text-ink-gray-6">Back Print Size</span>
                <Select
                  aria-label={`Back print size for ${item.name}`}
                  value={item.dtfBackPrintSize ?? ''}
                  disabled={item.printSides !== 'front-back'}
                  onChange={(event) => onSetPrintType(index, 'dtf', { dtfBackPrintSize: event.target.value ? event.target.value as NonNullable<CartItem['dtfBackPrintSize']> : undefined })}
                >
                  {!item.dtfBackPrintSize && <option value="">Select a size</option>}
                  {DTF_BACK_SIZE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label} · {currencySymbol}{DTF_BACK_RATES[option.value]}</option>)}
                </Select>
              </div>
            </>
          )}

          {item.printType === 'sublimation' && (
            <p className="text-xs text-ink-gray-6">
              Full sublimation · {currencySymbol}{SUBLIMATION_RATE_PER_PIECE.toFixed(2)} per garment; garment price is separate.
            </p>
          )}

          <div className="space-y-1.5">
            <span className="block text-xs font-regular text-ink-gray-6">
              Printing charge total · auto-calculated, editable ({currencySymbol})
            </span>
            <NumberField
              aria-label={`Printing cost for ${item.name}`}
              min={0}
              className="w-32"
              inputClassName="text-right tabular-nums text-xs"
              value={String(item.printingCost ?? 0)}
              onChange={(raw) => {
                const v = parseFloat(raw);
                onSetLinePrintingCost(index, Number.isFinite(v) ? Math.max(0, v) : 0);
              }}
            />
          </div>
        </>
      )}

      <div className="flex items-center justify-between border-t pt-3">
        <Label as="span">Line total</Label>
        <span aria-label={`Line total for ${item.name}`} className="tabular-nums text-sm font-medium text-ink-gray-8">
          {currencySymbol}{lineTotal.toFixed(2)}
        </span>
      </div>

      <div className="space-y-2">
        {posMode === 'custom' && (
          <Button
            type="button"
            variant="secondary"
            fullWidth
            onClick={() => onOpenDesignSelector(index)}
          >
            {item.designId ? 'Change Design' : 'Select Design'}
          </Button>
        )}
        <Button
          type="button"
          variant="secondary"
          fullWidth
          onClick={() => onRemove(index)}
        >
          Remove from cart
        </Button>
      </div>
    </div>
  );
}
