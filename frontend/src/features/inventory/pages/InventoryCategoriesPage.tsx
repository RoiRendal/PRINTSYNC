import { useEffect, useMemo, useState } from 'react';
import { inventoryApi, type InventoryCategory } from '../api/inventoryApi';
import {
  Button,
  Card,
  CardHeader,
  Checkbox,
  DeleteConfirmModal,
  Input,
  Label,
  Modal,
  SearchInput,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  TableSelectCell,
  TableSelectHead,
} from '../../../shared/components/ui';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { EmptyState } from '../../../shared/components/feedback/EmptyState';
import { TableSkeleton } from '../../../shared/components/feedback/TableSkeleton';
import { useAuthStore } from '../../../app/stores/useAuthStore';
import { useRowSelection } from '../../../shared/hooks/useRowSelection';
import { formatSelectedCount } from '../../../shared/lib/selectionLabels';
import { describeApiError } from '../../../shared/api/errors';
import { Plus, RefreshCw, Trash2 } from '../../../shared/components/ui/icons';
import { TOOLBAR_ROW_CLASS, TOOLBAR_SEARCH_WIDTH_CLASS } from '../../../shared/lib/toolbar';
import { showSuccessToast } from '../../../shared/lib/toast';

export default function InventoryCategoriesPage() {
  const canManage = useAuthStore((state) => state.permissions.includes('inventory.manage'));
  const [categories, setCategories] = useState<InventoryCategory[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isOpen, setIsOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<InventoryCategory | null>(null);
  const [name, setName] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteTargets, setDeleteTargets] = useState<InventoryCategory[]>([]);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const load = async () => {
    setIsLoading(true);
    try {
      setCategories(await inventoryApi.listCategories());
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Categories could not be loaded.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const filteredCategories = useMemo(() => {
    const search = query.trim().toLocaleLowerCase();
    return search ? categories.filter((category) => category.name.toLocaleLowerCase().includes(search)) : categories;
  }, [query, categories]);

  const selection = useRowSelection(useMemo(
    () => canManage ? filteredCategories.map((category) => category.id) : [],
    [canManage, filteredCategories],
  ));

  const openCreate = () => {
    setEditingCategory(null);
    setName('');
    setFormError(null);
    setIsOpen(true);
  };

  const openEdit = (category: InventoryCategory) => {
    if (!canManage) return;
    setEditingCategory(category);
    setName(category.name);
    setFormError(null);
    setIsOpen(true);
  };

  const closeForm = () => {
    if (isSaving) return;
    setIsOpen(false);
    setEditingCategory(null);
    setName('');
    setFormError(null);
  };

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsSaving(true);
    setFormError(null);
    try {
      if (editingCategory) {
        const updated = await inventoryApi.updateCategory(editingCategory.id, { name: name.trim() });
        setCategories((current) => current.map((category) => category.id === updated.id ? updated : category).sort((a, b) => a.name.localeCompare(b.name)));
        showSuccessToast('Inventory category renamed');
      } else {
        const created = await inventoryApi.createCategory(name.trim());
        setCategories((current) => [...current, created].sort((a, b) => a.name.localeCompare(b.name)));
        showSuccessToast('Inventory category created');
      }
      setIsOpen(false);
      setEditingCategory(null);
      setName('');
    } catch (cause) {
      setFormError(describeApiError(cause, editingCategory ? 'The category could not be renamed.' : 'The category could not be created.'));
    } finally {
      setIsSaving(false);
    }
  };

  const openDeleteSelected = () => {
    const targets = filteredCategories.filter((category) => selection.selectedIds.has(category.id));
    if (targets.length === 0) return;
    setDeleteTargets(targets);
    setDeleteError(null);
  };

  const closeDelete = () => {
    if (isDeleting) return;
    selection.clear();
    setDeleteTargets([]);
    setDeleteError(null);
  };

  const deleteSelected = async () => {
    if (deleteTargets.length === 0) return;
    const targets = deleteTargets;
    const failures: Array<{ category: InventoryCategory; error: unknown }> = [];
    const removedIds = new Set<string>();
    setIsDeleting(true);
    setDeleteError(null);

    for (const category of targets) {
      try {
        await inventoryApi.removeCategory(category.id);
        removedIds.add(category.id);
      } catch (cause) {
        failures.push({ category, error: cause });
      }
    }

    if (removedIds.size > 0) {
      setCategories((current) => current.filter((category) => !removedIds.has(category.id)));
    }
    setIsDeleting(false);

    if (failures.length === 0) {
      selection.clear();
      setDeleteTargets([]);
      setDeleteError(null);
      showSuccessToast(targets.length === 1 ? 'Inventory category deleted' : `${targets.length} inventory categories deleted`);
      return;
    }
    if (removedIds.size > 0) showSuccessToast(`${removedIds.size} inventory categories deleted`);

    setDeleteTargets(failures.map(({ category }) => category));
    setDeleteError(failures.length === 1
      ? describeApiError(failures[0].error, 'The category could not be deleted.')
      : `${failures.length} of ${targets.length} categories could not be deleted: ${failures.map(({ category }) => category.name).join(', ')}. Other selected categories were deleted.`);
  };

  return <div className="space-y-4">
    {error && categories.length > 0 && <InlineAlert message={error} />}
    <Card padding="none" className="overflow-hidden">
      <CardHeader className="mb-0 flex-col gap-3 border-b p-4 md:flex-row md:items-center md:justify-end">
        <div className={TOOLBAR_ROW_CLASS}>
          <SearchInput
            aria-label="Search inventory categories"
            placeholder="Search categories..."
            className={`${TOOLBAR_SEARCH_WIDTH_CLASS} max-sm:h-11`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Button type="button" variant="secondary" size="icon" aria-label="Refresh" title="Refresh" onClick={() => void load()} disabled={isLoading || isDeleting} className="shrink-0 max-sm:h-11 max-sm:w-11">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          {canManage && <Button
            type="button"
            variant="secondary"
            size="icon"
            disabled={selection.count === 0 || isDeleting}
            onClick={openDeleteSelected}
            aria-label={selection.count > 0 ? `Delete ${selection.count} selected categor${selection.count === 1 ? 'y' : 'ies'}` : 'Delete selected categories'}
            title={selection.count === 0 ? 'Tick the rows you want to delete first.' : `Delete ${selection.count} selected categor${selection.count === 1 ? 'y' : 'ies'}`}
            className="shrink-0 max-sm:h-11 max-sm:w-11"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>}
          {canManage && <Button type="button" variant="primary" size="icon" onClick={openCreate} aria-label="Add category" title="Add category" className="shrink-0 max-sm:h-11 max-sm:w-11">
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>}
        </div>
      </CardHeader>

      {isLoading && categories.length === 0 ? (
        <TableSkeleton columns={1} rows={6} select />
      ) : error && categories.length === 0 ? (
        <ErrorState message={error} onRetry={() => void load()} className="min-h-56 px-4" />
      ) : categories.length === 0 ? (
        <EmptyState title="No categories yet" message="Add a category to make it available when setting up inventory items." action={canManage ? <Button type="button" variant="secondary" onClick={openCreate}>Add category</Button> : undefined} className="min-h-56 px-4" />
      ) : filteredCategories.length === 0 ? (
        <EmptyState title="No matching categories" message={`No categories match “${query.trim()}”.`} action={<Button type="button" variant="secondary" onClick={() => setQuery('')}>Clear search</Button>} className="min-h-56 px-4" />
      ) : (
        <TableContainer className="rounded-none border-0">
          <Table aria-label="Inventory categories" compact>
            <colgroup><col style={{ width: '44px' }} /><col /></colgroup>
            <TableHeader><TableRow className="hover:bg-transparent">
              <TableSelectHead>
                <Checkbox checked={selection.allSelected} indeterminate={selection.isIndeterminate} disabled={!canManage || filteredCategories.length === 0 || isDeleting} onChange={selection.toggleAll} aria-label="Select all categories shown" />
              </TableSelectHead>
              {selection.count === 0
                ? <TableHead>Category Name</TableHead>
                : <TableHead colSpan={1} className="!font-medium">{formatSelectedCount(selection.count)}</TableHead>}
            </TableRow></TableHeader>
            <TableBody>
              {filteredCategories.map((category) => <TableRow
                key={category.id}
                className={canManage ? 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-outline-gray-5)]' : undefined}
                tabIndex={canManage ? 0 : undefined}
                onClick={() => openEdit(category)}
                onKeyDown={(event) => {
                  if (!canManage || event.target !== event.currentTarget) return;
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    openEdit(category);
                  }
                }}
              >
                <TableSelectCell onClick={(event) => event.stopPropagation()}>
                  <Checkbox checked={selection.has(category.id)} disabled={!canManage || isDeleting} onChange={() => selection.toggle(category.id)} aria-label={`Select category ${category.name}`} />
                </TableSelectCell>
                <TableCell className="font-medium" recordLabel="Category Name" recordPrimary title={`Category Name: ${category.name}`}>
                  {category.name}
                </TableCell>
              </TableRow>)}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Card>

    <Modal
      isOpen={isOpen}
      onClose={closeForm}
      dismissible={!isSaving}
      title={editingCategory ? 'Edit Category' : 'New Category'}
      maxWidth="max-w-[575px]"
      footer={<>
        <Button type="button" variant="secondary" onClick={closeForm} disabled={isSaving}>Cancel</Button>
        <Button type="submit" form="inventory-category-form" variant="primary" isLoading={isSaving}>{editingCategory ? 'Save changes' : 'Save'}</Button>
      </>}
    >
      <form id="inventory-category-form" onSubmit={save} className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="inventory-category-name" required>Category Name</Label>
          <Input id="inventory-category-name" data-autofocus required maxLength={64} value={name} onChange={(event) => setName(event.target.value)} />
          <p className="text-2xs text-ink-gray-6">Use up to 64 characters. Names are unique regardless of capitalization.</p>
        </div>
        {formError && <InlineAlert message={formError} />}
      </form>
    </Modal>

    <DeleteConfirmModal
      isOpen={deleteTargets.length > 0}
      itemLabels={deleteTargets.map((category) => category.name)}
      onClose={closeDelete}
      onConfirm={() => void deleteSelected()}
      isBusy={isDeleting}
      title="Delete categories"
      note="Categories assigned to inventory items cannot be deleted. Change those items to another category first. Deletion cannot be undone."
    >
      {deleteError && <InlineAlert message={deleteError} />}
    </DeleteConfirmModal>
  </div>;
}
