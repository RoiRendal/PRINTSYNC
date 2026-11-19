import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useBusinessBranding } from '../../../app/providers/BusinessBrandingProvider';
import { settingsApi } from '../../settings/api/settingsApi';
import { useAuthStore } from '../../../app/stores/useAuthStore';
import { useDesigns } from '../../../app/stores/useDesignStore';
import { usePOSCustomers } from '../hooks/usePOSCustomers';
import { paymentsApi } from '../api/paymentsApi';
import { POSCart } from '../components/pos/POSCart';
import { POSCatalog } from '../components/pos/POSCatalog';
import { POSCheckout, type ReconciliationOutcome } from '../components/pos/POSCheckout';
import { ReceiptModal } from '../components/pos/ReceiptModal';
import { POSDesignSelectorModal } from '../components/pos/POSDesignSelectorModal';
import { useCartTotals } from '../hooks/useCartTotals';
import { useCheckoutAttemptKey } from '../hooks/useCheckoutAttemptKey';
import { usePOSOrderAttemptKey } from '../hooks/usePOSOrderAttemptKey';
import { ALL_CATEGORIES, useFilteredProducts } from '../hooks/useFilteredProducts';
import { printDocument, usePOSReceipts } from '../hooks/usePOSReceipts';
import { usePOSCart, type PosMode } from '../hooks/usePOSCart';
import { usePOSKeyboardShortcuts } from '../hooks/usePOSKeyboardShortcuts';
import { useOrderEditHydration } from '../hooks/useOrderEditHydration';
import { usePOSTransactions } from '../hooks/usePOSTransactions';
import { usePOSCheckout } from '../hooks/usePOSCheckout';
import { useOrders } from '../../../app/stores/useOrderStore';
import { useCatalog } from '../../../app/stores/useCatalogStore';
import { emitDataChange } from '../../../shared/store/dataEvents';
import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { Button, Modal } from '../../../shared/components/ui';
import type { ViewShape } from '../../../shared/components/ui';
import { usePersistentView } from '../../../shared/hooks/usePersistentView';
import { DEFAULT_CURRENCY_SYMBOL } from '../../../shared/constants/branding';

/**
 * Which shape the till's catalogue is drawn in.
 *
 * `image` is the tile grid this screen has always had — the default, so an
 * absent param means the tiles, and picking them again CLEARS the param
 * rather than storing `?view=image`. `list` is the dense row picker. The
 * value lives in the URL for the same reason the stock list's and the design
 * repository's do: a refresh keeps the shape the cashier chose, Back returns
 * to the previous one, and a link can open the till as a list.
 */
const DEFAULT_CATALOG_VIEW: ViewShape = 'image';

type POSConfirmation =
  | { kind: 'reset-basket' }
  | { kind: 'switch-mode'; mode: PosMode }
  | { kind: 'cancel-edit' };


export default function POS() {
  /*
   * The till's catalogue is its OWN read of the stock table: every item, not
   * the page the Inventory table happens to be showing. The shared
   * `useInventoryStore` is deliberately page-scoped — paging the table rewrites
   * its `items` — and reading it here is what made the till's grid mirror the
   * table's current page. This store is loaded when the till opens, the same
   * way the till's payment store loads when the till opens.
   */
  const {
    items: inventory,
    isLoading: isCatalogLoading,
    error: catalogError,
    refresh: refreshCatalog,
    ensureLoaded: ensureCatalogLoaded,
  } = useCatalog();
  const { designs, addDesign, refresh: refreshDesigns } = useDesigns();
  const { addOrder, orders, updateOrder } = useOrders();
  const { customers, loading: customersLoading, error: customersError, refresh: refreshCustomers } = usePOSCustomers();
  const location = useLocation();
  const branchScope = new URLSearchParams(location.search).get('branch') || undefined;
  // The cashier, for the receipt's `Sold by` line.
  const currentUser = useAuthStore((state) => state.currentUser);
  const assignedBranchId = currentUser?.branchId ?? null;
  // The app-wide catalogue may contain multiple branches (it is also used by
  // cross-branch inventory views and stock alerts). The till must always work
  // from the signed-in cashier's assigned shelf, regardless of a branch filter
  // left in the URL by another page.
  const posInventory = useMemo(
    () => assignedBranchId ? inventory.filter((item) => item.branchId === assignedBranchId) : [],
    [assignedBranchId, inventory],
  );
  const canManageDesigns = useAuthStore((state) => state.permissions.includes('designs.manage'));
  const { vatRate } = useBusinessBranding();
  const [selectedBranchSettings, setSelectedBranchSettings] = useState<{ vatRate: number } | null>(null);
  useEffect(() => {
    if (!branchScope || branchScope === 'all') { setSelectedBranchSettings(null); return; }
    let active = true;
    void settingsApi.getBusiness().then((settings) => {
      if (active) setSelectedBranchSettings({ vatRate: settings.vatRate });
    }).catch(() => { if (active) setSelectedBranchSettings(null); });
    return () => { active = false; };
  }, [branchScope]);
  const activeVatRate = selectedBranchSettings?.vatRate ?? vatRate;
  const activeCurrencySymbol = DEFAULT_CURRENCY_SYMBOL;
  const navigate = useNavigate();
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (branchScope) {
      void Promise.all([refreshCatalog(), refreshDesigns(), refreshCustomers()]);
      return;
    }
    void ensureCatalogLoaded();
  }, [branchScope, ensureCatalogLoaded, refreshCatalog, refreshDesigns, refreshCustomers]);

  /**
   * The basket, and everything typed into it.
   *
   * `editingOrderVersion` lives here rather than in the page: it is captured when
   * the cart is hydrated from an order and must never be re-read from the store,
   * which is a rule about the cart, not about the screen.
   */
  const basket = usePOSCart({ inventory: posInventory, vatRate: activeVatRate, draftKey: currentUser ? `${currentUser.id}:${assignedBranchId ?? 'unassigned'}` : undefined });
  const {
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
    hydrateFromOrder,
  } = basket;

  /**
   * The till writes its sales into the payment store (R11) so the page never
   * reaches past the store layer.
   *
   * Only the two write paths are taken here now. The list itself, the load error
   * and voiding all belong to the retail table on the Orders page — this page
   * records sales, it does not browse them. The store is a module-level
   * singleton, so a sale recorded here is already in the list that page reads.
   */
  const { recordCommitted, recordReconciled } = usePOSTransactions({ inventory: posInventory, branchScope });
  const [searchTerm, setSearchTerm] = useState('');
  const [allowDuplicateCustomer, setAllowDuplicateCustomer] = useState(false);
  useEffect(() => { setAllowDuplicateCustomer(false); }, [customerName, customerId]);
  const [activeCategory, setActiveCategory] = useState(ALL_CATEGORIES);
  /*
   * The catalogue's shape, in the URL and written back to it — the shared
   * `ViewSelect` vocabulary (`image` tiles / `list` rows), with the page
   * owning the value exactly as the stock list and the design repository
   * do. An unrecognised value falls back to the tiles rather than an empty
   * screen: a stale bookmark must still show the shelf.
   */
  const [catalogView, setCatalogViewParam] = usePersistentView('view', 'pos-catalog', DEFAULT_CATALOG_VIEW, ['list', 'image'] as const);
  const [posMode, setPosMode] = useState<PosMode>(() => basket.editingOrderId || basket.cart.some(item => item.isCustom) ? 'custom' : 'retail');
  const [pendingConfirmation, setPendingConfirmation] = useState<POSConfirmation | null>(null);
  /**
   * What the right column is showing.
   *
   * Checkout is a MODE of the column the cart lives in, not a dialog over it —
   * ERPNext's `.payment-container` works the same way, and a dialog floating
   * above a fixed-height shell is the state-dependent geometry that shell exists
   * to remove. `POSCart` owns its own sub-view (the list versus one line's
   * details) because that is a property of the cart, not of the page.
   */
  const [showBasket, setShowBasket] = useState(false);
  const basketPanel = useRef<HTMLDivElement>(null);
  useEffect(() => { if (showBasket) basketPanel.current?.focus(); }, [showBasket]);
  const [rightMode, setRightMode] = useState<'cart' | 'checkout'>('cart');
  /** Every piece of paper the till can produce, frozen at the moment of sale. */
  const receipts = usePOSReceipts();

  /**
   * Set once an edit has been saved and its success panel has had its beat —
   * the till's cue to hand the user back to the order.
   *
   * A flag rather than a navigation fired straight from the checkout's callback,
   * because the job ticket may be open over the till: "Print Order Summary" on
   * the success panel stages the document in a dialog THIS page owns, and
   * leaving would take the dialog — and the print the cashier just asked for —
   * with it. The effect below waits for that dialog to close.
   */
  const [editSaved, setEditSaved] = useState(false);

  /**
   * Returns a saved edit to the order it changed.
   *
   * The till is a detour from the order's own page, and once the change is
   * written there is nothing left to do at the till: a retail sale's success
   * belongs to the next customer, but an edit's belongs to the job. That is the
   * whole difference between the two — the sale waits at the till, the edit
   * leaves.
   *
   * `replace`, for the same reason Cancel uses it: the detour is collapsed, so
   * Back does not drop the user into a till still holding an order that is no
   * longer being edited.
   */
  useEffect(() => {
    if (!editSaved || !editingOrderId) return;
    if (receipts.isReceiptModalOpen) return;
    navigate(`/orders/${editingOrderId}`, { replace: true });
  }, [editSaved, editingOrderId, receipts.isReceiptModalOpen, navigate]);

  // The catalog's category dropdown is built from the stock on hand: the
  // sentinel leads (it is the "no filter" option) and every distinct category
  // follows, in the order the inventory reports it.
  const categories = [ALL_CATEGORIES, ...new Set(posInventory.map(item => item.category))];
  const filteredProducts = useFilteredProducts(posInventory, searchTerm, activeCategory);
  const totals = useCartTotals(cart, 0, vatRatePercent);
  const recoveredDraft = basket.recoveryDraft;
  const recoveryTotals = useCartTotals(recoveredDraft?.cart ?? [], 0, recoveredDraft?.vatRatePercent ?? activeVatRate);

  /**
   * Identifies what is being sold, so a change in the cart can be told apart from
   * a mere re-render — `updateQty` rebuilds the array even when the quantity it
   * clamps to is unchanged.
   */
  const cartSignature = useMemo(
    () => JSON.stringify({
      cart: cart.map((item) => ({ id: item.id, qty: item.qty, designId: item.designId ?? null, price: item.price, lineDiscount: item.lineDiscount ?? 0 })),
      customerName: customerName.trim(), customerId, customerPhone, customerEmail: customerEmail.trim(), allowDuplicateCustomer,
    }),
    [cart, customerName, customerId, customerPhone, customerEmail, allowDuplicateCustomer],
  );

  /*
   * A different cart is a different sale, so the next attempt must not be able to
   * replay the previous one. A cart that has *not* changed deliberately keeps its
   * key — that is what lets a retry after a dropped response come back as the
   * original sale instead of a second charge.
   */
  const { beginAttempt, peekAttempt, completeAttempt, getAttemptPayload, markAttemptResolved } = useCheckoutAttemptKey(cartSignature, currentUser ? `${currentUser.id}:${currentUser.branchId ?? 'unassigned'}` : undefined);
  const orderSignature = useMemo(() => JSON.stringify({ cart, customerName, customerId, customerPhone, customerEmail, allowDuplicateCustomer, orderNotes, dueDate, vatRatePercent }), [cart, customerName, customerId, customerPhone, customerEmail, allowDuplicateCustomer, orderNotes, dueDate, vatRatePercent]);
  const orderAttempt = usePOSOrderAttemptKey(orderSignature, currentUser ? `${currentUser.id}:${currentUser.branchId ?? 'unassigned'}` : undefined);

  /*
   * R6 moved the sales-and-orders timeline to the Orders page, and with it the
   * browser page number, the tick set, and the void batch. All of that was state
   * about a LIST this page no longer renders — `RetailSalesTable` owns it now,
   * which is the same invariant in a better place: the rows and the ticks can no
   * longer be owned by two different components that have to be kept in step.
   */

  const editOrderId = (location.state as { editOrderId?: string } | null)?.editOrderId ?? null;

  /**
   * Where Cancel should put the user back.
   *
   * The Orders page hands over the URL it was on when it gave the order to the
   * till, so cancelling returns to that same filtered list rather than a bare
   * `/orders` — the status filter lives in the query string, and the till has no
   * other way to know it.
   *
   * Captured into state rather than read from `location.state` when the button
   * is pressed: `useOrderEditHydration` clears the router state (`replace`) once
   * the cart is loaded, so that a refresh cannot re-hydrate over the cashier's
   * edits — by click time the state this came from is already gone.
   */
  const requestedReturnTo = (location.state as { returnTo?: string } | null)?.returnTo ?? null;
  const [editReturnTo, setEditReturnTo] = useState('/orders');
  useEffect(() => {
    if (requestedReturnTo) setEditReturnTo(requestedReturnTo);
  }, [requestedReturnTo]);

  /**
   * The Orders page can also ask the till to open in a particular mode.
   *
   * The custom-orders "+" asks for Custom, so a job ticket does not begin with a
   * mode change. The retail-sales "+" asks for nothing, and that is correct
   * rather than merely convenient: `/pos` is its own route, so entering it mounts
   * this page fresh and `posMode` starts at Retail every time — there is no mode
   * left over from an earlier visit for a request to have to undo.
   */
  const requestedPosMode = (location.state as { posMode?: PosMode } | null)?.posMode ?? null;

  useEffect(() => {
    if (requestedPosMode === 'custom') setPosMode('custom');
  }, [requestedPosMode]);

  useOrderEditHydration({
    editOrderId,
    orders,
    inventory: posInventory,
    navigate,
    setPosMode,
    hydrateFromOrder,
  });

  /**
   * Asks the server whether the attempt that just failed actually committed.
   *
   * A missing row and a failed lookup are both uncertain: the original request
   * may still arrive after the query. Only a found transaction proves completion.
   */
  const reconcileAttempt = async (key: string): Promise<ReconciliationOutcome> => {
    try {
      const committed = await paymentsApi.findByIdempotencyKey(key);
      // Absence at this instant is not proof the original HTTP request can no
      // longer reach the server. Keep the attempt pending and retry its exact
      // frozen payload under the same idempotency key.
      if (!committed) return { kind: 'unknown' };

      // The sale exists. Adopt it, so the history table and the stock figures
      // describe what actually happened rather than what the till believed.
      recordReconciled(committed);
      // The sale exists; the history table and the stock figures now describe
      // what actually happened rather than what the till believed.
      emitDataChange('inventory');
      return { kind: 'committed', reference: committed.id, transaction: committed };
    } catch {
      return { kind: 'unknown' };
    }
  };

  const handleCheckout = () => {
    if (cart.length === 0) return;
    // Opening a checkout is a fresh look at the cart; a message from the previous
    // attempt would only be stale noise.
    checkout.resetCheckout();
    setShowBasket(true);
    setRightMode('checkout');
  };

  /**
   * Leaves an edit without saving, and returns to the order's own screen — the
   * till is a detour from that screen, so cancelling lands where the detour
   * began.
   *
   * `replace` collapses the detour: the till entry is replaced by the return
   * address, so the browser's Back button does not drop the user into the till
   * again. The address is `editReturnTo` — the order's page, captured into state
   * before the hydration hook cleared the router state — and nothing else
   * travels: the order id used to be carried so the Orders LIST could reopen its
   * dialog, and the list no longer starts edits.
   */
  const handleCancelEdit = () => {
    if (!editingOrderId) return;
    setPendingConfirmation({ kind: 'cancel-edit' });
  };

  const confirmPendingAction = () => {
    const confirmation = pendingConfirmation;
    setPendingConfirmation(null);
    if (!confirmation) return;

    if (confirmation.kind === 'reset-basket') {
      basket.resetCart();
    } else if (confirmation.kind === 'switch-mode') {
      setPosMode(confirmation.mode);
      basket.resetForModeSwitch();
    } else {
      basket.forgetDraft();
      basket.clearAfterSale();
      navigate(editReturnTo, { replace: true });
    }
  };

  const confirmationCopy = pendingConfirmation?.kind === 'reset-basket'
    ? {
        title: 'Discard this unfinished basket?',
        message: 'The items and details in this basket will be cleared.',
        confirmLabel: 'Discard basket',
        cancelLabel: 'Keep basket',
      }
    : pendingConfirmation?.kind === 'switch-mode'
      ? {
          title: 'Discard this unfinished basket and switch mode?',
          message: 'The items and details in this basket will be cleared when you switch modes.',
          confirmLabel: 'Discard and switch',
          cancelLabel: 'Keep current mode',
        }
      : pendingConfirmation?.kind === 'cancel-edit'
        ? {
            title: 'Discard your unsaved order changes?',
            message: 'Your changes to this order will be discarded.',
            confirmLabel: 'Discard changes',
            cancelLabel: 'Keep editing',
          }
        : null;

  usePOSKeyboardShortcuts({
    searchRef: searchInputRef,
    // The checkout is a mode now, so the shortcut is suppressed while it owns the
    // column rather than while a dialog is open.
    enabled: rightMode === 'cart' && !basket.isDesignModalOpen,
    // No view guard any more: the terminal is the only thing this page shows,
    // so "is the terminal on screen" is not a question the shortcut has to ask.
    canCheckout: cart.length > 0,
    onCheckout: handleCheckout,
  });

  const checkout = usePOSCheckout({
    cart,
    totals,
    posMode,
    customerName,
    customerId,
    customerPhone,
    customerEmail,
    allowDuplicateCustomer,
    // Who is standing at the till, frozen onto the receipt as `Sold by`.
    soldBy: currentUser?.email,
    orderNotes,
    dueDate,
    editingOrderId,
    editingOrderVersion,
    orders,
    beginAttempt,
    peekAttempt,
    completeAttempt,
    getAttemptPayload,
    markAttemptResolved,
    beginOrderAttempt: orderAttempt.beginAttempt,
    completeOrderAttempt: orderAttempt.completeAttempt,
    resolveOrderRejection: orderAttempt.resolveRejection,
    createPayment: paymentsApi.create,
    addOrder,
    updateOrder,
    recordCommitted,
    reconcileAttempt,
    // The till's own catalogue read, not the Inventory table's page — when a
    // sale is refused for stock, the figures the cashier is looking at are the
    // ones that have to be pulled back into line.
    refreshInventory: refreshCatalog,
    recordCompletedSale: (document) => { basket.forgetDraft(); receipts.recordCompletedSale(document); },
    // The sale empties the basket that produced it — customer, notes and date
    // with it. The hook decides when to ask: at the success beat, and never for
    // an edit, whose order id this page still needs to get back to the order.
    clearBasket: basket.clearAfterSale,
    // The success panel has had its beat. A retail sale gives the column back to
    // the cart, ready for the next customer. A saved edit has no next customer:
    // it returns to the order (the effect above), once any job ticket the
    // cashier opened over the till has been closed.
    onCheckoutSettled: () => {
      if (editingOrderId) {
        setEditSaved(true);
        return;
      }
      setRightMode('cart');
    },
  });


  /*
   * The till fills the height the shell leaves it, UP TO A CEILING — it does not
   * grow a scrollbar of its own. `min-h-0` is the load-bearing half: without it
   * a flex child refuses to shrink below its content, and a 40-line cart would
   * push the page taller instead of scrolling inside its own panel.
   *
   * The ceiling is `xl:max-h-[960px]`, and 960 is not an arbitrary number: the
   * till's content is 1280 wide (the page limit), and 960 is that in 4:3 — the
   * shape it already has on a 1080-tall window, where 1080 minus the header, the
   * page toolbar and the bottom inset leaves exactly 960. So this binds only
   * where the window is taller than the till has any business being, and
   * nothing changes at 1080 or below.
   *
   * Above it the till stops growing and the rest of the page stays empty. That
   * is deliberate. Without a ceiling the panels stretch to whatever the viewport
   * is — a 1080-tall window at 60% zoom is a 3200x1800 CSS viewport, which gave
   * two 1680px panels holding 1018px of tiles, i.e. the catalogue ran out of
   * product 40% of the way down and the cart was a 1400px well with a sentence
   * at the top of it. A till is a landscape surface; this keeps it one.
   *
   * `xl:` only. Below that the two panels stack, and THIS container is the thing
   * that scrolls — a ceiling there would cut the stack off mid-panel.
   */
  return (
    <div className="pos-workspace flex h-full min-h-0 flex-col gap-2 xl:gap-5">
      {/*
       * Two columns at 3fr / 2fr — ERPNext's `span 6 / span 4` of ten, i.e.
       * 60/40. The cart used to be a fixed `xl:w-[23rem]` (~32% here); the
       * ratio lets both panels answer to the width instead.
       *
       * Below `xl` there is no room for two panels side by side, so they stack
       * and THIS container scrolls — the page still must not. `xl` and up is
       * where the geometry is fixed and each panel owns its own scroll.
       *
       * R6 removed the `view === 'pos' ? … : …` wrapper this used to sit in. The
       * terminal is now the only thing this page renders: the history half moved
       * to the Orders page, where records belong, and with it went the state
       * that only it read.
       */}
      <Modal dismissible={false} isOpen={basket.pendingDraft} onClose={() => {}} title="Restore unfinished sale?" footer={<><Button onClick={() => { basket.discardDraft(); completeAttempt(); }}>Discard draft</Button><Button data-autofocus variant="primary" onClick={() => setPosMode(basket.restoreDraft())}>Restore draft</Button></>}>
        {recoveredDraft && <dl className="mb-4 grid grid-cols-2 gap-2 text-sm text-ink-gray-8">
          <dt>Saved on this device</dt><dd>{new Date(recoveredDraft.savedAt).toLocaleString()}</dd>
          <dt>Customer</dt><dd>{recoveredDraft.customerName || 'Walk-in customer'}</dd>
          <dt>Items</dt><dd>{recoveredDraft.cart.reduce((sum, item) => sum + item.qty, 0)}</dd>
          <dt>Saved total</dt><dd>{activeCurrencySymbol}{recoveryTotals.total.toFixed(2)}</dd>
          <dt>Work</dt><dd>{recoveredDraft.editingOrderId ? 'Changes to an existing order' : recoveredDraft.cart.some(item => item.isCustom) ? 'New custom order' : 'Retail sale'}</dd>
        </dl>}
        {recoveredDraft && Date.now() - recoveredDraft.savedAt > 86400000 && <p role="note" className="mb-3 text-sm text-ink-gray-8">This draft is more than a day old. Review its prices, stock and due date before checkout.</p>}
        <p className="text-sm text-ink-gray-8">An unfinished sale was saved on this device. Restore it to review the items and current stock before checkout, or discard it to start fresh.</p>
      </Modal>
      {confirmationCopy && (
        <Modal
          isOpen={pendingConfirmation !== null}
          onClose={() => setPendingConfirmation(null)}
          title={confirmationCopy.title}
          maxWidth="max-w-sm"
          footer={(
            <>
              <Button type="button" data-autofocus variant="secondary" onClick={() => setPendingConfirmation(null)}>
                {confirmationCopy.cancelLabel}
              </Button>
              <Button type="button" variant="danger" onClick={confirmPendingAction}>
                {confirmationCopy.confirmLabel}
              </Button>
            </>
          )}
        >
          <p className="text-sm text-ink-gray-8">{confirmationCopy.message}</p>
        </Modal>
      )}
      {basket.draftStorageError && <p role="alert" className="text-sm text-ink-gray-8">This device could not save your draft. Keep this page open; closing or refreshing it will lose this unfinished sale.</p>}
      <div className="scrollbar-thin flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto xl:grid xl:max-h-[960px] xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] xl:grid-rows-1 xl:overflow-hidden">
        <div className={showBasket ? "hidden xl:contents" : "contents"}>
        {/*
          A first read of the catalogue that failed leaves the till with
          nothing to sell, so the catalog column says so and offers the retry —
          the page-level error form the Inventory screen already uses. A
          background refresh failure never lands here: silent revalidation
          keeps the last good catalogue on screen.
        */}
        {catalogError && posInventory.length === 0 ? (
          <ErrorState message={catalogError} onRetry={() => { void refreshCatalog(); }} className="min-h-64" />
        ) : (
          <POSCatalog
            inventory={posInventory}
            filteredProducts={filteredProducts}
            categories={categories}
            searchTerm={searchTerm}
            activeCategory={activeCategory}
            currencySymbol={activeCurrencySymbol}
            /*
             * The till's first read of the catalogue runs when this page opens,
             * so the grid needs its loading form for that moment. A background
             * refresh never sets this — silent revalidation keeps the last good
             * catalogue on screen.
             */
            isLoading={isCatalogLoading}
            /*
             * The mode switch moved here, into the catalog's own toolbar — a row
             * of its own above the category filter and the search box. The page
             * still owns the value and still resets the basket when it moves, so
             * the cart never carries a mode's line items into the other one.
             */
            posMode={posMode}
            onSelectMode={(mode) => {
              if (mode === posMode || checkout.isSubmitting || checkout.checkoutSuccess) return;
              if (cart.length || customerName || orderNotes) {
                setPendingConfirmation({ kind: 'switch-mode', mode });
                return;
              }
              setPosMode(mode);
              basket.resetForModeSwitch();
            }}
            /*
             * The view picker leads the catalog's filter row — the shared
             * `ViewSelect`, so the tiles and the rows carry the app's one
             * view vocabulary. The URL owns the value (above); these two
             * props are its reader and its writer.
             */
            view={catalogView}
            onViewChange={setCatalogViewParam}
            searchRef={searchInputRef}
            onSearchChange={setSearchTerm}
            onCategoryChange={setActiveCategory}
            onAddToCart={(product) => basket.addToCart(product, posMode)}
          />
        )}
        </div>
        <div id="pos-basket" ref={basketPanel} tabIndex={-1} aria-label="Basket and checkout" className={`${showBasket ? "flex" : "hidden"} min-h-0 flex-col xl:flex`}>
        {/*
          One occupant at a time. The cart and the checkout are the same column
          in two states, so the panel swaps in place and the page geometry does
          not move — which is the whole point of the fixed-height shell.
        */}
        {rightMode === 'checkout' ? (
          <POSCheckout
            checkoutSuccess={checkout.checkoutSuccess}
            isSubmitting={checkout.isSubmitting}
            checkoutError={checkout.checkoutError}
            posMode={posMode}
            isEditing={editingOrderId !== null}
            cart={cart}
            totals={totals}
            paymentMethod={checkout.paymentMethod}
            currencySymbol={activeCurrencySymbol}
            recovered={checkout.checkoutRecovered}
            onPaymentMethodChange={checkout.handlePaymentMethodChange}
            onConfirm={checkout.finalize}
            onBack={() => { setRightMode('cart'); checkout.resetCheckout(); }}
            onPrintReceipt={receipts.openReceiptModal}
            onNext={checkout.finishCheckout}
          />
        ) : (
          <POSCart
            cart={cart}
            designs={designs}
            posMode={posMode}
            editingOrderId={editingOrderId}
            customers={customers}
            customersLoading={customersLoading}
            customersError={customersError}
            onRefreshCustomers={refreshCustomers}
            customerId={customerId}
            customerName={customerName}
            customerPhone={customerPhone}
            customerEmail={customerEmail}
            allowDuplicateCustomer={allowDuplicateCustomer}
            onAllowDuplicateCustomerChange={setAllowDuplicateCustomer}
            orderNotes={orderNotes}
            dueDate={dueDate}
            vatRatePercent={vatRatePercent}
            totals={totals}
            currencySymbol={activeCurrencySymbol}
            onCustomerNameChange={basket.setCustomerName}
            onCustomerIdChange={basket.setCustomerId}
            onCustomerPhoneChange={basket.setCustomerPhone}
            onCustomerEmailChange={basket.setCustomerEmail}
            onOrderNotesChange={basket.setOrderNotes}
            onDueDateChange={basket.setDueDate}
            onVatRatePercentChange={basket.setVatRatePercent}
            onUpdateQty={basket.updateQty}
            onSetQty={basket.setQty}
            onSetLinePrice={basket.setLinePrice}
            onSetLineDiscount={basket.setLineDiscount}
            onSetQuantityDiscountEnabled={basket.setQuantityDiscountEnabled}
            onSetBuy12Get1Enabled={basket.setBuy12Get1Enabled}
            onSetLinePrintingCost={basket.setLinePrintingCost}
            onSetPrintType={basket.setPrintType}
            onAddCustomerSuppliedApparel={basket.addCustomerSuppliedApparel}
            onRemoveFromCart={basket.removeFromCart}
            onOpenDesignSelector={basket.openDesignSelector}
            onReset={() => setPendingConfirmation({ kind: 'reset-basket' })}
            onCheckout={handleCheckout}
            onCancelEdit={handleCancelEdit}
          />
        )}
        </div>
      </div>

      <div className="shrink-0 xl:hidden">
        <Button variant="primary" fullWidth aria-controls="pos-basket" aria-expanded={showBasket} onClick={() => setShowBasket(value => !value)}>{showBasket ? 'Back to catalog' : 'Review basket'} · {cart.reduce((sum, item) => sum + item.qty, 0)} {cart.reduce((sum, item) => sum + item.qty, 0) === 1 ? 'item' : 'items'} · {activeCurrencySymbol}{totals.total.toFixed(2)}</Button>
      </div>

      <POSDesignSelectorModal
        isOpen={basket.isDesignModalOpen}
        designs={designs}
        canManageDesigns={canManageDesigns}
        addDesign={addDesign}
        onSelect={basket.selectDesignForItem}
        onClose={basket.closeDesignSelector}
      />

      {/*
        Reads the frozen document, never live state: the cart is cleared the
        instant a sale completes, and a historical record has no live state to
        read at all. `onPrint` renames the tab first so the saved PDF is called
        after the receipt rather than after the application.

        `onNewOrder` is always offered here because every document this page can
        put on screen is the sale that just happened: `openHistoricalReceipt` —
        the only other way to stage one — is used by the Retail Sales list, not
        by the till.
      */}
      <ReceiptModal
        isOpen={receipts.isReceiptModalOpen}
        onClose={receipts.closeReceiptModal}
        document={receipts.receipt}
        onPrint={() => receipts.receipt && printDocument(receipts.receipt)}
        onNewOrder={receipts.closeReceiptModal}
      />

      {/*
        The void confirmation left with the list it belonged to. Reversing a sale
        is a decision about a RECORD, and the records are on the Orders page now —
        the till has no rows to tick and therefore nothing to confirm.
      */}
    </div>
  );
}
