import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, RefreshCw, Trash2 } from '../../../shared/components/ui/icons';

import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { TableSkeleton } from '../../../shared/components/feedback/TableSkeleton';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  DeleteConfirmModal,
  Input,
  Label,
  Modal,
  Pagination,
  SearchInput,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  TableRecordButton,
  TableSelectCell,
  TableSelectHead,
  Textarea,
  cellTitle,
} from '../../../shared/components/ui';
import { describeApiError } from '../../../shared/api/errors';
import { showSuccessToast } from '../../../shared/lib/toast';
import { useCustomers } from '../../../app/stores/useCustomerStore';
import { useRowSelection } from '../../../shared/hooks/useRowSelection';
import { formatSelectedCount } from '../../../shared/lib/selectionLabels';
import { TOOLBAR_ROW_CLASS, TOOLBAR_SEARCH_WIDTH_CLASS } from '../../../shared/lib/toolbar';
import type { Customer } from '../types';
import { useAuth, useAuthStore } from '../../../app/stores/useAuthStore';
import { useBranches } from '../../../shared/hooks/useBranches';
import { useUrlFilter } from '../../../shared/hooks/useUrlFilter';
import { BranchScopeBar } from '../../../shared/components/BranchScopeBar';
import { TableSearchStatus } from '../../../shared/components/feedback/TableSearchStatus';
import { useTableSearch } from '../../../shared/hooks/useTableSearch';
import { customersApi } from '../api/customersApi';

interface FormState {
  name: string;
  phone: string;
  email: string;
  notes: string;
}

const EMPTY_FORM: FormState = {
  name: '',
  phone: '',
  email: '',
  notes: '',
};

export default function CustomersPage() {
  const { customers, total, page, limit, isLoading, error, refresh, goToPage, addCustomer, updateCustomer, deleteCustomer, countOrders } = useCustomers();
  const [search, setSearch] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingBranchId, setEditingBranchId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [customersToDelete, setCustomersToDelete] = useState<Customer[]>([]);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  /**
   * Why the last save or delete was refused. Both dialogs are mutually exclusive,
   * so one slot is enough, and it is cleared whenever either opens or closes —
   * a stale reason from a previous attempt would be worse than none.
   */
  const [actionError, setActionError] = useState<string | null>(null);
  const [orderCount, setOrderCount] = useState<number | null>(null);
  const [isCheckingOrders, setIsCheckingOrders] = useState(false);
  /** Invalidates an in-flight order count so a late reply cannot land on a newer dialog. */
  const orderCountRequestRef = useRef(0);
  const { currentUser } = useAuth();
  const { branches } = useBranches();
  const isHeadOffice = currentUser?.canViewAllBranches === true;
  const canManageCustomers = useAuthStore((state) => state.permissions.includes('customers.manage'));
  const [branchParam, setBranchParam] = useUrlFilter('branch', '');
  const branchScope = branchParam || undefined;
  const showBranchColumn = branchScope === 'all';
  const readOnly = !canManageCustomers || (!isHeadOffice && branchScope === 'all');
  useEffect(() => { void refresh(); }, [branchScope, refresh]);
  useEffect(() => {
    setIsModalOpen(false);
    setIsDeleteModalOpen(false);
    setCustomersToDelete([]);
    setActionError(null);
    orderCountRequestRef.current += 1;
  }, [branchScope]);

  const loadSearchPage = useCallback(
    (query: { page: number; limit: number }) => customersApi.list({ ...query, branch: branchScope }),
    [branchScope],
  );
  const searchResults = useTableSearch({
    query: search, rows: customers, total, page, limit, goToPage, load: loadSearchPage,
    matches: (c, query) =>
      c.name.toLowerCase().includes(query) ||
      c.phone.toLowerCase().includes(query) ||
      c.email.toLowerCase().includes(query) ||
      c.notes.toLowerCase().includes(query),
  });
  const filtered = searchResults.rows;

  /*
   * Tick state lives on the page. The rows on offer are the filtered ones, so a
   * customer hidden by the search box cannot be deleted by accident — see
   * `useRowSelection` for why that intersection is the point.
   */
  const selection = useRowSelection(useMemo(() => filtered.map((customer) => customer.id), [filtered]));

  const openCreate = () => {
    if (readOnly) return;
    setEditingId(null);
    setEditingBranchId(null);
    setForm(EMPTY_FORM);
    setActionError(null);
    setIsModalOpen(true);
  };

  const openEdit = (customer: Customer) => {
    if (readOnly) return;
    setEditingId(customer.id);
    setEditingBranchId(customer.branchId ?? null);
    setForm({
      name: customer.name,
      phone: customer.phone,
      email: customer.email,
      notes: customer.notes,
    });
    setActionError(null);
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingId(null);
    setEditingBranchId(null);
    setForm(EMPTY_FORM);
    setActionError(null);
  };

  const openDeleteSelected = () => {
    if (readOnly) return;
    const targets = filtered.filter((customer) => selection.selectedIds.has(customer.id));
    if (targets.length === 0) return;
    const requestId = ++orderCountRequestRef.current;
    setCustomersToDelete(targets);
    setActionError(null);
    setOrderCount(null);
    setIsDeleteModalOpen(true);
    setIsCheckingOrders(true);

    /*
     * Ask how much history these customers have, so the warning can name a number
     * instead of asking staff to accept an unquantified "this may affect orders".
     *
     * The foreign key is `on delete set null`, so the delete is never blocked —
     * the count only informs the decision. A count we cannot fetch therefore must
     * not block it either: refusing to delete because a warning could not be built
     * would be worse than the warning's absence.
     *
     * One request per customer, resolved together. If *any* of them fails the total
     * is withheld rather than shown short — a partial sum would understate the
     * history at risk, and understating it is worse than saying nothing.
     */
    void Promise.allSettled(targets.map((customer) => countOrders(customer.id)))
      .then((results) => {
        if (orderCountRequestRef.current !== requestId) return;
        const known = results.every((result) => result.status === 'fulfilled');
        setOrderCount(
          known
            ? results.reduce((sum, result) => sum + (result.status === 'fulfilled' ? result.value : 0), 0)
            : null,
        );
      })
      .finally(() => {
        if (orderCountRequestRef.current === requestId) setIsCheckingOrders(false);
      });
  };

  const closeDeleteModal = () => {
    orderCountRequestRef.current += 1;
    setCustomersToDelete([]);
    setIsDeleteModalOpen(false);
    setOrderCount(null);
    setIsCheckingOrders(false);
    setActionError(null);
  };

  const confirmDelete = async () => {
    if (customersToDelete.length === 0) return;
    const targets = customersToDelete;
    setActionError(null);
    setIsDeleting(true);

    /*
     * One row at a time: `deleteCustomer` is a single-row endpoint, and a bulk
     * route would be a backend change this screen does not need. A partial failure
     * keeps the dialog open and names the survivors, so the retry is one click —
     * the rows that did delete are already gone from the list, which drops their
     * ticks with them.
     */
    const failures: Array<{ customer: Customer; error: unknown }> = [];
    for (const customer of targets) {
      try {
        await deleteCustomer(customer.id, branchScope === 'all' ? customer.branchId : undefined);
      } catch (error) {
        failures.push({ customer, error });
      }
    }
    setIsDeleting(false);

    if (failures.length === 0) {
      selection.clear();
      closeDeleteModal();
      showSuccessToast(targets.length === 1 ? 'Customer deleted' : `${targets.length} customers deleted`);
      return;
    }
    if (targets.length > failures.length) showSuccessToast(`${targets.length - failures.length} customers deleted`);
    setCustomersToDelete(failures.map((failure) => failure.customer));
    setActionError(
      // One refusal gets the precise reason — including the session and
      // permission cases only `describeApiError` knows how to phrase. A mixed
      // batch cannot carry one reason per row, so it names the survivors instead.
      failures.length === 1
        ? describeApiError(failures[0].error, 'The customer could not be deleted.')
        : `${failures.length} of ${targets.length} customers could not be deleted: ${failures.map((failure) => failure.customer.name).join(', ')}. The rest were removed.`,
    );
  };

  const submitForm = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setActionError(null);
    setIsSaving(true);
    try {
      if (editingId) {
        await updateCustomer(editingId, form, branchScope === 'all' ? editingBranchId ?? undefined : undefined);
        showSuccessToast('Customer updated');
      } else {
        const createBranch = branchScope === 'all' ? currentUser?.branchId ?? undefined : undefined;
        await addCustomer(form, createBranch);
        showSuccessToast('Customer created');
      }
      closeModal();
    } catch (saveError) {
      // Deliberately does not close: closing would discard everything typed, on
      // top of hiding the reason it was rejected.
      setActionError(describeApiError(saveError, 'The customer could not be saved.'));
    } finally {
      setIsSaving(false);
    }
  };

  /*
   * The skeleton is only for the FIRST paint.
   *
   * It used to fire on any `isLoading`, which `refresh()` also sets — so pressing
   * Refresh replaced the whole card, toolbar included, with a placeholder. Once
   * the page has rows, a reload dims them instead (see `isRefreshing` below); the
   * framework has `hasLoaded` for exactly this distinction.
   */
  if (isLoading && customers.length === 0) return <TableSkeleton columns={4} className="min-h-64" />;
  if (error && customers.length === 0) return <ErrorState message={error} onRetry={refresh} className="min-h-64" />;

  return (
    <div className="space-y-5">
      {isHeadOffice && <BranchScopeBar value={branchScope} onChange={(next) => setBranchParam(next ?? '')} branches={branches} ownBranchId={currentUser?.branchId ?? null} />}
      {error && customers.length > 0 && (
        <InlineAlert message={`${error} Showing the last loaded customers.`} />
      )}
      <TableSearchStatus {...searchResults} />
      <Card padding="none" className="overflow-hidden">
            <CardHeader className="mb-0 flex-col gap-3 border-b p-4 md:flex-row md:items-center md:justify-end">
              <div className={TOOLBAR_ROW_CLASS}>
                <SearchInput className={`${TOOLBAR_SEARCH_WIDTH_CLASS} max-sm:h-11`} value={search} onChange={(e) => setSearch(e.target.value)} />
                {/*
                  Re-reads the list. To the LEFT of delete — the rule for every
                  table that has one — so the toolbar reads search, refresh,
                  delete, add.
                */}
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  onClick={() => refresh()}
                  aria-label="Refresh"
                  title="Refresh"
                  disabled={isLoading}
                  className="shrink-0 max-sm:h-11 max-sm:w-11"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                {/*
                  The table's only delete control. Icon-only and gray (the same
                  tone as Cancel) so it does not advertise itself as destructive
                  at a glance — the confirmation modal does that work.
                */}
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  disabled={readOnly || selection.count === 0}
                  onClick={openDeleteSelected}
                  aria-label={selection.count > 0 ? `Delete ${selection.count} selected customer${selection.count === 1 ? '' : 's'}` : 'Delete selected customers'}
                  title={selection.count === 0 ? 'Tick the rows you want to delete first.' : `Delete ${selection.count} customer${selection.count === 1 ? '' : 's'}`}
                  className="shrink-0 max-sm:h-11 max-sm:w-11"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                {/*
                  "Add Customer" as a bare plus, to the right of delete — the same
                  pair the Inventory table shows. The words live in the accessible
                  name now; the primary fill stays, because adding a customer is
                  still this screen's one dominant action (R23).
                */}
                <Button
                  type="button"
                  variant="primary"
                  size="icon"
                  disabled={readOnly}
                  onClick={openCreate}
                  aria-label="Add Customer"
                  title="Add Customer"
                  className="shrink-0 max-sm:h-11 max-sm:w-11"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {/* A refresh dims the rows rather than deleting the card. */}
              <div aria-busy={isLoading && customers.length > 0} className={isLoading && customers.length > 0 ? 'opacity-60' : undefined}>
                <TableContainer className="rounded-none border-0 bg-transparent">
                  <Table compact>
                    {/*
                      Four columns: the tick box and three data columns, plus the
                      optional Branch column in the combined view. "Notes" was
                      cut. `customers.notes` is a long free-text field, so it was
                      the one column that could never be read from a one-line row —
                      a clipped paragraph tells you nothing. It is still editable on
                      the customer form and still matched by search; what changes is
                      that the list stops pretending to show it.
                    */}
                    <colgroup>
                      <col style={{ width: '44px' }} />
                      <col style={{ width: showBranchColumn ? '240px' : '280px' }} />
                      {showBranchColumn && <col style={{ width: '150px' }} />}
                      <col style={{ width: '200px' }} />
                      <col style={{ width: '340px' }} />
                    </colgroup>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableSelectHead>
                          <Checkbox
                            checked={selection.allSelected}
                            indeterminate={selection.isIndeterminate}
                            disabled={filtered.length === 0}
                            onChange={selection.toggleAll}
                            aria-label="Select all customers on this page"
                          />
                        </TableSelectHead>
                        {/*
                          When rows are ticked the whole header collapses to just the
                          selected count; the spanning cell adapts to the conditional
                          Branch column.
                        */}
                        {selection.count === 0 ? (
                          <>
                            <TableHead>Name</TableHead>
                            {showBranchColumn && <TableHead>Branch</TableHead>}
                            <TableHead>Phone</TableHead>
                            <TableHead>Email</TableHead>
                          </>
                        ) : (
                          <TableHead colSpan={3 + (showBranchColumn ? 1 : 0)} className="!font-medium">
                            {formatSelectedCount(selection.count)}
                          </TableHead>
                        )}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filtered.map((customer) => (
                        <TableRow key={customer.id} className={readOnly ? undefined : 'cursor-pointer'} onClick={() => openEdit(customer)}>
                          <TableSelectCell onClick={(event) => event.stopPropagation()}>
                            <Checkbox
                              checked={selection.has(customer.id)}
                              disabled={readOnly}
                              onChange={() => selection.toggle(customer.id)}
                              aria-label={`Select ${customer.name}`}
                            />
                          </TableSelectCell>
                          {/*
                            The name alone. The 32px ringed initials tile that sat
                            beside it was the same rounded box the icon frames were;
                            a table row is identified by its text, not by a badge.
                          */}
                          <TableCell recordLabel="Name" recordPrimary title={cellTitle('Name', customer.name)}>
                            {readOnly ? <span className="text-ink-gray-8">{customer.name}</span> : <TableRecordButton className="text-ink-gray-8" onClick={() => openEdit(customer)}>{customer.name}</TableRecordButton>}
                          </TableCell>
                          {showBranchColumn && <TableCell recordLabel="Branch" title={cellTitle('Branch', customer.branchName || '—')}>{customer.branchName || '—'}</TableCell>}
                          <TableCell recordLabel="Phone" title={cellTitle('Phone', customer.phone)}>{customer.phone || '—'}</TableCell>
                          <TableCell recordLabel="Email" title={cellTitle('Email', customer.email)}>{customer.email || '—'}</TableCell>
                        </TableRow>
                      ))}
                      {filtered.length === 0 && (
                        <TableRow className="hover:bg-transparent">
                          <TableCell colSpan={4 + (showBranchColumn ? 1 : 0)} className="whitespace-normal py-10 text-center text-sm text-ink-gray-6">
                            {searchResults.isSearching || searchResults.error ? '' : search.trim() ? 'No customers match your search.' : 'No customers yet.'}
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
                {/*
                  Only when there is more than one page. The band exists to frame the
                  pager, so an empty pager would leave a stray strip under the last
                  row — which is why the two tables that take a `footer` prop are
                  handed one only when it has something in it.
                */}
                {searchResults.total > limit && (
                  <div className="border-t px-4 py-3">
                    <Pagination page={searchResults.page} limit={limit} total={searchResults.total} onPageChange={searchResults.goToPage} />
                </div>
              )}
              </div>
            </CardContent>
          </Card>

      <Modal isOpen={isModalOpen} onClose={closeModal} title={editingId ? 'Edit Customer' : 'Add Customer'} maxWidth="max-w-lg" dismissible={!isSaving}>
        <form onSubmit={submitForm} className="space-y-4">
          {isSaving && <p role="status" className="text-sm text-ink-gray-6">Saving customer…</p>}
          {actionError && <InlineAlert message={actionError} onDismiss={() => setActionError(null)} />}
          <div className="space-y-3">
            <label className="block space-y-1.5"><Label as="span" required>Full name</Label><Input data-autofocus className="max-sm:h-11" required value={form.name} onChange={(e) => { const value = e.target.value; e.currentTarget.setCustomValidity(value && !value.trim() ? 'Enter a customer name.' : ''); setForm((prev) => ({ ...prev, name: value })); }} placeholder="Full name" /></label>
            <label className="block space-y-1.5"><Label as="span" required>Phone number</Label><Input className="max-sm:h-11" type="tel" inputMode="numeric" maxLength={11} pattern="[0-9]{10,11}" required value={form.phone} onChange={(e) => setForm((prev) => ({ ...prev, phone: e.target.value.replace(/\D/g, '').slice(0, 11) }))} placeholder="10- or 11-digit phone number" /></label>
            <label className="block space-y-1.5"><Label as="span">Email address</Label><Input className="max-sm:h-11" type="email" value={form.email} onChange={(e) => setForm((prev) => ({ ...prev, email: e.target.value }))} placeholder="Email address" /></label>
            <label className="block space-y-1.5"><Label as="span">Notes</Label><Textarea rows={3} value={form.notes} onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))} placeholder="Notes" /></label>
          </div>
          <div className="flex justify-end gap-2 border-t pt-4">
            <Button className="max-sm:h-11" type="button" variant="secondary" onClick={closeModal} disabled={isSaving}>Cancel</Button>
            <Button className="max-sm:h-11" type="submit" variant="primary" isLoading={isSaving}>{editingId ? 'Save Changes' : 'Add Customer'}</Button>
          </div>
        </form>
      </Modal>

      <DeleteConfirmModal
        isOpen={isDeleteModalOpen}
        itemLabels={customersToDelete.map((customer) => customer.name)}
        isBusy={isDeleting}
        onClose={closeDeleteModal}
        onConfirm={confirmDelete}
      >
        {isCheckingOrders && (
          <p className="text-2xs font-semibold text-ink-gray-6">
            Checking {customersToDelete.length > 1 ? 'these customers’' : "this customer's"} order history…
          </p>
        )}

        {/*
          The delete is never blocked by history — the foreign key is `on delete
          set null`, so it succeeds and unlinks the orders. That is exactly why
          the number has to be said out loud: the consequence is invisible
          afterwards, and nobody notices until they try to find the order.
        */}
        {orderCount !== null && orderCount > 0 && (
          <InlineAlert
            tone="warning"
            message={`${customersToDelete.length > 1 ? 'These customers have' : 'This customer has'} ${orderCount} ${orderCount === 1 ? 'order' : 'orders'} on record. Those orders keep the customer's name, but will no longer be linked to ${customersToDelete.length > 1 ? 'these customer records' : 'this customer record'}.`}
          />
        )}

        {actionError && <InlineAlert message={actionError} onDismiss={() => setActionError(null)} />}
      </DeleteConfirmModal>
    </div>
  );
}
