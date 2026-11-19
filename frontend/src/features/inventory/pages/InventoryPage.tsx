import { useCallback, useEffect, useMemo, useState } from 'react';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import { DesignRepository } from '../../designs/components/DesignRepository';
import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { ImageGridSkeleton } from '../../../shared/components/feedback/ImageGridSkeleton';
import { TableSkeleton } from '../../../shared/components/feedback/TableSkeleton';
import { InventoryFormModal } from '../components/InventoryFormModal';
import { InventoryRestockModal } from '../components/InventoryRestockModal';
import { InventoryImageGrid } from '../components/InventoryImageGrid';
import { InventoryTable } from '../components/InventoryTable';
import { matchesInventorySearch } from '../hooks/useFilteredInventory';
import { useTableSearch } from '../../../shared/hooks/useTableSearch';
import { TableSearchStatus } from '../../../shared/components/feedback/TableSearchStatus';
import { useAuthStore } from '../../../app/stores/useAuthStore';
import { useInventory } from '../../../app/stores/useInventoryStore';
import { useUrlFilter } from '../../../shared/hooks/useUrlFilter';
import { usePersistentView } from '../../../shared/hooks/usePersistentView';
import { useRefocusOnChange } from '../../../shared/hooks/useRefocusOnChange';
import { useRowSelection } from '../../../shared/hooks/useRowSelection';
import { DeleteConfirmModal, Pagination } from '../../../shared/components/ui';
import type { ViewShape } from '../../../shared/components/ui';
import { ApiError } from '../../../shared/api/errors';
import type { CreateInventoryItem, InventoryItem } from '../types';
import { useAuth } from '../../../app/stores/useAuthStore';
import { useBranches } from '../../../shared/hooks/useBranches';
import { BranchScopeBar } from '../../../shared/components/BranchScopeBar';
import { Modal, Button, Input, Label } from '../../../shared/components/ui';
import { inventoryApi, type InventoryCategory, type UnitOfMeasure } from '../api/inventoryApi';
import { showErrorToast, showSuccessToast } from '../../../shared/lib/toast';

/**
 * Which shape the stock list is drawn in.
 *
 * `list` is the table this screen has always had, `image` is the gallery. Only
 * the stock surface is switchable here — the design repo's own view is chosen on
 * its screen (P4), so this param says nothing about it.
 */
const DEFAULT_STOCK_VIEW: ViewShape = 'list';

export default function Inventory() {
  const canManageStock = useAuthStore(state => state.permissions.includes('inventory.manage'));
  const canManageDesigns = useAuthStore(state => state.permissions.includes('designs.manage'));
  const { currentUser } = useAuth();
  const isHeadOffice = currentUser?.canViewAllBranches === true;
  const { branches } = useBranches();
  const [restockingItem, setRestockingItem] = useState<InventoryItem | null>(null);
  const { items, total, page, limit, isLoading, error, refresh, goToPage, addItem, updateItem, deleteItem, restockItem, setFilters } = useInventory();
  /*
   * Which SURFACE is showing — the stock list or the design repository. In the
   * URL for the same reason the view is: without it, a refresh drops you back
   * on the stock list and a shared `?designView=list` link opens the wrong
   * screen entirely, because each surface's own view param is meaningless
   * unless the surface that reads it is also the one on screen.
   *
   * `inventory` is the default and clears the param, so `/inventory` stays clean.
   */
  const [surfaceParam, setSurfaceParam] = useUrlFilter('surface', 'inventory');
  const [branchParam, setBranchParam] = useUrlFilter('branch', '');
  const branchScope = branchParam || undefined;
  const showBranchColumn = branchScope === 'all';
  const readOnly = !canManageStock || (!isHeadOffice && (branchScope === 'all' || Boolean(branchScope && currentUser?.branchId && branchScope !== currentUser.branchId)));
  const viewMode: 'inventory' | 'designs' = surfaceParam === 'designs' ? 'designs' : 'inventory';
  const scopeBar = isHeadOffice
    ? <BranchScopeBar value={branchScope} onChange={(next) => setBranchParam(next ?? '')} branches={branches} ownBranchId={currentUser?.branchId ?? null} />
    : null;
  const [searchTerm, setSearchTerm] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [isReadOnlyPreview, setIsReadOnlyPreview] = useState(false);
  const [itemsToDelete, setItemsToDelete] = useState<InventoryItem[]>([]);
  const [isDeleting, setIsDeleting] = useState(false);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [isUomModalOpen, setIsUomModalOpen] = useState(false);
  const [newUomName, setNewUomName] = useState('');
  const [createdUom, setCreatedUom] = useState<UnitOfMeasure | null>(null);
  const [isCreatingUom, setIsCreatingUom] = useState(false);
  const [uomCreateError, setUomCreateError] = useState<string | null>(null);
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [createdCategory, setCreatedCategory] = useState<InventoryCategory | null>(null);
  const [isCreatingCategory, setIsCreatingCategory] = useState(false);
  const [categoryCreateError, setCategoryCreateError] = useState<string | null>(null);

  /*
   * The chosen view lives in the URL (D3), so a refresh keeps it, Back returns
   * to the previous one, and a link can say which shape it opens in. The default
   * is `list`, and picking it CLEARS the param rather than storing `?view=list`
   * — `useUrlFilter` deletes on its clear value, so the common case stays a
   * clean `/inventory` exactly as it does for the low-stock filter below.
   *
   * An unrecognised value falls back to the default instead of rendering an
   * empty screen: `?view=gallery` from a stale bookmark should show the table,
   * not nothing.
   */
  // The clear value IS the default, so choosing the default removes the param
  // rather than storing `?stockView=list`. `useUrlFilter` deletes on its clear
  // value, so the two must be the same string or the URL collects noise.
  const [stockView, setStockViewParam] = usePersistentView('stockView', 'stock', DEFAULT_STOCK_VIEW, ['list', 'image'] as const);

  // Switching shape unmounts the toolbar that held the picker, so focus is
  // restored to the rebuilt one. See the hook for why it cannot live in the
  // dropdown itself.
  useRefocusOnChange('button[aria-label="Stock view"]', stockView);

  // The URL is the one source of truth for the low-stock filter. `lowStock=1`
  // is the key the server understands; clearing deletes the param.
  const [lowStockParam, setLowStockParam] = useUrlFilter('lowStock', '');
  const lowStockOnly = lowStockParam === '1';
  /*
   * Keep the server-side filter in step with the URL. Keyed on `lowStockOnly`
   * (derived from the URL), so it fires once on arrival and once per real URL
   * change — never on every render. `setFilters` has no equality guard, so
   * calling it from a render loop would refetch the list in a storm; this does not.
   */
  useEffect(() => {
    setFilters({ ...(lowStockOnly ? { lowStock: 1 as const } : {}), ...(branchScope ? { branch: branchScope } : {}) });
  }, [lowStockOnly, branchScope, setFilters]);

  const loadSearchPage = useCallback(
    (query: { page: number; limit: number }) => inventoryApi.list({ ...query, lowStock: lowStockOnly ? 1 : undefined, branch: branchScope }),
    [lowStockOnly, branchScope],
  );
  const searchResults = useTableSearch({
    query: viewMode === 'inventory' ? searchTerm : '', rows: items, total, page, limit, goToPage, load: loadSearchPage, matches: matchesInventorySearch,
  });
  const filteredItems = searchResults.rows;

  /*
   * Tick state lives on the page. The rows on offer are the filtered ones, so a
   * row hidden by the search box or by the low-stock filter cannot be deleted by
   * accident — see `useRowSelection` for why that intersection is the point.
   */
  const selection = useRowSelection(useMemo(() => filteredItems.map((item) => item.id), [filteredItems]));

  const handleOpenModal = (item?: InventoryItem) => {
    if (readOnly) return;
    setEditingItem(item ?? null);
    setIsModalOpen(true);
  };

  const handleOpenItem = (item: InventoryItem) => {
    const canEditItem = canManageStock && (isHeadOffice || item.branchId === currentUser?.branchId);
    if (!canEditItem) {
      setEditingItem(item);
      setIsReadOnlyPreview(true);
      setIsModalOpen(true);
      return;
    }
    setRestockingItem(item);
  };

  const handleRestock = async (item: InventoryItem, quantity: number, reason: string) => {
    await restockItem(item.id, quantity, reason, item.branchId);
    showSuccessToast(`${item.name} restocked (+${quantity} ${item.uom})`);
    setRestockingItem(null);
  };

  const handleEditFullForm = (item: InventoryItem) => {
    setRestockingItem(null);
    setEditingItem(item);
    setIsReadOnlyPreview(false);
    setIsModalOpen(true);
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setEditingItem(null);
    setIsReadOnlyPreview(false);
  };

  const handleSubmit = async (formData: CreateInventoryItem) => {
    setMutationError(null);
    try {
      if (editingItem) {
        await updateItem(editingItem.id, formData, editingItem.branchId);
        showSuccessToast('Inventory item updated');
      } else {
        // A single selected branch is the create target. In the combined view,
        // new stock goes to the admin's assigned branch; existing rows retain
        // their own branch for every edit and stock movement.
        const createBranch = branchScope && branchScope !== 'all' ? branchScope : currentUser?.branchId ?? undefined;
        const created = await addItem(formData, createBranch);
        showSuccessToast(`Inventory item ${created.sku} created`);
      }
      handleCloseModal();
    } catch (error: unknown) {
      setMutationError(error instanceof ApiError ? error.message : 'The inventory item could not be saved.');
    }
  };

  const handleCreateUom = async (event: React.FormEvent) => {
    event.preventDefault(); setIsCreatingUom(true); setUomCreateError(null);
    try {
      const created = await inventoryApi.createUom(newUomName);
      showSuccessToast('Unit of measure created');
      setCreatedUom(created);
      setNewUomName(''); setIsUomModalOpen(false);
    }
    catch (error: unknown) { setUomCreateError(error instanceof ApiError ? error.message : 'The UOM could not be created.'); }
    finally { setIsCreatingUom(false); }
  };

  const handleCreateCategory = async (event: React.FormEvent) => {
    event.preventDefault(); setIsCreatingCategory(true); setCategoryCreateError(null);
    try {
      const created = await inventoryApi.createCategory(newCategoryName);
      showSuccessToast('Inventory category created');
      setCreatedCategory(created);
      setNewCategoryName(''); setIsCategoryModalOpen(false);
    }
    catch (error: unknown) { setCategoryCreateError(error instanceof ApiError ? error.message : 'The category could not be created.'); }
    finally { setIsCreatingCategory(false); }
  };

  const handleDeleteSelected = () => {
    if (readOnly) return;
    const targets = filteredItems.filter((item) => selection.selectedIds.has(item.id));
    if (targets.length === 0) return;
    setItemsToDelete(targets);
    setIsDeleteModalOpen(true);
  };

  const confirmDelete = async () => {
    if (itemsToDelete.length === 0 || isDeleting) return;
    const targets = itemsToDelete;
    setMutationError(null);
    setIsDeleting(true);
    /*
     * One row at a time: `deleteItem` is a single-row endpoint, and a bulk route
     * would be a backend change this screen does not need. Whatever fails is
     * reported by SKU rather than by count — the rows that did delete have
     * already left the list, so their ticks go with them and the rest can simply
     * be retried.
     */
    const failed: string[] = [];
    let deleted = 0;
    try {
      for (const item of targets) {
        try {
          await deleteItem(item.id, item.branchId);
          deleted += 1;
        } catch {
          failed.push(item.sku);
        }
      }
    } finally {
      // A throw between here and the close below would otherwise leave Confirm
      // spinning on a dialog that never goes away.
      setIsDeleting(false);
    }
    setIsDeleteModalOpen(false);
    setItemsToDelete([]);
    selection.clear();

    if (deleted > 0) {
      showSuccessToast(deleted === 1 ? 'Inventory item deleted' : `${deleted} inventory items deleted`);
    }

    if (failed.length > 0) {
      showErrorToast(`${failed.length} of ${targets.length} stock items could not be deleted. See the page message for affected SKUs.`);
      setMutationError(`${failed.length} of ${targets.length} stock items could not be deleted: ${failed.join(', ')}.`);
    }
  };

  /*
   * Built once and handed to whichever view is showing. Both render it inside
   * their own card footer, so the band sits in the same place in either shape.
   */
  const pager = searchResults.total > limit
    ? <Pagination page={searchResults.page} limit={limit} total={searchResults.total} onPageChange={searchResults.goToPage} />
    : undefined;

  /*
   * The loading placeholder matches the shape the user is about to get, so
   * `?stockView=image` does not flash a table before the gallery arrives. Both
   * fill the same reserved height, so the swap does not jump the page.
   */
  /*
   * The loading and error guards belong to the SURFACE they guard.
   *
   * `isLoading` and `error` are the *inventory* store's, and this used to
   * return them for both surfaces — so refreshing the design repository drew
   * eight rows of table skeleton over a screen about to become a grid of
   * pictures, and an inventory error blanked the repository that had caused it.
   * `DesignRepository` owns its own store, its own skeleton (measured to its
   * card's 313px) and its own error state, and is left to draw them.
   */
  if (viewMode === 'inventory') {
    if (isLoading && items.length === 0) {
      return (
        <div className="space-y-5">
          {scopeBar}
          {stockView === 'image'
            ? <ImageGridSkeleton label="stock items" className="min-h-64" />
            : <TableSkeleton columns={5 + (showBranchColumn ? 1 : 0)} className="min-h-64" />}
        </div>
      );
    }
    if (error && items.length === 0) return (
      <div className="space-y-5">
        {scopeBar}
        <ErrorState message={error} onRetry={refresh} className="min-h-64" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {scopeBar}
      {error && items.length > 0 && (
        <InlineAlert message={`${error} Showing the last loaded stock.`} />
      )}
      <TableSearchStatus {...searchResults} />
      {mutationError && (
        <InlineAlert message={mutationError} onDismiss={() => setMutationError(null)} />
      )}
      {/*
        The Stocks/Designs switch is no longer a row above both surfaces — it
        is the top row of each surface's own toolbar, above the search /
        refresh / delete / add row, because the switch decides which surface is
        on screen. Both surfaces render the same control, so neither is a dead
        end: the page's own controls are now only the dialogs and the alerts.
      */}
      {viewMode === 'inventory' ? (
        <div className="space-y-4">
          {/*
            The low-stock filter is no longer a pill button in a row above the
            card — it is the dropdown in the table's toolbar, in the same region
            as the search box and Refresh (the Audit Log's control). Both shapes
            are handed the same filter props below, so switching views cannot
            silently drop it.
          */}

          {/*
            The footer is handed over only when there is more than one page: the
            band belongs to the pager, so passing an empty one would leave a stray
            strip under the last row.

            Both shapes are handed the SAME props — the same filtered items, the
            same search term, the same `selection` object and the same pager — so
            switching views cannot silently drop a filter, reset a tick, or
            change which page is showing. The only thing that differs is the
            component, which is the whole point of the pair.
          */}
          {stockView === 'image' ? (
            <InventoryImageGrid
              items={filteredItems}
              surface={viewMode}
              onSurfaceChange={setSurfaceParam}
              searchTerm={searchTerm}
              onSearchTermChange={setSearchTerm}
              lowStockOnly={lowStockOnly}
              onLowStockOnlyChange={(next) => setLowStockParam(next ? '1' : '')}
              onRefresh={refresh}
              isRefreshing={isLoading || searchResults.isSearching}
              readOnly={readOnly}
              onAddItem={() => handleOpenModal()}
              onOpenItem={handleOpenItem}
              onDeleteSelected={handleDeleteSelected}
              selection={selection}
              view={stockView}
              onViewChange={setStockViewParam}
              footer={pager}
            />
          ) : (
            <InventoryTable
              items={filteredItems}
              surface={viewMode}
              onSurfaceChange={setSurfaceParam}
              searchTerm={searchTerm}
              onSearchTermChange={setSearchTerm}
              lowStockOnly={lowStockOnly}
              onLowStockOnlyChange={(next) => setLowStockParam(next ? '1' : '')}
              onRefresh={refresh}
              isRefreshing={isLoading || searchResults.isSearching}
              readOnly={readOnly}
              showBranch={showBranchColumn}
              onAddItem={() => handleOpenModal()}
              onOpenItem={handleOpenItem}
              onDeleteSelected={handleDeleteSelected}
              selection={selection}
              view={stockView}
              onViewChange={setStockViewParam}
              footer={pager}
            />
          )}
        </div>
      ) : (
        <DesignRepository surface={viewMode} onSurfaceChange={setSurfaceParam} branchScope={branchScope} readOnly={branchScope === 'all' || !canManageDesigns} />
      )}

      <InventoryFormModal
        isOpen={isModalOpen}
        readOnly={isReadOnlyPreview || !canManageStock || Boolean(editingItem && !isHeadOffice && editingItem.branchId !== currentUser?.branchId)}
        editingItem={editingItem}
        mutationError={mutationError}
        onClose={handleCloseModal}
        onSubmit={handleSubmit}
        newlyCreatedUom={createdUom}
        onOpenCreateUom={() => {
          setNewUomName(''); setIsUomModalOpen(true);
        }}
        newlyCreatedCategory={createdCategory}
        onOpenCreateCategory={() => {
          setNewCategoryName(''); setCategoryCreateError(null); setIsCategoryModalOpen(true);
        }}
      />

      <Modal isOpen={!readOnly && isUomModalOpen} onClose={() => { if (!isCreatingUom) setIsUomModalOpen(false); }} dismissible={!isCreatingUom} title="New UOM" maxWidth="max-w-[575px]" footer={<><Button type="button" variant="secondary" onClick={() => setIsUomModalOpen(false)} disabled={isCreatingUom}>Cancel</Button><Button type="submit" form="inventory-create-uom-form" variant="primary" isLoading={isCreatingUom}>Save</Button></>}>
        <form id="inventory-create-uom-form" onSubmit={handleCreateUom} className="space-y-3"><div className="space-y-1.5"><Label htmlFor="inventory-new-uom" required>UOM Name</Label><Input id="inventory-new-uom" data-autofocus required maxLength={32} value={newUomName} onChange={(event) => setNewUomName(event.target.value)} /><p className="text-2xs text-ink-gray-6">Use up to 32 characters. Names are unique regardless of capitalization.</p></div>{uomCreateError && <InlineAlert message={uomCreateError} />}</form>
      </Modal>

      <Modal isOpen={!readOnly && isCategoryModalOpen} onClose={() => { if (!isCreatingCategory) setIsCategoryModalOpen(false); }} dismissible={!isCreatingCategory} title="New Category" maxWidth="max-w-[575px]" footer={<><Button type="button" variant="secondary" onClick={() => setIsCategoryModalOpen(false)} disabled={isCreatingCategory}>Cancel</Button><Button type="submit" form="inventory-create-category-form" variant="primary" isLoading={isCreatingCategory}>Save</Button></>}>
        <form id="inventory-create-category-form" onSubmit={handleCreateCategory} className="space-y-3"><div className="space-y-1.5"><Label htmlFor="inventory-new-category" required>Category Name</Label><Input id="inventory-new-category" data-autofocus required maxLength={64} value={newCategoryName} onChange={(event) => setNewCategoryName(event.target.value)} /><p className="text-2xs text-ink-gray-6">Use up to 64 characters. Names are unique regardless of capitalization.</p></div>{categoryCreateError && <InlineAlert message={categoryCreateError} />}</form>
      </Modal>

      <InventoryRestockModal
        item={restockingItem}
        readOnly={!canManageStock || Boolean(restockingItem && !isHeadOffice && restockingItem.branchId !== currentUser?.branchId)}
        branchName={branches.find((branch) => branch.id === restockingItem?.branchId)?.name}
        isBusy={false}
        error={null}
        onClose={() => setRestockingItem(null)}
        onEditFullForm={handleEditFullForm}
        onRestock={handleRestock}
      />

      <DeleteConfirmModal
        isOpen={!readOnly && isDeleteModalOpen}
        itemLabels={itemsToDelete.map((item) => item.name)}
        isBusy={isDeleting}
        onClose={() => { setIsDeleteModalOpen(false); setItemsToDelete([]); }}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
