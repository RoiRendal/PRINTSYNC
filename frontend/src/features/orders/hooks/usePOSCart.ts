import { useCallback, useEffect, useRef, useState } from 'react';
import type { InventoryItem } from '../../inventory/types';
import type { CartItem, Order, OrderLineItem, PrintType } from '../types';
import { buy12Get1FreeQuantity, buy12Get1LineDiscount, currentDiscountPercent, maxPaidQuantityForStock, quantityDiscountPercent } from '../utils/quantityDiscount';
import { calculatePrintingCost } from '../utils/printingPricing';
import { useBusinessBranding } from '../../../app/providers/BusinessBrandingProvider';

function lineEarnsFreeUnits(item: CartItem): boolean {
  // The offer is retained for custom orders; counter sales never include it.
  return Boolean(item.isCustom && (item.buy12Get1Enabled ?? true));
}

function removeRetailFreeUnits(item: CartItem, threshold: number): CartItem {
  if (item.isCustom || item.buy12Get1Enabled === false) return item;
  const oldFreeDiscount = buy12Get1FreeQuantity(item.qty, threshold) * item.price;
  return {
    ...item,
    buy12Get1Enabled: false,
    lineDiscount: Math.max(0, (item.lineDiscount ?? 0) - oldFreeDiscount),
  };
}

/** What the till is being used for: a counter sale, or a job going into production. */
export type PosMode = 'retail' | 'custom';

export interface UsePOSCartOptions {
  /** Catalogue, used to clamp a quantity change to what is actually on the shelf. */
  draftKey?: string;
  inventory: InventoryItem[];
  /** The shop's configured VAT rate. The cart's editable rate starts here and follows it. */
  vatRate: number;
}

export interface POSCartController {
  recoveryDraft: (Draft & { savedAt: number }) | undefined;
  pendingDraft: boolean;
  restoreDraft: () => PosMode;
  discardDraft: () => void;
  draftStorageError: boolean;
  cart: CartItem[];
  /** Editable per sale, seeded from the shop's configured rate. */
  vatRatePercent: number;
  customerName: string;
  customerId: string | null;
  customerPhone: string;
  customerEmail: string;
  orderNotes: string;
  /**
   * The date the job is promised to the customer, as `YYYY-MM-DD`, or `''` for
   * "none set".
   *
   * Held as a string rather than `string | null` so the date input stays
   * controlled — an input's value is never null. The blank case is converted to
   * `undefined` at the wire, because the API's schema demands a real date string
   * and would reject `''` outright.
   */
  dueDate: string;
  /** Set when this cart is an existing order being reworked, not a new sale. */
  editingOrderId: string | null;
  /**
   * The edited order's `updatedAt` as it was when this cart was hydrated.
   *
   * Captured at hydration rather than read from the store at save time on
   * purpose: a background refresh can replace the store's copy with a newer one,
   * and saving against *that* version would let this form overwrite the change
   * it was supposed to be protected from.
   */
  editingOrderVersion: string | null;
  isDesignModalOpen: boolean;
  setCustomerName: (name: string) => void;
  setCustomerId: (id: string | null) => void;
  setCustomerPhone: (phone: string) => void;
  setCustomerEmail: (email: string) => void;
  setOrderNotes: (notes: string) => void;
  setDueDate: (date: string) => void;
  setVatRatePercent: (rate: number) => void;
  addToCart: (product: InventoryItem, mode: PosMode) => void;
  addCustomerSuppliedApparel: (name: string) => void;
  removeFromCart: (cartIndex: number) => void;
  updateQty: (cartIndex: number, delta: number) => void;
  /**
   * Sets one line's quantity to an exact figure, rather than stepping to it.
   *
   * The delta path can only add or subtract, which made a fifty-unit line fifty
   * clicks with no way to say "fifty". This applies the SAME clamp as
   * `updateQty` — `[1, stock]`, with the line's discount re-clamped against its
   * new gross — so the two entry points cannot disagree about what a legal line
   * is.
   *
   * It does not remove the line at zero: removing is the minus button's job at
   * one unit, and a typed zero is far likelier to be a slip than an intention.
   * The floor is one.
   */
  setQty: (cartIndex: number, qty: number) => void;
  /**
   * Overrides one line's rate.
   *
   * The line's rate IS its `price` — `CartItem` extends `InventoryItem`, and
   * `useCartTotals` already multiplies `price * qty`, so a per-line override
   * needs no new field. It also needs no new plumbing downstream: both checkout
   * paths already send `unitPrice: item.price`, and the sale/order RPCs store
   * that value, so an overridden rate is persisted rather than recomputed.
   */
  setLinePrice: (cartIndex: number, price: number) => void;
  /**
   * Discounts one line, in currency.
   *
   * Clamped to the line's own gross value, which is what makes the server's
   * `discount ≥ Σ line discounts` rule unreachable: the sum of the clamps can
   * never exceed the subtotal. A discount larger than the line is not a bigger
   * discount, it is a negative line.
   */
  setLineDiscount: (cartIndex: number, percent: number) => void;
  setQuantityDiscountEnabled: (cartIndex: number, enabled: boolean) => void;
  setBuy12Get1Enabled: (cartIndex: number, enabled: boolean) => void;
  /**
   * Sets one line's apparel printing charge, in currency.
   *
   * Per line like the print type: one job can mix a sublimated jersey and a
   * DTF-printed shirt, and each carries its own cost. The job's charge is the
   * sum of the lines', so there is no second figure to keep in step — the order
   * RPC re-derives it from the same lines on the server.
   */
  setLinePrintingCost: (cartIndex: number, amount: number) => void;
  /**
   * Sets one line's printing process, or clears it.
   *
   * `null` means "no printing" — a real answer for a line that is not an apparel
   * job — rather than an empty string, so the stored value is either one of the
   * shop's two processes or absent. It travels with the line item to the order
   * RPC, which validates it against the same two.
   */
  setPrintType: (cartIndex: number, printType: PrintType | null, specs?: {
    dtfFrontPrintSize?: CartItem['dtfFrontPrintSize'];
    dtfBackPrintSize?: CartItem['dtfBackPrintSize'];
    printSides?: CartItem['printSides'];
  }) => void;
  openDesignSelector: (cartIndex: number) => void;
  selectDesignForItem: (designId: string) => void;
  closeDesignSelector: () => void;
  /**
   * Loads an existing order into the cart so it can be reworked.
   *
   * This is the only place `editingOrderVersion` is ever set, and it takes the
   * value from the order handed to it — never from a later re-read of the store.
   */
  hydrateFromOrder: (order: Order, inventory: InventoryItem[]) => void;
  /** Empties the basket when the till switches between Retail and Custom. */
  resetForModeSwitch: () => void;
  /** Empties the basket on request, leaving any order being edited alone. */
  resetCart: () => void;
  /** Clears everything after a sale has been recorded. */
  clearAfterSale: () => void;
  forgetDraft: () => void;
}

/**
 * Owns the basket and everything typed into it.
 *
 * Two invariants live here and nowhere else:
 *
 *   - **A line's quantity never exceeds what is on the shelf.** Clamped against
 *     the catalogue at the moment of the change, because the catalogue is the
 *     only copy of the stock figure that can be trusted — and a quantity above
 *     stock is a checkout the server will refuse.
 *   - **The discount can never exceed the subtotal.** Enforced by an effect
 *     rather than at the point of entry, so it holds however the cart changed —
 *     an item removed after a discount was typed in would otherwise leave a
 *     negative total on screen.
 */
type Draft = Pick<POSCartController, "cart" | "vatRatePercent" | "customerName" | "customerId" | "customerPhone" | "customerEmail" | "orderNotes" | "dueDate" | "editingOrderId" | "editingOrderVersion">;
const drafts = new Map<string, Draft>();
const storageKey = (key: string) => 'printsync:pos-draft:v1:' + key;
function readDraft(key?: string): (Draft & { savedAt: number }) | undefined {
  if (!key) return;
  try {
    const entry = JSON.parse(localStorage.getItem(storageKey(key)) ?? 'null');
    const d = entry?.draft;
    if (!d || !Number.isFinite(entry.savedAt) || !Array.isArray(d.cart) ||
      !['customerName', 'orderNotes', 'dueDate'].every(k => typeof d[k] === 'string') ||
      !['customerPhone', 'customerEmail'].every(k => d[k] === undefined || typeof d[k] === 'string') ||
      !['customerId', 'editingOrderId', 'editingOrderVersion'].every(k => d[k] === null || typeof d[k] === 'string') ||
      !Number.isFinite(d.vatRatePercent) ||
      !d.cart.every((item: CartItem) => item && typeof item.id === 'string' && typeof item.name === 'string' && Number.isFinite(item.price) && item.price >= 0 && Number.isFinite(item.qty) && item.qty > 0)) return;
    return { ...d, customerPhone: d.customerPhone ?? '', customerEmail: d.customerEmail ?? '', savedAt: entry.savedAt };
  } catch { return; }
}

export function usePOSCart({ inventory, vatRate, draftKey }: UsePOSCartOptions): POSCartController {
  const { quantityDiscountTiers, buyXGetOneThreshold } = useBusinessBranding();
  const [saved] = useState(() => {
    const draft = draftKey ? drafts.get(draftKey) : undefined;
    return draft ? { ...draft, customerPhone: draft.customerPhone ?? '', customerEmail: draft.customerEmail ?? '' } : undefined;
  });
  const [recovery, setRecovery] = useState(() => saved ? undefined : readDraft(draftKey));
  const [draftStorageError, setDraftStorageError] = useState(false);
  const spent = useRef(false);
  const [cart, setCart] = useState<CartItem[]>(saved?.cart.map((item) => removeRetailFreeUnits(item, buyXGetOneThreshold)) ?? []);
  const [vatRatePercent, setVatRatePercent] = useState(saved?.vatRatePercent ?? vatRate);
  const [customerName, setCustomerName] = useState(saved?.customerName ?? '');
  const [customerId, setCustomerId] = useState<string | null>(saved?.customerId ?? null);
  const [customerPhone, setCustomerPhone] = useState(saved?.customerPhone ?? '');
  const [customerEmail, setCustomerEmail] = useState(saved?.customerEmail ?? '');
  const [orderNotes, setOrderNotes] = useState(saved?.orderNotes ?? '');
  const [dueDate, setDueDate] = useState(saved?.dueDate ?? '');
  const [editingOrderId, setEditingOrderId] = useState<string | null>(saved?.editingOrderId ?? null);
  const [editingOrderVersion, setEditingOrderVersion] = useState<string | null>(saved?.editingOrderVersion ?? null);
  const [isDesignModalOpen, setIsDesignModalOpen] = useState(false);
  const [currentItemToDesign, setCurrentItemToDesign] = useState<string | null>(null);

  useEffect(() => {
    if (!draftKey || spent.current || recovery) return;
    const draft = { cart, vatRatePercent, customerName, customerId, customerPhone, customerEmail, orderNotes, dueDate, editingOrderId, editingOrderVersion };
    drafts.set(draftKey, draft);
    try {
      if (cart.length || customerName || orderNotes || editingOrderId) localStorage.setItem(storageKey(draftKey), JSON.stringify({ savedAt: Date.now(), draft }));
      else localStorage.removeItem(storageKey(draftKey));
      setDraftStorageError(false);
    } catch { setDraftStorageError(true); }
  }, [recovery, draftKey, cart, vatRatePercent, customerName, customerId, customerPhone, customerEmail, orderNotes, dueDate, editingOrderId, editingOrderVersion]);
  const forgetDraft = () => {
    spent.current = true;
    if (draftKey) { drafts.delete(draftKey); try { localStorage.removeItem(storageKey(draftKey)); } catch { setDraftStorageError(true); } }
  };
  const discardDraft = () => { setRecovery(undefined); };
  const restoreDraft = (): PosMode => {
    if (!recovery) return 'retail';
    const mode = recovery.editingOrderId || recovery.cart.some(item => item.isCustom) ? 'custom' : 'retail';
    setCart(
      mode === 'retail'
        ? recovery.cart.map((item) => removeRetailFreeUnits(item, buyXGetOneThreshold))
        : recovery.cart,
    );
    setVatRatePercent(recovery.vatRatePercent);
    setCustomerName(recovery.customerName); setCustomerId(recovery.customerId); setCustomerPhone(recovery.customerPhone); setCustomerEmail(recovery.customerEmail); setOrderNotes(recovery.orderNotes);
    setDueDate(recovery.dueDate); setEditingOrderId(recovery.editingOrderId); setEditingOrderVersion(recovery.editingOrderVersion);
    setRecovery(undefined);
    return mode;
  };

  useEffect(() => {
    if (!saved) setVatRatePercent(vatRate);
  }, [vatRate, saved]);

  const addToCart = useCallback((product: InventoryItem, mode: PosMode) => {
    if (product.stock <= 0) return;

    spent.current = false;
    setCart((previous) => {
      const existing = previous.find((item) => item.id === product.id && !item.isCustom);
      if (existing && mode === 'retail') {
        if (existing.qty >= product.stock) return previous;
        const promoEnabled = lineEarnsFreeUnits(existing);
        const qty = existing.qty + 1;
        if (qty + (promoEnabled ? buy12Get1FreeQuantity(qty, buyXGetOneThreshold) : 0) > product.stock) return previous;
        return previous.map((item) => {
          if (item.id !== product.id || item.isCustom) return item;
          const tierPercent = quantityDiscountPercent(qty, quantityDiscountTiers);
          const enabled = item.quantityDiscountEnabled ?? true;
          const oldFreeDiscount = promoEnabled ? buy12Get1FreeQuantity(item.qty, buyXGetOneThreshold) * item.price : 0;
          const percent = tierPercent ?? item.customDiscountPercent ?? currentDiscountPercent(item.price * item.qty, Math.max(0, (item.lineDiscount ?? 0) - oldFreeDiscount));
          return { ...item, qty, lineDiscount: buy12Get1LineDiscount(item.price, qty, enabled, promoEnabled, percent, quantityDiscountTiers, buyXGetOneThreshold) };
        });
      }
      return [...previous, { ...product, qty: 1, isCustom: mode === 'custom', buy12Get1Enabled: mode === 'custom', cataloguePrice: product.price }];
    });
  }, [quantityDiscountTiers, buyXGetOneThreshold]);

  const addCustomerSuppliedApparel = useCallback((name: string) => {
    const garmentName = name.trim();
    if (!garmentName) return;
    const now = new Date().toISOString();
    spent.current = false;
    setCart((previous) => [...previous, {
      id: `customer-supplied-${crypto.randomUUID()}`,
      sku: '', name: garmentName, description: '', category: 'Customer supplied',
      stock: Number.MAX_SAFE_INTEGER, reorderLevel: 0, price: 0, costPrice: 0,
      uom: 'pc', imageUrl: null, createdAt: now, updatedAt: now,
      qty: 1, isCustom: true, customerSupplied: true, buy12Get1Enabled: false,
      lineDiscount: 0, printingCost: 0,
    }]);
  }, []);

  const removeFromCart = useCallback((cartIndex: number) => {
    setCart((previous) => previous.filter((_, idx) => idx !== cartIndex));
  }, []);

  const updateQty = useCallback(
    (cartIndex: number, delta: number) => {
      setCart((previous) => {
        const item = previous[cartIndex];
        if (!item) return previous;

        // Stepping down from one removes the line, which is what the cashier
        // expects from the minus button and cheaper than a separate delete.
        if (item.qty === 1 && delta === -1) {
          return previous.filter((_, idx) => idx !== cartIndex);
        }

        return previous.map((current, idx) => {
          if (idx !== cartIndex) return current;
          const product = inventory.find((inv) => inv.id === current.id);
          if (!product && !current.customerSupplied) return current;
          const promoEnabled = lineEarnsFreeUnits(current);
          const qty = current.customerSupplied
            ? Math.max(1, current.qty + delta)
            : Math.max(1, Math.min(current.qty + delta, maxPaidQuantityForStock(product!.stock, promoEnabled, buyXGetOneThreshold)));
          // The line's gross moves with its quantity, so a discount that was
          // legal at three units may not be at one. Clamping here keeps the
          // invariant that a line is never discounted below zero — the sale RPC
          // refuses such a cart, and it would refuse it at the last step.
          const tierPercent = quantityDiscountPercent(qty, quantityDiscountTiers);
          const enabled = current.quantityDiscountEnabled ?? true;
          const oldFreeDiscount = promoEnabled ? buy12Get1FreeQuantity(current.qty, buyXGetOneThreshold) * current.price : 0;
          const percent = tierPercent ?? current.customDiscountPercent ?? currentDiscountPercent(current.price * current.qty, Math.max(0, (current.lineDiscount ?? 0) - oldFreeDiscount));
          return {
            ...current,
            qty,
            ...(current.printType === 'sublimation' || (current.printType === 'dtf' && current.dtfFrontPrintSize && current.printSides)
              ? { printingCost: calculatePrintingCost({ printType: current.printType, quantity: qty, frontSize: current.dtfFrontPrintSize, backSize: current.dtfBackPrintSize, printSides: current.printSides }) }
              : {}),
            lineDiscount: buy12Get1LineDiscount(current.price, qty, enabled, promoEnabled, percent, quantityDiscountTiers, buyXGetOneThreshold),
          };
        });
      });
    },
    [inventory, quantityDiscountTiers, buyXGetOneThreshold],
  );

  /**
   * The exact-value twin of `updateQty`.
   *
   * It re-clamps the line's discount for the same reason the delta path does —
   * the line's gross moves with its quantity, and a discount that was legal at
   * three units may not be at one — so the invariant "a line is never discounted
   * below zero" holds however the quantity was reached.
   */
  const setQty = useCallback(
    (cartIndex: number, qty: number) => {
      setCart((previous) => {
        const item = previous[cartIndex];
        if (!item) return previous;

        const product = inventory.find((inv) => inv.id === item.id);
        if (!product && !item.customerSupplied) return previous;

        // A non-finite figure leaves the cart alone rather than writing NaN into
        // it, which `Math.min`/`Math.max` would otherwise propagate.
        if (!Number.isFinite(qty)) return previous;

        const promoEnabled = lineEarnsFreeUnits(item);
        const next = item.customerSupplied
          ? Math.max(1, Math.min(Math.trunc(qty), Number.MAX_SAFE_INTEGER))
          : Math.max(1, Math.min(Math.trunc(qty), maxPaidQuantityForStock(product!.stock, promoEnabled, buyXGetOneThreshold)));
        // Identity is preserved when nothing moved, matching `setLinePrice` and
        // `setLineDiscount` — the delta path rebuilds unconditionally, but there
        // is no reason for the exact path to re-render the panel for a no-op.
        if (next === item.qty) return previous;

        const tierPercent = quantityDiscountPercent(next, quantityDiscountTiers);
        const enabled = item.quantityDiscountEnabled ?? true;
        const currentBogo = lineEarnsFreeUnits(item) ? buy12Get1FreeQuantity(item.qty, buyXGetOneThreshold) * item.price : 0;
        const percent = tierPercent ?? item.customDiscountPercent ?? currentDiscountPercent(item.price * item.qty, Math.max(0, (item.lineDiscount ?? 0) - currentBogo));
        return previous.map((current, idx) =>
          idx === cartIndex
            ? {
                ...current,
                qty: next,
                ...(current.printType === 'sublimation' || (current.printType === 'dtf' && current.dtfFrontPrintSize && current.printSides)
                  ? { printingCost: calculatePrintingCost({ printType: current.printType, quantity: next, frontSize: current.dtfFrontPrintSize, backSize: current.dtfBackPrintSize, printSides: current.printSides }) }
                  : {}),
                lineDiscount: buy12Get1LineDiscount(item.price, next, enabled, promoEnabled, percent, quantityDiscountTiers, buyXGetOneThreshold),
              }
            : current,
        );
      });
    },
    [inventory, quantityDiscountTiers, buyXGetOneThreshold],
  );

  /**
   * A rate is a money value, so it is clamped the same way every other money
   * input in the cart is: never negative, never NaN. A blank field reads as 0
   * rather than as "leave it alone" — the cashier clearing the box means free,
   * and the alternative is a field that silently keeps a stale number.
   */
  const setLinePrice = useCallback((cartIndex: number, price: number) => {
    setCart((previous) =>
      previous.map((item, idx) => {
        if (idx !== cartIndex) return item;
        if (item.customerSupplied) return item;
        const next = Number.isFinite(price) ? Math.max(0, price) : 0;
        /*
         * Re-clamp the line's discount against its NEW value. Dropping a rate
         * from ₱1,200 to ₱100 while a ₱500 discount sits on the line would
         * otherwise leave a discount larger than the line — which the sale RPC
         * refuses outright, so the till would look broken at the very last step
         * of a sale. The discount is a property of the line, so it moves with it.
         */
        const tierPercent = quantityDiscountPercent(item.qty, quantityDiscountTiers);
        const enabled = item.quantityDiscountEnabled ?? true;
        const promoEnabled = lineEarnsFreeUnits(item);
        const oldFreeDiscount = promoEnabled ? buy12Get1FreeQuantity(item.qty, buyXGetOneThreshold) * item.price : 0;
        const percent = tierPercent ?? item.customDiscountPercent ?? currentDiscountPercent(item.price * item.qty, Math.max(0, (item.lineDiscount ?? 0) - oldFreeDiscount));
        const clampedDiscount = buy12Get1LineDiscount(next, item.qty, enabled, promoEnabled, percent, quantityDiscountTiers, buyXGetOneThreshold);
        if (item.price === next && item.lineDiscount === clampedDiscount) return item;
        return { ...item, price: next, lineDiscount: clampedDiscount };
      }),
    );
  }, [quantityDiscountTiers, buyXGetOneThreshold]);

  const setLineDiscount = useCallback((cartIndex: number, percent: number) => {
    setCart((previous) =>
      previous.map((item, idx) => {
        if (idx !== cartIndex) return item;
        if (item.customerSupplied) return item;
        const tierPercent = quantityDiscountPercent(item.qty, quantityDiscountTiers);
        const customPercent = tierPercent ?? Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 0));
        const next = buy12Get1LineDiscount(item.price, item.qty, item.quantityDiscountEnabled ?? true, lineEarnsFreeUnits(item), customPercent, quantityDiscountTiers, buyXGetOneThreshold);
        return (item.lineDiscount ?? 0) === next && (tierPercent !== null || item.customDiscountPercent === customPercent)
          ? item
          : { ...item, lineDiscount: next, ...(tierPercent === null ? { customDiscountPercent: customPercent } : {}) };
      }),
    );
  }, [quantityDiscountTiers, buyXGetOneThreshold]);

  const setQuantityDiscountEnabled = useCallback((cartIndex: number, enabled: boolean) => {
    setCart((previous) => previous.map((item, idx) => {
      if (idx !== cartIndex) return item;
      if (item.customerSupplied) return item;
      const tierPercent = quantityDiscountPercent(item.qty, quantityDiscountTiers);
      const bogoDiscount = lineEarnsFreeUnits(item) ? buy12Get1FreeQuantity(item.qty, buyXGetOneThreshold) * item.price : 0;
      const percent = tierPercent ?? item.customDiscountPercent ?? currentDiscountPercent(item.price * item.qty, Math.max(0, (item.lineDiscount ?? 0) - bogoDiscount));
      return {
        ...item,
        quantityDiscountEnabled: enabled,
        lineDiscount: buy12Get1LineDiscount(item.price, item.qty, enabled, lineEarnsFreeUnits(item), percent, quantityDiscountTiers, buyXGetOneThreshold),
      };
    }));
  }, [quantityDiscountTiers, buyXGetOneThreshold]);

  const setBuy12Get1Enabled = useCallback((cartIndex: number, enabled: boolean) => {
    setCart((previous) => previous.map((item, idx) => {
      if (idx !== cartIndex) return item;
      if (item.customerSupplied) return item;
      if (!item.isCustom) return item;
      const product = inventory.find((inv) => inv.id === item.id);
      const qty = enabled && product
        ? Math.max(1, Math.min(item.qty, maxPaidQuantityForStock(product.stock, true, buyXGetOneThreshold)))
        : item.qty;
      const tierPercent = quantityDiscountPercent(qty, quantityDiscountTiers);
      const currentBogo = (item.buy12Get1Enabled ?? true) ? buy12Get1FreeQuantity(item.qty, buyXGetOneThreshold) * item.price : 0;
      const customPercent = tierPercent ?? item.customDiscountPercent ?? currentDiscountPercent(item.price * item.qty, Math.max(0, (item.lineDiscount ?? 0) - currentBogo));
      return {
        ...item,
        qty,
        buy12Get1Enabled: enabled,
        lineDiscount: buy12Get1LineDiscount(item.price, qty, item.quantityDiscountEnabled ?? true, enabled, customPercent, quantityDiscountTiers, buyXGetOneThreshold),
      };
    }));
  }, [inventory, quantityDiscountTiers, buyXGetOneThreshold]);

  /**
   * Setting a line's printing process.
   *
   * Identity is preserved when nothing moved, matching the other per-line
   * setters. `null` REMOVES the key rather than storing a null: the wire shape
   * is "absent means not printed", and a `printType: undefined` left on the
   * object would still serialise away — but the cart row would keep a key whose
   * value means nothing, which is the kind of ghost the details pane would then
   * have to special-case.
   */
  const setPrintType = useCallback((cartIndex: number, printType: PrintType | null, specs?: {
    dtfFrontPrintSize?: CartItem['dtfFrontPrintSize'];
    dtfBackPrintSize?: CartItem['dtfBackPrintSize'];
    printSides?: CartItem['printSides'];
  }) => {
    setCart((previous) =>
      previous.map((item, idx) => {
        if (idx !== cartIndex) return item;
        if (printType === null) {
          if (item.printType === undefined && !item.printingCost) return item;
          const { printType: _type, dtfFrontPrintSize: _front, dtfBackPrintSize: _back, printSides: _sides, ...rest } = item;
          return { ...rest, printingCost: 0 };
        }
        const next = printType === 'dtf'
          ? {
              ...item,
              printType,
              dtfFrontPrintSize: specs?.dtfFrontPrintSize ?? item.dtfFrontPrintSize ?? '4x4' as const,
              dtfBackPrintSize: specs?.dtfBackPrintSize ?? item.dtfBackPrintSize,
              printSides: specs?.printSides ?? item.printSides ?? 'front-only' as const,
            }
          : { ...item, printType, dtfFrontPrintSize: undefined, dtfBackPrintSize: undefined, printSides: undefined };
        const merged = { ...next, ...specs };
        if (printType === 'dtf' && specs?.printSides === 'front-only') merged.dtfBackPrintSize = undefined;
        if (printType === 'dtf' && specs?.printSides === 'front-back' && !merged.dtfBackPrintSize) merged.dtfBackPrintSize = 'a4';
        return { ...merged, printingCost: calculatePrintingCost({
          printType,
          quantity: item.qty,
          frontSize: merged.dtfFrontPrintSize,
          backSize: merged.dtfBackPrintSize,
          printSides: merged.printSides,
        }) };
      }),
    );
  }, []);

  const setLinePrintingCost = useCallback((cartIndex: number, amount: number) => {
    setCart((previous) => previous.map((item, idx) => {
      if (idx !== cartIndex) return item;
      const next = Number.isFinite(amount) ? Math.max(0, amount) : 0;
      return (item.printingCost ?? 0) === next ? item : { ...item, printingCost: next };
    }));
  }, []);

  const openDesignSelector = useCallback((cartIndex: number) => {
    setCurrentItemToDesign(cartIndex.toString());
    setIsDesignModalOpen(true);
  }, []);

  const selectDesignForItem = useCallback(
    (designId: string) => {
      if (currentItemToDesign === null) return;
      const idx = parseInt(currentItemToDesign);
      setCart((previous) => previous.map((item, i) => (i === idx ? { ...item, designId } : item)));
      setIsDesignModalOpen(false);
      setCurrentItemToDesign(null);
    },
    [currentItemToDesign],
  );

  const closeDesignSelector = useCallback(() => setIsDesignModalOpen(false), []);

  const hydrateFromOrder = useCallback((order: Order, catalogue: InventoryItem[]) => {
    const sourceLineItems: OrderLineItem[] =
      order.lineItems && order.lineItems.length > 0
        ? order.lineItems
        : order.item
            .split(',')
            .map((name) => name.trim())
            .filter(Boolean)
            .map((name) => ({
              name,
              quantity: order.quantity,
              designId: order.designId,
              // Legacy orders carry no per-line price; the cart re-prices from
              // the catalogue on hydration, so the contract's required field is
              // stated as zero rather than invented.
              unitPrice: 0,
              // Likewise: a legacy order has no per-line discount to recover,
              // and `0` is the "no discount" the column itself defaults to.
              lineDiscount: 0,
            }));

    const hydratedCart: CartItem[] = sourceLineItems
      .map((lineItem): CartItem | null => {
        const inventoryItem =
          (lineItem.itemId ? catalogue.find((item) => item.id === lineItem.itemId) : undefined) ??
          catalogue.find((item) => item.name.toLowerCase() === lineItem.name.toLowerCase());

        if (!inventoryItem && !lineItem.customerSupplied) return null;
        const item = inventoryItem ?? {
          id: `customer-supplied-${crypto.randomUUID()}`, sku: '', name: lineItem.name.replace(/^Customer supplied: /, ''),
          description: '', category: 'Customer supplied', stock: Number.MAX_SAFE_INTEGER,
          reorderLevel: 0, price: 0, costPrice: 0, uom: 'pc', imageUrl: null,
          createdAt: order.date, updatedAt: order.date,
        };
        return {
          ...item,
          qty: lineItem.quantity,
          /*
           * Honour the price the order was written with.
           *
           * This used to always re-price from the catalogue, which was harmless
           * while every line was at the catalogue price — but the till can now
           * override a line's rate, and re-pricing on reopen would silently undo
           * the override and change what the order is worth. A stored price of 0
           * still falls back to the catalogue: legacy orders carry no per-line
           * price, and that is the case the fallback exists for.
           */
          price: lineItem.customerSupplied ? 0 : (lineItem.unitPrice > 0 ? lineItem.unitPrice : item.price),
          // The catalogue's own figure, so the details surface can still tell an
          // order that was priced by hand from one that was not.
          cataloguePrice: item.price,
          // A legacy order has no per-line discount to recover; 0 is the same
          // "no discount" the column defaults to.
          lineDiscount: lineItem.lineDiscount ?? 0,
          // Existing custom-order rows store the total reserved quantity, which
          // cannot reveal whether some pieces were promotional freebies.
          // Preserve their saved line amount without awarding a second promotion.
          buy12Get1Enabled: false,
          quantityDiscountEnabled: quantityDiscountPercent(lineItem.quantity, quantityDiscountTiers) === 0
            ? true
            : quantityDiscountPercent(lineItem.quantity, quantityDiscountTiers) === null
              ? true
              : (lineItem.lineDiscount ?? 0) > 0,
          /*
           * The process and charge the order was saved with, so reopening a job
           * shows what the shop floor is actually running and what it costs.
           * Absent on a line that was never printed — and on every line of an
           * order written before the fields existed, which is the same "no
           * printing" the picker shows. Without them, reopening a job would
           * show a total missing the charge — and saving it would then write
           * the smaller total back over the order, silently under-charging it.
           */
          printType: lineItem.printType,
          dtfFrontPrintSize: lineItem.dtfFrontPrintSize ?? (lineItem.printType === 'dtf' ? '4x4' : undefined),
          dtfBackPrintSize: lineItem.dtfBackPrintSize,
          printSides: lineItem.printSides ?? (lineItem.printType === 'dtf' ? 'front-only' : undefined),
          printingCost: lineItem.printingCost ?? 0,
          isCustom: true,
          customerSupplied: lineItem.customerSupplied,
          designId: lineItem.designId,
          notes: order.notes,
        };
      })
      .filter((item): item is CartItem => item !== null);

    setCustomerName(order.customer);
    setCustomerId(order.customerId ?? null);
    setCustomerPhone('');
    setCustomerEmail('');
    setOrderNotes(order.notes || '');
    /*
     * The order's existing promise date, so reopening a job shows the date it
     * already carries rather than a blank field that would silently overwrite
     * it. An order with no due date hydrates to `''`, which is "none set".
     */
    setDueDate(order.dueDate ?? '');
    /*
     * What the job was rung up at. Without these the cart re-prices it the
     * moment it opens: the rate falls back to the shop's default and the
     * discount to nothing, so an 8% job given ₱100 off reopens at 12% and full
     * price — and saving writes that total over the order.
     *
     * `?? vatRate` rather than `?? 12`: an order written before the till
     * recorded a rate genuinely does not know one, and the shop's own setting is
     * the only honest answer left. A stored `0` is a real rate — VAT switched
     * off — and survives because the test is nullish, not falsy.
     */
    setVatRatePercent(order.vatRate ?? vatRate);
    spent.current = false;
    setCart(hydratedCart);
    setEditingOrderId(order.id);
    setEditingOrderVersion(order.updatedAt);
  }, [vatRate]);

  const resetForModeSwitch = useCallback(() => {
    spent.current = false;
    setCustomerName('');
    setCustomerPhone('');
    setCustomerEmail('');
    setOrderNotes('');
    setCart([]);
    setEditingOrderId(null);
    setEditingOrderVersion(null);
    setVatRatePercent(vatRate);
    setCustomerId(null);
    setDueDate('');
  }, [vatRate]);

  const resetCart = useCallback(() => {
    setCustomerName('');
    setCustomerPhone('');
    setCustomerEmail('');
    setOrderNotes('');
    setCart([]);
    setVatRatePercent(vatRate);
    setCustomerId(null);
    setDueDate('');
  }, [vatRate]);

  const clearAfterSale = useCallback(() => {
    setCart([]);
    setCustomerName('');
    setCustomerPhone('');
    setCustomerEmail('');
    setCustomerId(null);
    setOrderNotes('');
    setDueDate('');
    setEditingOrderId(null);
    setEditingOrderVersion(null);
  }, []);

  return {
    recoveryDraft: recovery, pendingDraft: !!recovery, restoreDraft, discardDraft, draftStorageError,
    cart,
    vatRatePercent,
    customerName,
    customerId,
    customerPhone,
    customerEmail,
    orderNotes,
    dueDate,
    editingOrderId,
    editingOrderVersion,
    isDesignModalOpen,
    setCustomerName,
    setCustomerId,
    setCustomerPhone,
    setCustomerEmail,
    setOrderNotes,
    setDueDate,
    setVatRatePercent,
    addToCart,
    addCustomerSuppliedApparel,
    removeFromCart,
    updateQty,
    setQty,
    setLinePrice,
    setLineDiscount,
    setQuantityDiscountEnabled,
    setBuy12Get1Enabled,
    setLinePrintingCost,
    setPrintType,
    openDesignSelector,
    selectDesignForItem,
    closeDesignSelector,
    hydrateFromOrder,
    resetForModeSwitch,
    resetCart,
    clearAfterSale,
    forgetDraft,
  };
}
