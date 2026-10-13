import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw } from '../../../shared/components/ui/icons';
import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { TableSkeleton } from '../../../shared/components/feedback/TableSkeleton';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  Pagination,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  cellTitle,
} from '../../../shared/components/ui';
import type { InsightFeature, InsightHistoryRecord } from '@printsync/shared-types';
import { InsightHistoryDetailModal } from '../components/InsightHistoryDetailModal';
import { formatInsightStamp } from '../components/analytics-types';
import { useInsightHistory } from '../hooks/useInsightHistory';
import { useAnalyticsScope } from '../hooks/useAnalyticsScope';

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
 */
export default function InsightHistoryPage({
  feature,
  title,
  backTo,
  backLabel,
}: {
  feature: InsightFeature;
  title: string;
  backTo: string;
  backLabel: string;
}) {
  const { branchScope } = useAnalyticsScope();
  const { items, total, page, pageSize, isLoading, error, setPage, refresh } = useInsightHistory(
    feature,
    branchScope,
  );
  const [selected, setSelected] = useState<InsightHistoryRecord | null>(null);

  const rows = useMemo(
    () =>
      items.map((record) => ({
        record,
        when: formatInsightStamp(record.createdAt),
        overview: record.report.overview,
        confidence: `${Math.max(0, Math.min(100, record.report.confidence)).toFixed(1)}%`,
        by: record.createdByName ?? '—',
      })),
    [items],
  );

  // Same guard shape as the audit log: only the FIRST paint is replaced by a
  // skeleton, so a refresh never unmounts the row the reader just clicked.
  if (isLoading && items.length === 0) {
    return (
      <div className="space-y-3">
        <BackLink to={backTo} label={backLabel} />
        <TableSkeleton columns={4} select={false} className="min-h-64" />
      </div>
    );
  }
  if (error && items.length === 0) {
    return (
      <div className="space-y-3">
        <BackLink to={backTo} label={backLabel} />
        <ErrorState message={error} onRetry={() => void refresh()} className="min-h-64" />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <BackLink to={backTo} label={backLabel} />

      <Card padding="none" className="overflow-hidden">
        <CardHeader className="mb-0 flex-col gap-3 border-b p-4 md:flex-row md:items-center md:justify-end">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <span className="text-sm font-semibold text-ink-gray-8">{title}</span>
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
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {/* A refresh dims the rows rather than deleting the card. */}
          <div aria-busy={isLoading && items.length > 0} className={isLoading && items.length > 0 ? 'opacity-60' : undefined}>
            <TableContainer className="rounded-none border-0 bg-transparent">
              <Table>
                <colgroup>
                  <col style={{ width: '160px' }} />
                  <col style={{ width: '380px' }} />
                  <col style={{ width: '110px' }} />
                  <col style={{ width: '160px' }} />
                </colgroup>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Generated</TableHead>
                    <TableHead>Overview</TableHead>
                    <TableHead className="text-right">Confidence</TableHead>
                    <TableHead>By</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow
                      key={row.record.id}
                      className="cursor-pointer"
                      onClick={() => setSelected(row.record)}
                    >
                      <TableCell className="text-ink-gray-6" title={cellTitle('Generated', row.when)}>
                        {row.when}
                      </TableCell>
                      <TableCell className="text-ink-gray-8" title={cellTitle('Overview', row.overview)}>
                        {row.overview}
                      </TableCell>
                      <TableCell
                        className="text-right tabular-nums text-ink-gray-8"
                        title={cellTitle('Confidence', row.confidence)}
                      >
                        {row.confidence}
                      </TableCell>
                      <TableCell className="text-ink-gray-8" title={cellTitle('By', row.by)}>
                        {row.by}
                      </TableCell>
                    </TableRow>
                  ))}
                  {rows.length === 0 && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={4} className="whitespace-normal py-10 text-center text-sm text-ink-gray-6">
                        No insights have been generated for this section yet.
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
    </div>
  );
}

/**
 * The way back to the section this history belongs to.
 *
 * Plain text and no glyph — the same rule `BackToAnalyticsLink` follows. It
 * leads to the section rather than the index because that is where the reader
 * came from: the panel's "View History" button sits on the section screen.
 */
function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <Link
      to={to}
      className="inline-block rounded-md text-xs text-ink-gray-6 underline-offset-2 hover:text-ink-gray-8 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-gray-10"
    >
      {label}
    </Link>
  );
}
