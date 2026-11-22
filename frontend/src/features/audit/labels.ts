import type { BadgeVariant } from '../../shared/components/ui';
import { monthLabel } from '../../shared/lib/months';

/*
 * Every string the audit table shows, in one place.
 *
 * The log stores machine codes — `inventory.adjusted`, `assetSizeBytes`, a UUID
 * for the actor — because that is what a service can write cheaply and what an
 * index can sort. None of it is what a person reads. This module is the one
 * translation layer between the two, so the page itself never builds a display
 * string from a raw code.
 *
 * Two rules hold the whole file together:
 *
 * 1. **A code the app does not know must still read as English.** Both maps are
 *    `Record<string, string>` looked up with a fallback, never a union with a
 *    lookup that can miss: the backend can emit an action this frontend has not
 *    been updated for, and a row reading `inventory.adjusted` is worse than one
 *    reading "Inventory Adjusted".
 * 2. **Completeness is the point.** The previous filter lists named 13 of the
 *    33 actions and 6 of the 13 entity types, so most of what the log actually
 *    records could not be filtered for. The lists below were derived by grepping
 *    every `action:` and `entityType:` in `backend/src` plus the audit writes
 *    inside the SQL RPCs, which is where `order.created` and `transaction.voided`
 *    come from — they appear in no TypeScript file.
 */

/** Plain-English label for every action the backend can write. */
const ACTION_LABELS: Record<string, string> = {
  'auth.login_succeeded': 'Signed in',
  'auth.login_failed': 'Failed sign-in',
  'auth.logout': 'Signed out',
  'audit_log.deleted': 'Audit log event deleted',
  'customer.created': 'Customer created',
  'customer.updated': 'Customer updated',
  'customer.deleted': 'Customer deleted',
  'design.created': 'Design created',
  'design.updated': 'Design updated',
  'design.deleted': 'Design deleted',
  'design.asset_uploaded': 'Design file uploaded',
  'expense.created': 'Expense recorded',
  'expense.updated': 'Expense updated',
  'expense.deleted': 'Expense deleted',
  'inventory.created': 'Inventory item created',
  'inventory.updated': 'Inventory item updated',
  'inventory.deleted': 'Inventory item deleted',
  'inventory.adjusted': 'Stock adjusted',
  'inventory.asset_uploaded': 'Inventory file uploaded',
  'inventory_category.created': 'Inventory category created',
  'inventory_category.renamed': 'Inventory category renamed',
  'inventory_category.deleted': 'Inventory category deleted',
  'order.created': 'Order created',
  'order.updated': 'Order updated',
  'order.deleted': 'Order deleted',
  'order.archived': 'Order archived',
  'order.restored': 'Order restored',
  'order_payment.created': 'Payment recorded',
  'order_payment.deleted': 'Payment deleted',
  'settings.business_updated': 'Business settings updated',
  'settings.logo_uploaded': 'Business logo uploaded',
  'supplier.created': 'Supplier created',
  'supplier.updated': 'Supplier updated',
  'supplier.deleted': 'Supplier deleted',
  'transaction.created': 'Sale recorded',
  'transaction.voided': 'Sale voided',
  'transaction.deleted': 'Sale deleted',
  'transaction.archived': 'Sale archived',
  'transaction.restored': 'Sale restored',
  'user.created': 'User created',
  'user.updated': 'User updated',
  'user.deleted': 'User deleted',
  'user.provisioned': 'User provisioned',
  // A password change, split out from `user.updated` so the log can answer
  // "who reset whose password" — the one edit here that grants access to
  // somebody else's account.
  'user.password_reset': 'Password reset',
};

/** Plain-English label for every entity type the backend can write. */
const ENTITY_LABELS: Record<string, string> = {
  auth: 'Sign-in',
  audit_log: 'Audit Log Event',
  business_settings: 'Business Settings',
  customer: 'Customer',
  design: 'Design',
  design_asset: 'Design File',
  expense: 'Expense',
  inventory_asset: 'Inventory File',
  inventory_category: 'Inventory Category',
  inventory_item: 'Inventory Item',
  order: 'Order',
  order_payment: 'Payment',
  sales_transaction: 'Sale',
  supplier: 'Supplier',
  user: 'User',
};

/**
 * Metadata keys as a person would label them.
 *
 * These keys are camelCase field names straight out of the service that wrote
 * them. Most survive a mechanical split (`fileName` → "File Name"), but the ones
 * here do not, or say less than they could: `assetSizeBytes` is a file size, not
 * a byte count, and `orderId` names an order, not an "order id".
 */
const DETAIL_KEY_LABELS: Record<string, string> = {
  amount: 'Amount',
  deletedAction: 'Deleted Action',
  deletedAt: 'Deleted At',
  deletedEntityId: 'Deleted Record ID',
  deletedEntityType: 'Deleted Record Type',
  assetSizeBytes: 'Size',
  assetType: 'Type',
  branchId: 'Branch',
  businessName: 'Business',
  category: 'Category',
  customer: 'Customer',
  email: 'Email',
  fileName: 'File',
  name: 'Name',
  orderId: 'Order',
  quantity: 'Quantity',
  reason: 'Reason',
  role: 'Role',
  sku: 'SKU',
  status: 'Status',
};

/**
 * `inventory_item` → `Inventory Item`, `paperType` → `Paper Type`.
 *
 * Both separators matter. Metadata keys are camelCase, entity types are
 * snake_case, and splitting only the latter leaves `paperType` reading as
 * "PaperType" — which is the raw-code problem this module exists to remove, just
 * wearing a capital letter.
 */
function humanizeToken(token: string): string {
  const words = token
    // A lower/digit followed by a capital is a word boundary: `paperType`.
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  if (words === '') return token;
  return words
    .split(' ')
    .map((word) => (word === 'SKU' ? word : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ');
}

export function actionLabel(action: string): string {
  const known = ACTION_LABELS[action];
  if (known) return known;

  /*
   * Unknown action: `<entity>.<verb>`, e.g. a future `order.archived`. The
   * domain half is an entity type, so it goes through the same map the Entity
   * column uses — that way a new action and its entity can never disagree.
   */
  const [domain, ...rest] = action.split('.');
  const verb = rest.join('.');
  if (!verb) return humanizeToken(domain);
  return `${entityLabel(domain)} ${humanizeToken(verb)}`;
}

export function entityLabel(entityType: string): string {
  return ENTITY_LABELS[entityType] ?? humanizeToken(entityType);
}

/**
 * Colour for the action label. The six phase colours are reused to distinguish
 * common action groups, with red reserved for failed or destructive actions and
 * neutral for sign-in/out and unknown actions. Match specific verbs before
 * broader CRUD patterns so uploads, archive, and restore keep their own colours.
 */
export function actionTone(action: string): BadgeVariant {
  if (action.includes('.archived')) return 'purple';
  if (action.includes('.restored')) return 'teal';
  if (action.includes('uploaded') || action.includes('.adjusted')) return 'yellow';
  if (action.includes('.deleted') || action.includes('.voided') || action.includes('login_failed')) return 'red';
  if (action.includes('.created') || action.includes('.provisioned')) return 'green';
  if (action.includes('.updated') || action.includes('.renamed')) return 'blue';
  return 'neutral';
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return String(bytes);
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

function formatAmount(amount: number): string {
  // The app's money convention is the peso sign with two decimals.
  return `₱${amount.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDetailValue(key: string, value: unknown): string {
  if (value === null || value === undefined) return 'None';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') {
    if (key === 'assetSizeBytes') return formatFileSize(value);
    if (key === 'amount') return formatAmount(value);
    // A design's month is stored as `1`–`12`, so the log would otherwise read
    // "Month: 12" — a number where the reader expects a month.
    if (key === 'month') return monthLabel(value);
    return value.toLocaleString('en-PH');
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export interface DetailEntry {
  label: string;
  value: string;
}

/**
 * The metadata as labelled entries — one object per field.
 *
 * This is the real output; the flat string below is derived from it. The detail
 * dialog needs the entries separately so it can give each one its own line, and
 * the table needs them flat. Building the flat string independently would give
 * the two surfaces two chances to disagree about what a field is called.
 */
export function detailEntries(metadata: Record<string, unknown>): DetailEntry[] {
  return Object.entries(metadata).map(([key, value]) => ({
    label: DETAIL_KEY_LABELS[key] ?? humanizeToken(key),
    value: formatDetailValue(key, value),
  }));
}

/**
 * The metadata as one flat string of `"Label: value"` pairs.
 *
 * Deliberately one line and comma joined: a row in this table may never grow
 * past one line, so anything that does not fit is clipped by the browser and
 * carried in full by the cell's `title`. The value is still reachable — it just
 * is not allowed to push the row taller.
 */
export function formatDetails(metadata: Record<string, unknown>): string {
  return detailEntries(metadata)
    .map((entry) => `${entry.label}: ${entry.value}`)
    .join(', ');
}

const MS_PER_DAY = 86_400_000;

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/**
 * Two renderings of one timestamp, because they answer different questions.
 *
 * `short` is what the cell shows: it leads with "Today"/"Yesterday" so the
 * question someone actually asks of a log — *was this recent?* — is answered
 * without parsing a date. `full` is the exact timestamp for the tooltip.
 *
 * The time of day is never dropped from `short`, even for old rows: an audit
 * entry is read to find out when something happened, and a date alone cannot
 * answer that.
 */
export function formatWhen(iso: string): { short: string; full: string } {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return { short: '—', full: iso };

  const full = date.toLocaleString('en-PH', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

  const time = date.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', hour12: true });
  const now = new Date();
  const daysAgo = Math.round((startOfDay(now) - startOfDay(date)) / MS_PER_DAY);

  if (daysAgo === 0) return { short: `Today ${time}`, full };
  if (daysAgo === 1) return { short: `Yesterday ${time}`, full };
  if (daysAgo < 0) return { short: date.toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: '2-digit' }), full };

  // Within the current year the year is noise; across years it is load-bearing.
  if (date.getFullYear() === now.getFullYear()) {
    return { short: `${date.toLocaleDateString('en-PH', { month: 'short', day: '2-digit' })} ${time}`, full };
  }
  return { short: date.toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: '2-digit' }), full };
}

/**
 * Who did it, as a name rather than a UUID.
 *
 * `actorName` is resolved by the API from `profiles` at read time. Three cases,
 * and the order matters:
 *
 * - no `actorId` → the event had no human behind it, so "System";
 * - an `actorId` whose profile is gone → "Deleted user", which says *why* there
 *   is no name instead of showing a bare UUID;
 * - an `actorId` the name lookup did not resolve → the lookup is best-effort and
 *   never fails the request, so this looks identical to the case above and the
 *   viewer cannot tell them apart either. One label covers both. The UUID is not
 *   shown in the cell, but the Who tooltip carries it, because it is the only
 *   handle left for tracing that account.
 *
 * ⚠ Branch on `actorId`, never on `actorName`, to tell "system" from "unknown":
 * `actorName` is `null` in both.
 */
export function actorLabel(actorId: string | null, actorName: string | null): string {
  if (!actorId) return 'System';
  if (actorName) return actorName;
  return 'Deleted user';
}

/**
 * The branch a row happened in, as words.
 *
 * ⚠ This is the one label that must NOT fall back to anything visible-in-place.
 *
 * A null `branchId` means the branch is *unknown*, and unknown is deliberately not
 * the same as "the branch I am looking at". If this returned the reader's own
 * branch — or an empty string — the interface would be delivering the guess the
 * backend refused to make. That is why this returns an explicit marker.
 *
 * The three cases, and the order matters, exactly as in `actorLabel`:
 *
 * - `branchId` null → `Unknown`. No branch was ever recorded, or it could not be
 *   resolved for a historical row. The viewer says so rather than inventing one.
 * - `branchId` set, name resolved → the name.
 * - `branchId` set, name not resolved (the lookup is best-effort and never fails
 *   the request) → the raw id. It is ugly, but it is true, and it is the only
 *   handle left for tracing which branch the row belongs to.
 *
 * Branch on `branchId`, never on `branchName`: the name is `null` in the first and
 * third cases alike.
 */
export function branchLabel(branchId: string | null, branchName: string | null): string {
  if (!branchId) return 'Unknown';
  if (branchName) return branchName;
  return branchId;
}

/**
 * Whether a row's branch is unknown — so a caller can style it as a caveat.
 *
 * Kept next to `branchLabel` so the two cannot drift: a page that renders the
 * marker from one rule and colours it from another would eventually show the
 * marker in the ordinary colour, or an ordinary name in the caveat colour.
 */
export function isBranchUnknown(branchId: string | null): boolean {
  return branchId === null;
}

/**
 * The filter options, generated from the label maps so the two cannot drift.
 *
 * Previously these were two hand-written arrays that had silently fallen behind
 * the backend: they offered 13 of ~33 actions and 6 of 13 entities, so a user
 * seeing a "Design file uploaded" row had no way to filter down to it. Deriving
 * them means a new action is filterable the moment it is labelled.
 */
export function buildActionOptions(): { value: string; label: string }[] {
  return [
    { value: '', label: 'All Actions' },
    ...Object.entries(ACTION_LABELS)
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ];
}

export function buildEntityOptions(): { value: string; label: string }[] {
  return [
    { value: '', label: 'All Records' },
    ...Object.entries(ENTITY_LABELS)
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ];
}
