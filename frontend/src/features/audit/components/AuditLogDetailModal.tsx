import type { ReactNode } from 'react';
import { Modal } from '../../../shared/components/ui';
import type { AuditLogRecord } from '../types';
import {
  actionLabel,
  actorLabel,
  branchLabel,
  detailEntries,
  entityLabel,
  formatWhen,
  isBranchUnknown,
} from '../labels';

/*
 * The full text of one audit row.
 *
 * Every column in the table is clipped to keep rows one line high, which is a
 * rule worth keeping — but it means a long value is unreadable in place. This
 * dialog is where the clipping is undone: each field gets its own line and
 * wraps freely.
 *
 * ⚠ This is NOT the expandable-row pattern that was deliberately removed.
 * `MetadataPreview` grew the ROW itself on click, and a row that grows on click
 * is a row that is not one line. A dialog is a separate surface; the row it
 * belongs to is untouched.
 *
 * Two fields appear here that appear nowhere else in the app: IP address and
 * device. Both are captured on every write and were previously only reachable
 * by querying the table — which for an audit trail is the whole point of
 * recording them.
 */

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      {/* Form-label role: 13px / 420 / muted. `text-md` is the 13px step. */}
      <div className="text-md text-ink-gray-6">{label}</div>
      {/* `break-words` matters: a UUID, a user-agent string and a long file name
          all have no break opportunity, so without it they overflow the panel. */}
      <div className="mt-1.5 whitespace-pre-wrap break-words text-ink-gray-8">{children}</div>
    </div>
  );
}

function DetailBody({ log }: { log: AuditLogRecord }) {
  const when = formatWhen(log.createdAt);
  const typeLabel = entityLabel(log.entityType);
  const actor = actorLabel(log.actorId, log.actorName);
  const branch = branchLabel(log.branchId, log.branchName);
  const branchUnknown = isBranchUnknown(log.branchId);
  const entries = detailEntries(log.metadata);
  const hasSource = Boolean(log.ipAddress || log.userAgent);

  return (
    <div className="space-y-4">
      <Field label="When">{when.full}</Field>

      <Field label="What Happened">
        {actionLabel(log.action)}
        {/*
          The raw code, because it is what a developer greps for and what the
          API filters on. It is the one place in the app where showing a machine
          code is correct — the reader here is trying to match a row to a source.
        */}
        <span className="ml-2 text-ink-gray-6">{log.action}</span>
      </Field>

      <Field label="Record">
        {typeLabel}
        {log.entityName && <span className="ml-2">{log.entityName}</span>}
        {log.entityId && (
          <span className="ml-2 text-ink-gray-6">{log.entityId}</span>
        )}
        {!log.entityId && !log.entityName && (
          <span className="ml-2 text-ink-gray-6">No specific record</span>
        )}
      </Field>

      <Field label="Who">
        {actor}
        {log.actorId && <span className="ml-2 text-ink-gray-6">{log.actorId}</span>}
      </Field>

      {/*
        The branch the row happened in.

        ⚠ An unknown branch is stated in words, and the raw id is shown beside a
        resolved name for the same reason the actor UUID is: the name is what a
        person recognises, the id is what survives a rename. Unlike the other
        fields, a null here must NOT degrade to a blank line — blank reads as
        "not applicable", and the truthful answer is "we do not know". The modal
        is also the only place the caveat can be explained in full.
      */}
      <Field label="Branch">
        {branchUnknown ? (
          <span className="text-ink-gray-6">
            Unknown
            <span className="ml-2">No branch was recorded for this entry.</span>
          </span>
        ) : (
          <>
            {branch}
            {log.branchName && log.branchId && (
              <span className="ml-2 text-ink-gray-6">{log.branchId}</span>
            )}
          </>
        )}
      </Field>

      <div>
        <div className="text-md text-ink-gray-6">Details</div>
        {entries.length === 0 ? (
          <div className="mt-1.5 text-ink-gray-6">No additional details recorded.</div>
        ) : (
          <dl className="mt-1.5 space-y-1.5">
            {entries.map((entry) => (
              <div key={entry.label} className="flex flex-wrap gap-x-2">
                <dt className="text-ink-gray-6">{entry.label}:</dt>
                <dd className="min-w-0 break-words text-ink-gray-8">{entry.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      {hasSource && (
        <Field label="Source">
          <div className="space-y-1">
            {log.ipAddress && <div>{log.ipAddress}</div>}
            {log.userAgent && (
              <div className="text-ink-gray-6">{log.userAgent}</div>
            )}
          </div>
        </Field>
      )}
    </div>
  );
}

export function AuditLogDetailModal({
  log,
  onClose,
}: {
  log: AuditLogRecord | null;
  onClose: () => void;
}) {
  return (
    <Modal isOpen={log !== null} onClose={onClose} title="Audit entry" maxWidth="max-w-[575px]">
      {log && <DetailBody log={log} />}
    </Modal>
  );
}
