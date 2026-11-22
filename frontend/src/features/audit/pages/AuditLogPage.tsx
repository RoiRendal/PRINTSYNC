import { useCallback, useMemo, useState } from 'react';
import { RefreshCw, Trash2 } from '../../../shared/components/ui/icons';
import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { TableSkeleton } from '../../../shared/components/feedback/TableSkeleton';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import { TableSearchStatus } from '../../../shared/components/feedback/TableSearchStatus';
import { useTableSearch } from '../../../shared/hooks/useTableSearch';
import { auditApi } from '../api/auditApi';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  DeleteConfirmModal,
  Pagination,
  SearchInput,
  Select,
  StatusLabel,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  TableSelectCell,
  TableSelectHead,
  TableRecordButton,
  cellTitle,
} from '../../../shared/components/ui';
import type { BadgeVariant } from '../../../shared/components/ui';
import { TOOLBAR_ROW_CLASS, TOOLBAR_SEARCH_WIDTH_CLASS } from '../../../shared/lib/toolbar';
import { useAuditLogs } from '../hooks/useAuditLogs';
import { useAuth, useAuthStore } from '../../../app/stores/useAuthStore';
import { useBranches } from '../../../shared/hooks/useBranches';
import { useUrlFilter } from '../../../shared/hooks/useUrlFilter';
import { BranchScopeBar } from '../../../shared/components/BranchScopeBar';
import { AuditLogDetailModal } from '../components/AuditLogDetailModal';
import { formatOrderRef } from '../../../shared/lib/orderRef';
import { useRowSelection } from '../../../shared/hooks/useRowSelection';
import { formatSelectedCount } from '../../../shared/lib/selectionLabels';
import { showErrorToast } from '../../../shared/lib/toast';
import type { AuditLogRecord } from '../types';
import {
  actionLabel,
  actionTone,
  actorLabel,
  branchLabel,
  buildActionOptions,
  buildEntityOptions,
  entityLabel,
  formatDetails,
  formatWhen,
  isBranchUnknown,
} from '../labels';

const ACTION_OPTIONS = buildActionOptions();
const ENTITY_OPTIONS = buildEntityOptions();

/**
 * One row, with every display string built exactly once.
 *
 * A value is computed here and handed to BOTH the cell and its `title`. Two
 * separate expressions for the same thing drift apart; one cannot. It also means
 * the search box can match what the user can actually see, rather than a subset
 * of the raw fields — previously typing a value visible in the Details column
 * matched nothing, because the search only looked at action, entity type and ids.
 */
interface AuditRow {
  log: AuditLogRecord;
  whenShort: string;
  whenFull: string;
  actionText: string;
  /** The type, in words: "Inventory Item". */
  recordTypeText: string;
  /**
   * What identifies the record, in words when the API resolved a name and the
   * raw id when it could not. What the cell shows.
   */
  recordIdentifier: string;
  /** Carries the UUID as well, so it survives the name replacing it. */
  recordTitle: string;
  actorText: string;
  /** Carries the UUID when there is no name to show, so it is not lost. */
  actorTitle: string;
  /**
   * The branch the row happened in: its name, or `Unknown` when it was never
   * recorded. Never the viewing branch — see `branchLabel`.
   */
  branchText: string;
  /** True when the branch is unknown, so the cell can mark it as a caveat. */
  branchUnknown: boolean;
  details: string;
  haystack: string;
}

function toRow(log: AuditLogRecord): AuditRow {
  const when = formatWhen(log.createdAt);
  const actionText = actionLabel(log.action);
  const recordTypeText = entityLabel(log.entityType);
  /*
   * Name first, then an order's derived reference, then the raw id. An order has
   * no name to look up — the schema has no `order_number` — so its `#PS-…`
   * reference is derived here by the same rule the Orders table uses, which is
   * why the rule lives in `shared/lib` and not in either feature.
   */
  const recordIdentifier =
    log.entityName ??
    (log.entityType === 'order' && log.entityId ? formatOrderRef(log.entityId) : log.entityId) ??
    '';
  const actorText = actorLabel(log.actorId, log.actorName);
  const branchText = branchLabel(log.branchId, log.branchName);
  const branchUnknown = isBranchUnknown(log.branchId);
  const details = formatDetails(log.metadata);

  /*
   * The identifier in the tooltip keeps the UUID even when a name replaced it on
   * screen. A name is what a person recognises, but the id is the only thing
   * that still identifies the row after the record is renamed or deleted — and
   * an audit trail is read precisely when something has gone missing.
   */
  const recordTitle = [recordTypeText, log.entityName, log.entityId ? `(${log.entityId})` : '']
    .filter(Boolean)
    .join(' ');

  // The raw metadata goes in as well as the formatted line: a search for a code
  // the label map renamed (`assetSizeBytes`) should still find its row.
  const haystack = [
    when.short,
    when.full,
    actionText,
    log.action,
    recordTitle,
    recordIdentifier,
    actorText,
    log.actorId ?? '',
    // Searchable so typing a branch name narrows the log to it — the column is
    // only useful if it can be filtered to, and "Unknown" is searchable too.
    branchText,
    log.branchId ?? '',
    details,
    JSON.stringify(log.metadata),
  ]
    .join(' ')
    .toLowerCase();

  return {
    log,
    whenShort: when.short,
    whenFull: when.full,
    actionText,
    recordTypeText,
    recordIdentifier,
    recordTitle,
    actorText,
    actorTitle: log.actorId && !log.actorName ? `${actorText} (${log.actorId})` : actorText,
    branchText,
    branchUnknown,
    details,
    haystack,
  };
}

const matchesAuditSearch = (row: AuditRow, query: string) => row.haystack.includes(query);

/**
 * `BadgeVariant` is the only valid set of values — the previous local union
 * declared `'default'` and `'yellow'`, neither of which exists. `StatusLabel`
 * looks its tone up in a record, so an unknown value resolved to `undefined` and
 * the label rendered with no colour at all. Typing the variable as `BadgeVariant`
 * makes that class of mistake a compile error.
 */
function ActionBadge({ action, label }: { action: string; label: string }) {
  const variant: BadgeVariant = actionTone(action);
  return <StatusLabel tone={variant}>{label}</StatusLabel>;
}

export default function AuditLogPage() {
  const { currentUser } = useAuth();
  const canDeleteLogs = useAuthStore((state) => state.permissions.includes('audit.delete'));
  const { branches } = useBranches();
  const [branchParam, setBranchParam] = useUrlFilter('branch', '');
  const branchScope = branchParam || undefined;
  const showBranchColumn = branchScope === 'all';
  const scopeBar = currentUser?.canViewAllBranches
    ? <BranchScopeBar value={branchScope} onChange={(next) => setBranchParam(next ?? '')} branches={branches} ownBranchId={currentUser.branchId ?? null} />
    : null;
  const {
    items,
    isLoading,
    error,
    page,
    pageSize,
    total,
    actionFilter,
    entityTypeFilter,
    setPage,
    setActionFilter,
    setEntityTypeFilter,
    refresh,
  } = useAuditLogs();

  const [search, setSearch] = useState('');
  /* The row whose full text the dialog is showing. Null = closed. */
  const [selected, setSelected] = useState<AuditLogRecord | null>(null);
  const [logsToDelete, setLogsToDelete] = useState<AuditLogRecord[]>([]);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const rows = useMemo(() => items.map(toRow), [items]);

  const loadSearchPage = useCallback(async ({ page, limit }: { page: number; limit: number }) => {
    const result = await auditApi.list({
      page,
      pageSize: limit,
      action: actionFilter || undefined,
      entityType: entityTypeFilter || undefined,
      branch: branchScope,
    });
    return { data: result.items.map(toRow), total: result.total, page: result.page, limit: result.pageSize };
  }, [actionFilter, entityTypeFilter, branchScope]);
  const searchResults = useTableSearch({
    query: search, rows, total, page, limit: pageSize, goToPage: setPage, load: loadSearchPage, matches: matchesAuditSearch,
  });
  const filteredRows = searchResults.rows;
  const selection = useRowSelection(useMemo(
    () => (canDeleteLogs ? filteredRows.map((row) => row.log.id) : []),
    [canDeleteLogs, filteredRows],
  ));
  const hasActiveFilters = Boolean(search.trim() || actionFilter || entityTypeFilter);

  const openDeleteSelected = () => {
    const targets = filteredRows
      .filter((row) => selection.selectedIds.has(row.log.id))
      .map((row) => row.log);
    if (targets.length === 0) return;
    setDeleteError(null);
    setLogsToDelete(targets);
  };

  const confirmDelete = async () => {
    if (logsToDelete.length === 0 || isDeleting) return;
    const targets = logsToDelete;
    setIsDeleting(true);
    setDeleteError(null);
    const failed: string[] = [];
    let deletedCount = 0;
    for (const log of targets) {
      try {
        await auditApi.delete(log.id);
        deletedCount += 1;
        if (selected?.id === log.id) setSelected(null);
      } catch {
        const row = toRow(log);
        failed.push(`${row.whenFull} · ${row.actionText} · ${row.recordTypeText} ${row.recordIdentifier}`);
      }
    }
    setIsDeleting(false);
    setLogsToDelete([]);
    selection.clear();

    if (deletedCount > 0) {
      window.dispatchEvent(new CustomEvent('printsync:toast', { detail: {
        id: Date.now(),
        message: `${deletedCount} audit event${deletedCount === 1 ? '' : 's'} deleted.`,
        variant: 'success',
      } }));
    }
    if (failed.length > 0) {
      const message = `${failed.length} of ${targets.length} audit events could not be deleted: ${failed.join('; ')}.`;
      showErrorToast(`${failed.length} audit event${failed.length === 1 ? '' : 's'} could not be deleted. See the page message for details.`);
      setDeleteError(message);
    }

    if (items.length <= deletedCount && page > 1) setPage(page - 1);
    else void refresh();
  };

  const deleteTargetLabels = logsToDelete.map((log) => {
    const row = toRow(log);
    return `${row.whenFull} · ${row.actionText} · ${row.recordTypeText} ${row.recordIdentifier}`;
  });
  const dataColumnCount = 5 + (showBranchColumn ? 1 : 0);

  /*
   * The guard is for the FIRST paint, and it deliberately steps aside once there
   * is anything to look at.
   *
   * It used to be a flat `if (isLoading) return <TableSkeleton/>` placed here,
   * ABOVE the return — which meant the modal rendered at the bottom of the page
   * was unmounted along with the card every time a fetch started. Two symptoms
   * came out of that one line: clicking a row opened the detail dialog and
   * blanked the screen behind it (the click is what triggers the row's own load),
   * and pressing Refresh hid the toolbar the button lives in. `isLoading` is also
   * what the debounced realtime refetch sets, so the page could blink on its own.
   */
  if (isLoading && items.length === 0) return <div className="space-y-5">{scopeBar}<TableSkeleton columns={dataColumnCount} select={canDeleteLogs} className="min-h-64" /></div>;
  if (error && items.length === 0) return <div className="space-y-5">{scopeBar}<ErrorState message={error} onRetry={refresh} className="min-h-64" /></div>;

  return (
    <div className="space-y-5">
      {scopeBar}
      {error && items.length > 0 && (
        <InlineAlert message={`${error} Showing the last loaded audit events.`} />
      )}
      {deleteError && (
        <InlineAlert message={deleteError} onDismiss={() => setDeleteError(null)} />
      )}
      <TableSearchStatus {...searchResults} />
      <Card padding="none" className="overflow-hidden">
            <CardHeader className="mb-0 flex-col gap-3 border-b p-4">
              <div className={TOOLBAR_ROW_CLASS}>
                {/*
                  Search, refresh, and both filters share one wrapping toolbar.
                  Search leads, refresh stays beside it, and filters follow; on
                  narrow screens the controls wrap instead of forcing two full-
                  width selects into the same row. Refresh remains available
                  while rows are visible and reports its state by disabling.
                */}
                <SearchInput className={TOOLBAR_SEARCH_WIDTH_CLASS} value={search} onChange={(e) => setSearch(e.target.value)} />
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  disabled={isLoading}
                  onClick={() => refresh()}
                  aria-label="Refresh"
                  title="Refresh"
                  className="shrink-0"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
                {canDeleteLogs && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon"
                    disabled={selection.count === 0 || isDeleting}
                    onClick={openDeleteSelected}
                    aria-label={selection.count > 0 ? `Delete ${selection.count} selected audit event${selection.count === 1 ? '' : 's'}` : 'Delete selected audit events'}
                    title={selection.count === 0 ? 'Tick the rows you want to delete first.' : `Delete ${selection.count} audit event${selection.count === 1 ? '' : 's'}`}
                    className="shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                )}
                {/*
                  Both filter lists are generated from the label maps, so an
                  action that can be shown can also be filtered for. They used to
                  be hand-written and had fallen to 13 of ~33 actions and 6 of 13
                  entity types — a user looking at a "Design file uploaded" row
                  had no way to narrow the log down to it.
                */}
                <Select
                  aria-label="Filter by audit action"
                  className={TOOLBAR_SEARCH_WIDTH_CLASS}
                  value={actionFilter}
                  onChange={(e) => { setActionFilter(e.target.value); setPage(1); }}
                >
                  {ACTION_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </Select>
                <Select
                  aria-label="Filter by record type"
                  className={TOOLBAR_SEARCH_WIDTH_CLASS}
                  value={entityTypeFilter}
                  onChange={(e) => { setEntityTypeFilter(e.target.value); setPage(1); }}
                >
                  {ENTITY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </Select>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {/* A refresh dims the rows rather than deleting the card. */}
              <div aria-busy={isLoading && items.length > 0} className={isLoading && items.length > 0 ? 'opacity-60' : undefined}>
                <TableContainer className="rounded-none border-0 bg-transparent">
                  <Table compact>
                    {/*
                      Details is the column that used to wrap — it takes whatever is
                      left after the four fixed ones, so it stays the widest and the
                      row stays one line.

                      Re-proportioned for the longer human labels: "Business settings
                      updated" needs more room than "Settings Business Updated" did,
                      and the When column needs less now that it leads with
                      "Today"/"Yesterday" instead of a full date.
                    */}
                    <colgroup>
                      {canDeleteLogs && <col style={{ width: '44px' }} />}
                      <col style={{ width: 'min(140px, 13.2%)' }} />
                      <col style={{ width: 'min(170px, 16.03%)' }} />
                      <col style={{ width: 'min(180px, 16.98%)' }} />
                      {showBranchColumn && <col style={{ width: 'min(140px, 13.2%)' }} />}
                      <col style={{ width: showBranchColumn ? 'min(130px, 12.26%)' : 'min(150px, 15%)' }} />
                      <col style={{ width: showBranchColumn ? 'min(300px, 28.3%)' : 'min(390px, 39%)' }} />
                    </colgroup>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        {canDeleteLogs && (
                          <TableSelectHead>
                            <Checkbox
                              checked={selection.allSelected}
                              indeterminate={selection.isIndeterminate}
                              disabled={filteredRows.length === 0 || isDeleting}
                              onChange={selection.toggleAll}
                              aria-label="Select all audit events on this page"
                            />
                          </TableSelectHead>
                        )}
                        {selection.count === 0 ? (
                          <>
                            <TableHead>When</TableHead>
                            <TableHead>What Happened</TableHead>
                            <TableHead>Record</TableHead>
                            <TableHead>Who</TableHead>
                            {showBranchColumn && <TableHead>Branch</TableHead>}
                            <TableHead>Details</TableHead>
                          </>
                        ) : (
                          <TableHead colSpan={dataColumnCount} className="!font-medium">
                            {formatSelectedCount(selection.count)}
                          </TableHead>
                        )}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredRows.map((row) => (
                        <TableRow key={row.log.id} className="cursor-pointer" onClick={() => setSelected(row.log)}>
                          {canDeleteLogs && (
                            <TableSelectCell onClick={(event) => event.stopPropagation()}>
                              <Checkbox
                                checked={selection.has(row.log.id)}
                                disabled={isDeleting}
                                onChange={() => selection.toggle(row.log.id)}
                                aria-label={`Select audit event ${row.log.id}`}
                              />
                            </TableSelectCell>
                          )}
                          <TableCell className="text-ink-gray-6" recordLabel="When" title={cellTitle('When', row.whenFull)}>
                            {row.whenShort}
                          </TableCell>
                          <TableCell recordLabel="What Happened" recordPrimary title={cellTitle('What Happened', row.actionText)}>
                            <TableRecordButton className="text-ink-gray-8" onClick={() => setSelected(row.log)}><ActionBadge action={row.log.action} label={row.actionText} /></TableRecordButton>
                          </TableCell>
                          {/*
                            The record is its type plus its identifier — resolved by
                            the API to a name where one exists, so a reader sees
                            "Inventory Item Bond Paper A4" instead of a UUID. Both
                            are rendered whole and left to the browser to clip; the
                            tooltip carries the type, the name AND the raw id.
                          */}
                          <TableCell recordLabel="Record" title={cellTitle('Record', row.recordTitle)}>
                            <span className="text-ink-gray-8">
                              {row.recordTypeText}
                            </span>
                            {row.recordIdentifier && (
                              <span className="ml-1.5 text-ink-gray-6">
                                {row.recordIdentifier}
                              </span>
                            )}
                          </TableCell>
                          {/*
                            Who, as a person. Resolved by the API from `profiles` at
                            read time, so the log shows who that account is NOW
                            rather than whoever it was when the row was written.
                          */}
                          <TableCell className="text-ink-gray-8" recordLabel="Who" title={cellTitle('Who', row.actorTitle)}>
                            {row.actorText}
                          </TableCell>
                          {/*
                            The branch the row happened in. When it is unknown the
                            cell says so explicitly — it must never be blank (which
                            reads as "none") and must never show the branch the
                            reader is viewing from (which would be a guess). The
                            muted colour marks it as a caveat rather than a value.
                          */}
                          {showBranchColumn && <TableCell
                            className={row.branchUnknown ? 'text-ink-gray-5 italic' : 'text-ink-gray-8'}
                            recordLabel="Branch" title={cellTitle('Branch', row.branchText)}
                          >
                            {row.branchText}
                          </TableCell>}
                          <TableCell recordLabel="Details" title={cellTitle('Details', row.details)}>
                            {row.details ? (
                              <span className="text-ink-gray-6">{row.details}</span>
                            ) : (
                              <span className="text-ink-gray-6">—</span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                      {filteredRows.length === 0 && !searchResults.isSearching && !searchResults.error && (
                        <TableRow className="hover:bg-transparent">
                          <TableCell colSpan={dataColumnCount + (canDeleteLogs ? 1 : 0)} className="whitespace-normal py-10 text-center text-sm text-ink-gray-6">
                            {hasActiveFilters
                              ? 'No audit events match your search or filters.'
                              : 'No audit events yet.'}
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>

                {/*
                  The footer is the pagination band alone, and only when there is
                  more than one page — the same shape every other list table ends
                  in. The "Showing N of M events" line above the pager was the last
                  one left in the app, and the pager already reports "(N total)".
                */}
                {searchResults.total > pageSize && (
                  <div className="border-t px-4 py-3">
                    <Pagination page={searchResults.page} limit={pageSize} total={searchResults.total} onPageChange={searchResults.goToPage} />
                </div>
              )}
              </div>
            </CardContent>
          </Card>

      {/* Every column is clipped to keep rows one line high, so the full text of
          a row is only reachable here. */}
      <AuditLogDetailModal log={selected} onClose={() => setSelected(null)} />
      <DeleteConfirmModal
        isOpen={logsToDelete.length > 0}
        itemLabels={deleteTargetLabels}
        isBusy={isDeleting}
        onClose={() => {
          setLogsToDelete([]);
          setDeleteError(null);
        }}
        onConfirm={() => void confirmDelete()}
        note="The selected audit events will be permanently removed from the log. This action cannot be undone."
      >
      </DeleteConfirmModal>
    </div>
  );
}
