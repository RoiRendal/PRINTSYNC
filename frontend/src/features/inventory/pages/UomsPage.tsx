import { useEffect, useMemo, useState } from 'react';
import { inventoryApi, type UnitOfMeasure } from '../api/inventoryApi';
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

export default function UomsPage() {
  const canManage = useAuthStore((state) => state.permissions.includes('inventory.manage'));
  const [units, setUnits] = useState<UnitOfMeasure[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isOpen, setIsOpen] = useState(false);
  const [editingUnit, setEditingUnit] = useState<UnitOfMeasure | null>(null);
  const [name, setName] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteTargets, setDeleteTargets] = useState<UnitOfMeasure[]>([]);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const load = async () => {
    setIsLoading(true);
    try {
      setUnits(await inventoryApi.listUoms());
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Units could not be loaded.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const filteredUnits = useMemo(() => {
    const search = query.trim().toLocaleLowerCase();
    return search ? units.filter((unit) => unit.name.toLocaleLowerCase().includes(search)) : units;
  }, [query, units]);

  const selection = useRowSelection(useMemo(
    () => canManage ? filteredUnits.map((unit) => unit.id) : [],
    [canManage, filteredUnits],
  ));

  const openCreate = () => {
    setEditingUnit(null);
    setName('');
    setFormError(null);
    setIsOpen(true);
  };

  const openEdit = (unit: UnitOfMeasure) => {
    if (!canManage) return;
    setEditingUnit(unit);
    setName(unit.name);
    setFormError(null);
    setIsOpen(true);
  };

  const closeForm = () => {
    if (isSaving) return;
    setIsOpen(false);
    setEditingUnit(null);
    setName('');
    setFormError(null);
  };

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsSaving(true);
    setFormError(null);
    try {
      if (editingUnit) {
        const updated = await inventoryApi.updateUom(editingUnit.id, { name: name.trim() });
        setUnits((current) => current.map((unit) => unit.id === updated.id ? updated : unit).sort((a, b) => a.name.localeCompare(b.name)));
        showSuccessToast('Unit of measure renamed');
      } else {
        const created = await inventoryApi.createUom(name.trim());
        setUnits((current) => [...current, created].sort((a, b) => a.name.localeCompare(b.name)));
        showSuccessToast('Unit of measure created');
      }
      setIsOpen(false);
      setEditingUnit(null);
      setName('');
    } catch (cause) {
      setFormError(describeApiError(cause, editingUnit ? 'The unit could not be renamed.' : 'The unit could not be created.'));
    } finally {
      setIsSaving(false);
    }
  };

  const openDeleteSelected = () => {
    const targets = filteredUnits.filter((unit) => selection.selectedIds.has(unit.id));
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
    const failures: Array<{ unit: UnitOfMeasure; error: unknown }> = [];
    const removedIds = new Set<string>();
    setIsDeleting(true);
    setDeleteError(null);

    // A unit in use can be refused independently. Continue so unused selected
    // units still delete, and retain only refused rows for a safe retry.
    for (const unit of targets) {
      try {
        await inventoryApi.removeUom(unit.id);
        removedIds.add(unit.id);
      } catch (cause) {
        failures.push({ unit, error: cause });
      }
    }

    if (removedIds.size > 0) {
      setUnits((current) => current.filter((unit) => !removedIds.has(unit.id)));
    }
    setIsDeleting(false);

    if (failures.length === 0) {
      selection.clear();
      setDeleteTargets([]);
      setDeleteError(null);
      showSuccessToast(targets.length === 1 ? 'Unit of measure deleted' : `${targets.length} units of measure deleted`);
      return;
    }
    if (removedIds.size > 0) {
      showSuccessToast(`${removedIds.size} units of measure deleted`);
    }

    setDeleteTargets(failures.map(({ unit }) => unit));
    setDeleteError(failures.length === 1
      ? describeApiError(failures[0].error, 'The unit could not be deleted.')
      : `${failures.length} of ${targets.length} units could not be deleted: ${failures.map(({ unit }) => unit.name).join(', ')}. Other selected units were deleted.`);
  };

  return <div className="space-y-4">
    {error && units.length > 0 && <InlineAlert message={error} />}
    <Card padding="none" className="overflow-hidden">
      <CardHeader className="mb-0 flex-col gap-3 border-b p-4 md:flex-row md:items-center md:justify-end">
        <div className={TOOLBAR_ROW_CLASS}>
          <SearchInput
            aria-label="Search units of measure"
            placeholder="Search UOMs..."
            className={`${TOOLBAR_SEARCH_WIDTH_CLASS} max-sm:h-11`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Button
            type="button"
            variant="secondary"
            size="icon"
            aria-label="Refresh"
            title="Refresh"
            onClick={() => void load()}
            disabled={isLoading || isDeleting}
            className="shrink-0 max-sm:h-11 max-sm:w-11"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          {canManage && <Button
            type="button"
            variant="secondary"
            size="icon"
            disabled={selection.count === 0 || isDeleting}
            onClick={openDeleteSelected}
            aria-label={selection.count > 0 ? `Delete ${selection.count} selected UOM${selection.count === 1 ? '' : 's'}` : 'Delete selected UOMs'}
            title={selection.count === 0 ? 'Tick the rows you want to delete first.' : `Delete ${selection.count} selected unit${selection.count === 1 ? '' : 's'}`}
            className="shrink-0 max-sm:h-11 max-sm:w-11"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>}
          {canManage && <Button
            type="button"
            variant="primary"
            size="icon"
            onClick={openCreate}
            aria-label="Add UOM"
            title="Add UOM"
            className="shrink-0 max-sm:h-11 max-sm:w-11"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>}
        </div>
      </CardHeader>

      {isLoading && units.length === 0 ? (
        <TableSkeleton columns={1} rows={6} select />
      ) : error && units.length === 0 ? (
        <ErrorState message={error} onRetry={() => void load()} className="min-h-56 px-4" />
      ) : units.length === 0 ? (
        <EmptyState
          title="No units of measure yet"
          message="Add a unit to make it available when setting up inventory items."
          action={canManage ? <Button type="button" variant="secondary" onClick={openCreate}>Add UOM</Button> : undefined}
          className="min-h-56 px-4"
        />
      ) : filteredUnits.length === 0 ? (
        <EmptyState
          title="No matching units"
          message={`No UOMs match “${query.trim()}”.`}
          action={<Button type="button" variant="secondary" onClick={() => setQuery('')}>Clear search</Button>}
          className="min-h-56 px-4"
        />
      ) : (
        <TableContainer className="rounded-none border-0">
          <Table aria-label="Units of measure" compact>
            <colgroup>
              <col style={{ width: '44px' }} />
              <col />
            </colgroup>
            <TableHeader><TableRow className="hover:bg-transparent">
              <TableSelectHead>
                <Checkbox
                  checked={selection.allSelected}
                  indeterminate={selection.isIndeterminate}
                  disabled={!canManage || filteredUnits.length === 0 || isDeleting}
                  onChange={selection.toggleAll}
                  aria-label="Select all UOMs shown"
                />
              </TableSelectHead>
              {selection.count === 0
                ? <TableHead>UOM Name</TableHead>
                : <TableHead colSpan={1} className="!font-medium">{formatSelectedCount(selection.count)}</TableHead>}
            </TableRow></TableHeader>
            <TableBody>
              {filteredUnits.map((unit) => <TableRow
                key={unit.id}
                className={canManage ? 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-outline-gray-5)]' : undefined}
                tabIndex={canManage ? 0 : undefined}
                onClick={() => openEdit(unit)}
                onKeyDown={(event) => {
                  if (!canManage || event.target !== event.currentTarget) return;
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    openEdit(unit);
                  }
                }}
              >
                <TableSelectCell onClick={(event) => event.stopPropagation()}>
                  <Checkbox
                    checked={selection.has(unit.id)}
                    disabled={!canManage || isDeleting}
                    onChange={() => selection.toggle(unit.id)}
                    aria-label={`Select UOM ${unit.name}`}
                  />
                </TableSelectCell>
                <TableCell className="font-medium" recordLabel="UOM Name" recordPrimary title={`UOM Name: ${unit.name}`}>
                  {unit.name}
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
      title={editingUnit ? 'Edit UOM' : 'New UOM'}
      maxWidth="max-w-[575px]"
      footer={<>
        <Button type="button" variant="secondary" onClick={closeForm} disabled={isSaving}>Cancel</Button>
        <Button type="submit" form="uom-form" variant="primary" isLoading={isSaving}>{editingUnit ? 'Save changes' : 'Save'}</Button>
      </>}
    >
      <form id="uom-form" onSubmit={save} className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="uom-name" required>UOM Name</Label>
          <Input id="uom-name" data-autofocus required maxLength={32} value={name} onChange={(event) => setName(event.target.value)} />
          <p className="text-2xs text-ink-gray-6">Use up to 32 characters. Names are unique regardless of capitalization.</p>
        </div>
        {formError && <InlineAlert message={formError} />}
      </form>
    </Modal>

    <DeleteConfirmModal
      isOpen={deleteTargets.length > 0}
      itemLabels={deleteTargets.map((unit) => unit.name)}
      onClose={closeDelete}
      onConfirm={() => void deleteSelected()}
      isBusy={isDeleting}
      title="Delete UOMs"
      note="Units assigned to inventory items cannot be deleted. Remove or change their inventory references first. Deletion cannot be undone."
    >
      {deleteError && <InlineAlert message={deleteError} />}
    </DeleteConfirmModal>
  </div>;
}
