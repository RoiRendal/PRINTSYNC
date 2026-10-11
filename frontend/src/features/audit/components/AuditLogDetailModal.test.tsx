import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { AuditLogDetailModal } from './AuditLogDetailModal';
import type { AuditLogRecord } from '../types';

const BRANCH_ID = 'b0000000-0000-0000-0000-00000000000a';

const RECORD: AuditLogRecord = {
  id: 'audit-1',
  actorId: '11111111-2222-3333-4444-555555555555',
  actorName: 'Maria Santos',
  action: 'inventory.adjusted',
  entityType: 'inventory_item',
  entityId: '8b2f3c1a-9999-8888-7777-666666666666',
  entityName: 'Bond Paper A4',
  metadata: { quantity: 12, reason: 'Annual stock count correction for the Balayan storeroom' },
  ipAddress: '203.0.113.9',
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) PrintSyncTill/1.0',
  branchId: BRANCH_ID,
  branchName: 'Balayan',
  createdAt: '2026-10-06T07:19:09.000Z',
};

function renderModal(log: AuditLogRecord | null) {
  return render(<AuditLogDetailModal log={log} onClose={() => {}} />);
}

describe('AuditLogDetailModal', () => {
  it('renders nothing while no row is selected', () => {
    const { container } = renderModal(null);
    expect(container).toBeEmptyDOMElement();
  });

  /**
   * The point of the dialog. Every column is clipped to keep table rows one line
   * high, so a long value is unreadable in the row — this is the one place the
   * full text is retrievable.
   */
  it('shows a long value in full rather than clipped', () => {
    renderModal(RECORD);
    expect(
      screen.getByText('Annual stock count correction for the Balayan storeroom'),
    ).toBeTruthy();
  });

  it('shows the record name and keeps the raw identifier beside it', () => {
    renderModal(RECORD);
    expect(screen.getByText('Bond Paper A4')).toBeTruthy();
    expect(screen.getByText('8b2f3c1a-9999-8888-7777-666666666666')).toBeTruthy();
  });

  it('shows the actor name and keeps their id', () => {
    renderModal(RECORD);
    expect(screen.getByText('Maria Santos')).toBeTruthy();
    expect(screen.getByText('11111111-2222-3333-4444-555555555555')).toBeTruthy();
  });

  /**
   * IP address and user agent are written on every audit row and are shown
   * nowhere else in the app. They are the fields that make an audit trail
   * investigable, so this dialog is where they surface.
   */
  it('surfaces the source — address and device — which no table shows', () => {
    renderModal(RECORD);
    expect(screen.getByText('203.0.113.9')).toBeTruthy();
    expect(screen.getByText('Mozilla/5.0 (Windows NT 10.0; Win64; x64) PrintSyncTill/1.0')).toBeTruthy();
  });

  it('keeps the raw action code, which is what a filter and a grep use', () => {
    renderModal(RECORD);
    expect(screen.getByText('inventory.adjusted')).toBeTruthy();
  });

  it('says so when an entry recorded no details', () => {
    renderModal({ ...RECORD, metadata: {} });
    expect(screen.getByText('No additional details recorded.')).toBeTruthy();
  });

  /**
   * The branch the row happened in, with the raw id kept beside a resolved name
   * for the same reason the actor's id is — the name is recognisable, the id
   * survives a rename.
   */
  it('shows the branch name and keeps its id', () => {
    renderModal(RECORD);
    expect(screen.getByText('Balayan')).toBeTruthy();
    expect(screen.getByText(BRANCH_ID)).toBeTruthy();
  });

  /**
   * NEGATIVE TEST — the whole point of the Wave 4 output rule.
   *
   * A null branch must render as an explicit caveat, not as a blank line and not
   * as whatever branch the reader is looking from. A blank reads as "none"; a
   * borrowed name would be a guess the backend refused to make. This asserts the
   * marker IS shown and the explanation IS given.
   */
  it('states an unknown branch instead of leaving it blank', () => {
    renderModal({ ...RECORD, branchId: null, branchName: null });
    expect(screen.getByText('Unknown', { exact: false })).toBeTruthy();
    expect(screen.getByText('No branch was recorded for this entry.')).toBeTruthy();
  });

  /**
   * The other half of the same rule. An unresolved name (the lookup is
   * best-effort and never fails the request) must fall back to the raw id — and
   * crucially must NOT be reported as "Unknown", which would be a lie: we do
   * know which branch, we just cannot name it.
   */
  it('falls back to the raw branch id when the name could not be resolved', () => {
    renderModal({ ...RECORD, branchName: null });
    expect(screen.getByText(BRANCH_ID)).toBeTruthy();
    expect(screen.queryByText('Unknown', { exact: false })).toBeNull();
  });

  /**
   * A system event has no actor and may have no target — a row must still be
   * readable, not a stack of blanks.
   */
  it('reads sensibly for a system event with no actor and no record', () => {
    renderModal({
      ...RECORD,
      actorId: null,
      actorName: null,
      entityId: null,
      entityName: null,
      metadata: {},
    });
    expect(screen.getByText('System')).toBeTruthy();
    expect(screen.getByText('No specific record')).toBeTruthy();
  });
});
