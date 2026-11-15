import { useMemo, useState } from 'react';
import { RefreshCw, Trash2 } from '../../../shared/components/ui/icons';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import { showErrorToast } from '../../../shared/lib/toast';
import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { TableSkeleton } from '../../../shared/components/feedback/TableSkeleton';
import {
  Button,
  ButtonLink,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  DeleteConfirmModal,
  Pagination,
  SearchInput,
  Table,
  TableBody,
  TableSelectCell,
  TableSelectHead,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  TableRecordButton,
  cellTitle,
} from '../../../shared/components/ui';
import { useRowSelection } from '../../../shared/hooks/useRowSelection';
import { useDebouncedValue } from '../../../shared/hooks/useDebouncedValue';
import { formatSelectedCount } from '../../../shared/lib/selectionLabels';
import { TOOLBAR_ROW_CLASS, TOOLBAR_SEARCH_WIDTH_CLASS } from '../../../shared/lib/toolbar';
import type { InsightFeature, InsightHistoryRecord } from '@printsync/shared-types';
import { analyticsApi } from '../api/analyticsApi';
import { InsightHistoryDetailModal } from '../components/InsightHistoryDetailModal';
import { formatInsightStamp } from '../components/analytics-types';
import { useInsightHistory } from '../hooks/useInsightHistory';
import { useAnalyticsScope } from '../hooks/useAnalyticsScope';
import { withBranchScope } from '../../../shared/lib/branchScope';

/**
 * Every generated insight one analytics section has saved — the table behind
 * "View History".
 *
 * The same rows the section panel's picker reads, paged instead of capped:
 * the panel shows the newest page for re-reading, this screen exists for the
 * whole record. Each row is one line and clipped like every other table in
 * the app; the full report is a click away in the dialog, which is where the
 * clipping is undone.
 *
 * The branch comes from the layout's selector, exactly as the section beside
 * it: head office looking at Balayan's numbers gets Balayan's reports.
 *
 * ### The delete follows the shared table pattern
 *
 * Tick column, one delete square in the toolbar, a confirm dialog that names
 * every row — the same shape inventory, customers, designs and the archived
 * records use. The page owns the selection (`useRowSelection`), the delete
 * loops the api call one row at a time like `InventoryPage`, and what fails is
 * reported by row label rather than by count, because the rows that did delete
 * have already left the list.
 */
/**
 * How long the search box waits before asking the server.
 *
 * Long enough that ordinary typing is one request, short enough that the list
 * feels like it is following the keystrokes. Matches the audit log's reload
 * debounce, so the app has one pause rather than several.
 */
const SEARCH_DEBOUNCE_MS = 400;

export default function InsightHistoryPage({
  feature,
  backTo,
  backLabel,
}: {
  feature: InsightFeature;
  backTo: string;
  backLabel: string;
}) {
  const { branchScope } = useAnalyticsScope();
  /*
   * The term is debounced before it reaches the hook, so typing "restock" is
   * one request rather than seven — and the message below uses the DEBOUNCED
   * value too, so it always describes the rows that are actually on screen
   * rather than the keystrokes that have not been asked about yet.
   */
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, SEARCH_DEBOUNCE_MS);
  const { items, total, page, pageSize, isLoading, error, setPage, refresh } = useInsightHistory(
    feature,
    branchScope,
    debouncedSearch,
  );
  const [selected, setSelected] = useState<InsightHistoryRecord | null>(null);
  const [recordsToDelete, setRecordsToDelete] = useState<InsightHistoryRecord[]>([]);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const rows = useMemo(
    () =>
      items.map((record) => {
        const when = formatInsightStamp(record.createdAt);
        const overview = record.report.overview;
        const confidence = `${Math.max(0, Math.min(100, record.report.confidence)).toFixed(1)}%`;
        const by = record.createdByName ?? '—';
        return { record, when, overview, confidence, by };
      }),
    [items],
  );

  /*
   * The selection is the intersection of the ticks with the rows on offer, so
   * a tick can never outlive the page or the search — see `useRowSelection`.
   * The rows on offer are the ones the server returned for the current term:
   * narrow the search until a ticked row is gone and the delete stops counting
   * it, because a delete whose target set cannot be seen is exactly the
   * accident the shared pattern prevents.
   *
   * No client-side filtering happens here. The search is the SERVER's — the
   * rows in hand are already the matches, so filtering them again would be a
   * second implementation of one rule, and the two would disagree the moment
   * either changed.
   */
  const selection = useRowSelection(useMemo(() => rows.map((row) => row.record.id), [rows]));

  const handleDeleteSelected = () => {
    const targets = rows.filter((row) => selection.selectedIds.has(row.record.id)).map((row) => row.record);
    if (targets.length === 0) return;
    setRecordsToDelete(targets);
    setIsDeleteModalOpen(true);
  };

  const confirmDelete = async () => {
    if (recordsToDelete.length === 0 || isDeleting) return;
    const targets = recordsToDelete;
    setDeleteError(null);
    setIsDeleting(true);
    /*
     * One row at a time: `deleteInsight` is a single-row endpoint, and a bulk
     * route would be a second way to do one thing. Whatever fails is reported
     * by its label — the rows that did delete have already left the list, so
     * their ticks go with them and the rest can simply be retried.
     */
    const failed: string[] = [];
    try {
      for (const record of targets) {
        try {
          await analyticsApi.deleteInsight(record.id);
        } catch {
          failed.push(recordLabel(record));
        }
      }
    } finally {
      // A throw between here and the close below would otherwise leave Confirm
      // spinning on a dialog that never goes away.
      setIsDeleting(false);
    }
    setIsDeleteModalOpen(false);
    setRecordsToDelete([]);
    selection.clear();

    if (failed.length > 0) {
      showErrorToast(`${failed.length} of ${targets.length} generated insights could not be deleted. See the page message for affected reports.`);
      setDeleteError(
        `${failed.length} of ${targets.length} generated insights could not be deleted: ${failed.join('; ')}.`,
      );
    }
    await refresh();
  };

  // Same guard shape as the audit log: only the FIRST paint is replaced by a
  // skeleton, so a refresh never unmounts the row the reader just clicked.
  if (isLoading && items.length === 0) {
    return (
      <div className="space-y-3">
        <BackLink to={withBranchScope(backTo, branchScope)} label={backLabel} />
        {/* Four data columns — the tick column is the skeleton's own. */}
        <TableSkeleton columns={4} className="min-h-64" />
      </div>
    );
  }
  if (error && items.length === 0) {
    return (
      <div className="space-y-3">
        <BackLink to={withBranchScope(backTo, branchScope)} label={backLabel} />
        <ErrorState message={error} onRetry={() => void refresh()} className="min-h-64" />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <BackLink to={withBranchScope(backTo, branchScope)} label={backLabel} />

      {error && items.length > 0 && (
        <InlineAlert message={`${error} Showing the last loaded history.`} />
      )}
      {deleteError && (
        <InlineAlert message={deleteError} onDismiss={() => setDeleteError(null)} />
      )}

      <Card padding="none" className="overflow-hidden">
        {/*
          The toolbar row, the same shape every list table uses: the search box
          at the leading edge, the icon squares to its right, wrapping to a
          column below `sm` so the search keeps its width instead of being
          squeezed by the buttons.

          The card used to carry its own title line ("Sales comparison —
          generated insights"). It is gone at the Boss's request, and it is
          safe to drop because the screen is already named once, by the app
          toolbar above it — which is why the missing label there was worth
          fixing first: a page whose card title was removed and whose toolbar
          said "Dashboard" would have had no name at all.
        */}
        <CardHeader className="mb-0 border-b p-4">
          <div className={TOOLBAR_ROW_CLASS}>
            {/*
              Narrows the rows on screen, matching the values the table renders
              — the audit log's rule. No label of its own: `SearchInput`'s
              placeholder is the same on every list table, deliberately.
            */}
            <SearchInput
              className={TOOLBAR_SEARCH_WIDTH_CLASS}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {/*
              The refresh square, in the position every other list table's
              toolbar gives it. Disabled while a load is in flight, because
              unlike the other tables this header stays on screen — the button
              is the only thing that can report that a fetch is running.
            */}
            <Button
              type="button"
              variant="secondary"
              size="icon"
              disabled={isLoading}
              onClick={() => void refresh()}
              aria-label="Refresh"
              title="Refresh"
              className="shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
            {/*
              The delete square — icon-only, grey, the same tone as Cancel, the
              same geometry as the refresh square. Disabled with nothing ticked
              and its hover title says why, so the affordance is discoverable
              rather than appearing out of nowhere once a row is ticked.
            */}
            <Button
              type="button"
              variant="secondary"
              size="icon"
              disabled={selection.count === 0 || isDeleting}
              onClick={handleDeleteSelected}
              aria-label={
                selection.count > 0
                  ? `Delete ${selection.count} selected generated insight${selection.count === 1 ? '' : 's'}`
                  : 'Delete selected generated insights'
              }
              title={
                selection.count === 0
                  ? 'Tick the rows you want to delete first.'
                  : `Delete ${selection.count} generated insight${selection.count === 1 ? '' : 's'}`
              }
              className="shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {/* A refresh dims the rows rather than deleting the card. */}
          <div aria-busy={isLoading && items.length > 0} className={isLoading && items.length > 0 ? 'opacity-60' : undefined}>
            <TableContainer className="rounded-none border-0 bg-transparent">
              <Table compact>
                <colgroup>
                  <col style={{ width: '44px' }} />
                  <col style={{ width: '160px' }} />
                  <col style={{ width: '380px' }} />
                  <col style={{ width: '110px' }} />
                  <col style={{ width: 'min(160px, 18.62%)' }} />
                </colgroup>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableSelectHead>
                      <Checkbox
                        checked={selection.allSelected}
                        indeterminate={selection.isIndeterminate}
                        disabled={items.length === 0}
                        onChange={selection.toggleAll}
                        aria-label="Select all generated insights on this page"
                      />
                    </TableSelectHead>
                    {/*
                      When rows are ticked the header collapses to the
                      "# items selected" message (ERPNext item-list behaviour);
                      every column label disappears. colSpan 4 = the four data
                      columns.
                    */}
                    {selection.count === 0 ? (
                      <>
                        <TableHead>Generated</TableHead>
                        <TableHead>Overview</TableHead>
                        <TableHead className="text-right">Confidence</TableHead>
                        <TableHead>By</TableHead>
                      </>
                    ) : (
                      <TableHead colSpan={4} className="!font-medium">
                        {formatSelectedCount(selection.count)}
                      </TableHead>
                    )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow
                      key={row.record.id}
                      className="cursor-pointer"
                      onClick={() => setSelected(row.record)}
                    >
                      {/*
                        The tick lives in its own cell and swallows the click:
                        the row opens the report dialog, and a tick is not a
                        request to open it. Same guard every other table's
                        select column carries.
                      */}
                      <TableSelectCell onClick={(event) => event.stopPropagation()}>
                        <Checkbox
                          checked={selection.has(row.record.id)}
                          onChange={() => selection.toggle(row.record.id)}
                          aria-label={`Select the insight generated ${row.when}`}
                        />
                      </TableSelectCell>
                      <TableCell className="text-ink-gray-6" recordLabel="Generated" title={cellTitle('Generated', row.when)}>
                        {row.when}
                      </TableCell>
                      <TableCell className="text-ink-gray-8" recordLabel="Overview" recordPrimary title={cellTitle('Overview', row.overview)}>
                        <TableRecordButton className="text-ink-gray-8" onClick={() => setSelected(row.record)}>{row.overview}</TableRecordButton>
                      </TableCell>
                      <TableCell
                        className="text-right tabular-nums text-ink-gray-8"
                        recordLabel="Confidence" title={cellTitle('Confidence', row.confidence)}
                      >
                        {row.confidence}
                      </TableCell>
                      <TableCell className="text-ink-gray-8" recordLabel="By" title={cellTitle('By', row.by)}>
                        {row.by}
                      </TableCell>
                    </TableRow>
                  ))}
                  {/*
                    Two different nothings, said differently. "Nothing has been
                    generated" and "your search matched nothing" are opposite
                    facts — one means the history is empty, the other means it
                    is not — and a single message would send the reader looking
                    for a report that exists.
                  */}
                  {rows.length === 0 && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={5} className="whitespace-normal py-10 text-center text-sm text-ink-gray-6">
                        {debouncedSearch.trim()
                          ? 'No generated insights match your search.'
                          : 'No insights have been generated for this section yet.'}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>

            {total > pageSize && (
              <div className="border-t px-4 py-3">
                <Pagination page={page} limit={pageSize} total={total} onPageChange={setPage} />
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <InsightHistoryDetailModal record={selected} onClose={() => setSelected(null)} />

      {/*
        The confirm names every row, by when it was generated AND what it said.

        The stamp alone is not enough, and the live harness proved it: a batch of
        reports generated in the same minute shares one label, so a dialog
        listing twenty of them reads as twenty identical lines — which defeats
        the only reason the dialog exists (letting a person see exactly which
        rows are about to go). The overview is the report's own name.
      */}
      <DeleteConfirmModal
        isOpen={isDeleteModalOpen}
        itemLabels={recordsToDelete.map(recordLabel)}
        isBusy={isDeleting}
        onClose={() => {
          setIsDeleteModalOpen(false);
          setRecordsToDelete([]);
        }}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}

/**
 * How one saved report is named to a person: when it was generated, then what
 * it said.
 *
 * Both halves are load-bearing. The stamp says which generation it was; the
 * overview is the only thing that tells two reports generated minutes apart
 * apart. Used by the delete confirm and by the failure sentence, so a row is
 * called the same thing wherever it is mentioned.
 */
function recordLabel(record: InsightHistoryRecord): string {
  return `${formatInsightStamp(record.createdAt)} — ${record.report.overview}`;
}

/**
 * The way back to the section this history belongs to.
 *
 * A secondary button-style link to the section rather than the index, because
 * that is where the reader came from: "View History" sits on the section screen.
 */
function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <ButtonLink to={to}>
      {label}
    </ButtonLink>
  );
}
