import { Button, Modal } from '../../../shared/components/ui';
import type { InsightHistoryRecord } from '@printsync/shared-types';
import { formatInsightStamp } from './analytics-types';

/**
 * The full text of one saved insight report.
 *
 * The table clips every row to one line — a rule worth keeping — so a report
 * is only readable in full here. This is the same division the audit log uses:
 * the row stays one line, and the dialog is where the clipping is undone.
 *
 * A dialog rather than an expandable row: a row that grows on click is a row
 * that is not one line, and that pattern was removed deliberately.
 */
export function InsightHistoryDetailModal({
  record,
  onClose,
}: {
  record: InsightHistoryRecord | null;
  onClose: () => void;
}) {
  return (
    <Modal
      isOpen={record !== null}
      onClose={onClose}
      title="Generated insight"
      maxWidth="max-w-[640px]"
      footer={
        <div className="flex justify-end">
          <Button type="button" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      {record && (
        <div className="space-y-4">
          <Field label="Generated">{formatInsightStamp(record.createdAt)}</Field>
          <Field label="Overview">{record.report.overview}</Field>
          <div>
            <div className="text-md text-ink-gray-6">Key Findings</div>
            <ul className="mt-1.5 list-disc space-y-1 pl-5 text-ink-gray-8">
              {record.report.keyFindings.map((finding) => (
                <li key={finding}>{finding}</li>
              ))}
            </ul>
          </div>
          <Field label="Risk / Watchout">{record.report.riskWatchout}</Field>
          <Field label="Recommended Action">{record.report.recommendedAction}</Field>
          <Field label="Confidence">
            {Math.max(0, Math.min(100, record.report.confidence)).toFixed(1)}%
          </Field>
        </div>
      )}
    </Modal>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-md text-ink-gray-6">{label}</div>
      <div className="mt-1.5 whitespace-pre-wrap break-words text-ink-gray-8">{children}</div>
    </div>
  );
}
