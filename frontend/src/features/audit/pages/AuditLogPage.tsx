import { useMemo, useState } from 'react';
import { RefreshCw } from '../../../shared/components/ui/icons';
import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { TableSkeleton } from '../../../shared/components/feedback/TableSkeleton';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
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
  cellTitle,
} from '../../../shared/components/ui';
import type { BadgeVariant } from '../../../shared/components/ui';
import { TOOLBAR_ROW_CLASS, TOOLBAR_SEARCH_WIDTH_CLASS } from '../../../shared/lib/toolbar';
import { useAuditLogs } from '../hooks/useAuditLogs';
import type { AuditLogRecord } from '../types';
import {
  actionLabel,
  actionTone,
  actorLabel,
  buildActionOptions,
  buildEntityOptions,
  entityLabel,
  formatDetails,
  formatWhen,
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
  entityLabelText: string;
  entityText: string;
  actorText: string;
  /** Carries the UUID when there is no name to show, so it is not lost. */
  actorTitle: string;
  details: string;
  haystack: string;
}

function toRow(log: AuditLogRecord): AuditRow {
  const when = formatWhen(log.createdAt);
  const actionText = actionLabel(log.action);
  const entityLabelText = entityLabel(log.entityType);
  const entityText = log.entityId ? `${entityLabelText} ${log.entityId}` : entityLabelText;
  const actorText = actorLabel(log.actorId, log.actorName);
  const details = formatDetails(log.metadata);

  // The raw metadata goes in as well as the formatted line: a search for a code
  // the label map renamed (`assetSizeBytes`) should still find its row.
  const haystack = [
    when.short,
    when.full,
    actionText,
    log.action,
    entityText,
    actorText,
    log.actorId ?? '',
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
    entityLabelText,
    entityText,
    actorText,
    actorTitle: log.actorId && !log.actorName ? `${actorText} (${log.actorId})` : actorText,
    details,
    haystack,
  };
}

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

  const rows = useMemo(() => items.map(toRow), [items]);

  const filteredRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) => row.haystack.includes(query));
  }, [rows, search]);

  /* Audit Log is the one list table with no checkbox column — nothing in the log
     is deletable — so the skeleton drops the select column with it. */
  if (isLoading && items.length === 0) return <TableSkeleton columns={5} select={false} className="min-h-64" />;
  if (error) return <ErrorState message={error} onRetry={refresh} className="min-h-64" />;

  return (
    <div className="space-y-5">
      <Card padding="none" className="overflow-hidden">
            <CardHeader className="mb-0 flex-col gap-3 border-b p-4 md:flex-row md:items-center md:justify-end">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                {/*
                  Search and Refresh are one group, then the two filters — the
                  refresh sits on the right of the search box, the position this
                  page's toolbar controls take. It is disabled while a load is in
                  flight because, unlike the other list tables whose whole toolbar
                  is replaced by a skeleton, this header stays on screen: the
                  button is the only thing that can report that a fetch is running.

                  The wrapper is the shared toolbar row now. It used to be a bare
                  `flex w-full gap-2` with a `sm:max-w-xs` cap and no `sm:flex-row`
                  — so on a mid-width screen the search box and Refresh stacked
                  into two rows instead of sitting side by side, while every other
                  table's toolbar stayed one row.
                */}
                <div className={TOOLBAR_ROW_CLASS}>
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
                </div>
                {/*
                  Both filter lists are generated from the label maps, so an
                  action that can be shown can also be filtered for. They used to
                  be hand-written and had fallen to 13 of ~33 actions and 6 of 13
                  entity types — a user looking at a "Design file uploaded" row
                  had no way to narrow the log down to it.
                */}
                <div className="flex gap-2">
                  <Select value={actionFilter} onChange={(e) => { setActionFilter(e.target.value); setPage(1); }}>
                    {ACTION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </Select>
                  <Select value={entityTypeFilter} onChange={(e) => { setEntityTypeFilter(e.target.value); setPage(1); }}>
                    {ENTITY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </Select>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <TableContainer className="rounded-none border-0 bg-transparent">
                <Table>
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
                    <col style={{ width: '140px' }} />
                    <col style={{ width: '180px' }} />
                    <col style={{ width: '190px' }} />
                    <col style={{ width: '150px' }} />
                    <col style={{ width: '300px' }} />
                  </colgroup>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>When</TableHead>
                      <TableHead>What Happened</TableHead>
                      <TableHead>Record</TableHead>
                      <TableHead>Who</TableHead>
                      <TableHead>Details</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredRows.map((row) => (
                      <TableRow key={row.log.id}>
                        <TableCell className="text-app-text-muted dark:text-zinc-500" title={cellTitle('When', row.whenFull)}>
                          {row.whenShort}
                        </TableCell>
                        <TableCell title={cellTitle('What Happened', row.actionText)}>
                          <ActionBadge action={row.log.action} label={row.actionText} />
                        </TableCell>
                        {/*
                          The record is its type plus its identifier. Both are
                          rendered whole and left to the browser to clip — the
                          tooltip carries the full string, so an operator can still
                          copy a complete reference off the row.
                        */}
                        <TableCell title={cellTitle('Record', row.entityText)}>
                          <span className="text-app-ink dark:text-zinc-200">
                            {row.entityLabelText}
                          </span>
                          {row.log.entityId && (
                            <span className="ml-1.5 text-app-text-muted dark:text-zinc-500">
                              {row.log.entityId}
                            </span>
                          )}
                        </TableCell>
                        {/*
                          Who, as a person. Resolved by the API from `profiles` at
                          read time, so the log shows who that account is NOW
                          rather than whoever it was when the row was written.
                        */}
                        <TableCell className="text-app-ink dark:text-zinc-200" title={cellTitle('Who', row.actorTitle)}>
                          {row.actorText}
                        </TableCell>
                        <TableCell title={cellTitle('Details', row.details)}>
                          {row.details ? (
                            <span className="text-app-text-muted dark:text-zinc-400">{row.details}</span>
                          ) : (
                            <span className="text-app-text-muted dark:text-zinc-500">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                    {filteredRows.length === 0 && (
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={5} className="whitespace-normal py-10 text-center text-sm text-app-text-muted dark:text-zinc-500">
                          No audit events match your search or filters.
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
              {total > pageSize && (
                <div className="border-t px-4 py-3">
                  <Pagination page={page} limit={pageSize} total={total} onPageChange={setPage} />
                </div>
              )}
            </CardContent>
          </Card>
    </div>
  );
}
