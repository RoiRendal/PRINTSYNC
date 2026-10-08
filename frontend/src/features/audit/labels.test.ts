import { describe, expect, it } from 'vitest';

import {
  actionLabel,
  actionTone,
  actorLabel,
  buildActionOptions,
  buildEntityOptions,
  entityLabel,
  formatDetails,
  formatWhen,
} from './labels';

describe('audit/labels — actionLabel', () => {
  it('names the actions the backend writes', () => {
    expect(actionLabel('inventory.adjusted')).toBe('Stock adjusted');
    expect(actionLabel('settings.business_updated')).toBe('Business settings updated');
    expect(actionLabel('auth.login_failed')).toBe('Failed sign-in');
    expect(actionLabel('design.asset_uploaded')).toBe('Design file uploaded');
  });

  /**
   * The load-bearing case. The backend can emit an action this frontend has not
   * been updated for, and a row showing `order.reopened` is the exact thing this
   * module exists to prevent — so the fallback must be English, never the code.
   *
   * ⚠ These two verbs must stay OUT of the label map. `order.archived` was the
   * example here until archiving was added, at which point this test correctly
   * started failing: it is a check on the fallback, not on that action's wording.
   */
  it('falls back to English for an action it does not know', () => {
    expect(actionLabel('order.reopened')).toBe('Order Reopened');
    expect(actionLabel('supplier.price_list_updated')).toBe('Supplier Price List Updated');
  });

  it('routes the entity half of an unknown action through the entity map', () => {
    // `inventory_item` is a known entity, so a new verb on it still agrees with
    // what the Record column would have called the same thing.
    expect(actionLabel('inventory_item.recounted')).toBe('Inventory Item Recounted');
  });

  it('does not throw on a code with no verb', () => {
    expect(actionLabel('mystery')).toBe('Mystery');
  });
});

describe('audit/labels — entityLabel', () => {
  it('names the entity types the backend writes', () => {
    expect(entityLabel('inventory_item')).toBe('Inventory Item');
    expect(entityLabel('order_payment')).toBe('Payment');
    expect(entityLabel('sales_transaction')).toBe('Sale');
    expect(entityLabel('inventory_asset')).toBe('Inventory File');
  });

  it('capitalises an unknown type instead of showing snake_case', () => {
    expect(entityLabel('price_list')).toBe('Price List');
  });
});

describe('audit/labels — actionTone', () => {
  it('red for destructive and failed events', () => {
    expect(actionTone('customer.deleted')).toBe('red');
    expect(actionTone('transaction.voided')).toBe('red');
    expect(actionTone('auth.login_failed')).toBe('red');
  });

  it('green for creation, accent for change', () => {
    expect(actionTone('order.created')).toBe('green');
    expect(actionTone('user.provisioned')).toBe('green');
    expect(actionTone('inventory.adjusted')).toBe('accent');
    expect(actionTone('design.asset_uploaded')).toBe('accent');
  });

  /**
   * Regression guard. Purple is being retired across the app, but the audit
   * "settings" tone is one of the uses the Boss kept explicitly. An app-wide
   * sweep that "finishes the job" would change this line — which is why the test
   * names it rather than leaving it implicit.
   */
  it('keeps settings purple, by explicit choice', () => {
    expect(actionTone('settings.business_updated')).toBe('purple');
    expect(actionTone('settings.logo_uploaded')).toBe('purple');
  });

  it('gives a brand-new action a tone without anyone editing this file', () => {
    expect(actionTone('order.archived')).toBe('neutral');
  });
});

describe('audit/labels — formatDetails', () => {
  it('relabels code keys and formats values', () => {
    // 125.39 KB, rounded because the value is >= 10 — a file size is read for
    // its magnitude, and "125.4 KB" implies a precision nobody needs.
    expect(formatDetails({ fileName: 'logo.png', assetSizeBytes: 128_400 })).toBe('File: logo.png, Size: 125 KB');
    expect(formatDetails({ amount: 1500 })).toBe('Amount: ₱1,500.00');
    expect(formatDetails({ status: 'Printing' })).toBe('Status: Printing');
  });

  it('formats small and large byte counts readably', () => {
    expect(formatDetails({ assetSizeBytes: 900 })).toBe('Size: 900 B');
    expect(formatDetails({ assetSizeBytes: 1024 })).toBe('Size: 1.0 KB');
    expect(formatDetails({ assetSizeBytes: 5 * 1024 * 1024 })).toBe('Size: 5.0 MB');
  });

  it('renders non-string values as words, not as code', () => {
    expect(formatDetails({ isCustom: true })).toBe('Is Custom: Yes');
    expect(formatDetails({ reason: null })).toBe('Reason: None');
    expect(formatDetails({ quantity: 2400 })).toBe('Quantity: 2,400');
  });

  it('spells out a design month instead of printing its number', () => {
    // The log stores the month as `1`–`12`, so without this the row a shop owner
    // reads would say "Month: 12".
    expect(formatDetails({ month: 12 })).toBe('Month: December');
    expect(formatDetails({ month: 1 })).toBe('Month: January');
    // A cleared month is a null, which the shared formatter already calls "None".
    expect(formatDetails({ month: null })).toBe('Month: None');
  });

  it('leaves an unlabelled key humanised rather than raw', () => {
    expect(formatDetails({ paperType: 'Glossy' })).toBe('Paper Type: Glossy');
  });

  it('returns an empty string for empty metadata, so the cell shows its dash', () => {
    expect(formatDetails({})).toBe('');
  });
});

describe('audit/labels — formatWhen', () => {
  /** Builds an ISO string `daysAgo` calendar days back, at a fixed time. */
  function daysAgoAt(daysAgo: number, hour: number, minute: number): string {
    const d = new Date();
    d.setDate(d.getDate() - daysAgo);
    d.setHours(hour, minute, 0, 0);
    return d.toISOString();
  }

  it('leads with Today / Yesterday so recency needs no parsing', () => {
    expect(formatWhen(daysAgoAt(0, 7, 5)).short).toMatch(/^Today /);
    expect(formatWhen(daysAgoAt(1, 7, 5)).short).toMatch(/^Yesterday /);
  });

  it('keeps the time of day on older rows — a date alone cannot say when', () => {
    expect(formatWhen(daysAgoAt(3, 7, 5)).short).toMatch(/7:05/);
  });

  it('keeps the exact timestamp available for the tooltip', () => {
    const { full } = formatWhen(daysAgoAt(0, 7, 5));
    expect(full).toMatch(/\d{4}/);
    expect(full).toMatch(/\d{2}:\d{2}:\d{2}/);
  });

  it('does not throw on an unparseable value', () => {
    expect(formatWhen('not-a-date').short).toBe('—');
  });
});

describe('audit/labels — actorLabel', () => {
  it('shows the resolved name', () => {
    expect(actorLabel('uuid-1', 'Maria Santos')).toBe('Maria Santos');
  });

  it('says System when there was no actor at all', () => {
    expect(actorLabel(null, null)).toBe('System');
  });

  /**
   * Ordering guard: `actorName` is null for BOTH "no actor" and "actor with no
   * name", so the caller must branch on `actorId`. This asserts the two inputs
   * that share a null name still produce different labels.
   */
  it('says Deleted user rather than a UUID when the profile is gone', () => {
    expect(actorLabel('uuid-1', null)).toBe('Deleted user');
    expect(actorLabel('uuid-1', null)).not.toBe(actorLabel(null, null));
  });
});

describe('audit/labels — filter options', () => {
  /**
   * The bug this replaces: the options were hand-written and had drifted to 13
   * of ~33 actions, so most of what the log records could not be filtered for.
   * Deriving them from the label maps is what keeps that from recurring.
   */
  it('offers a filter for every labelled action and entity', () => {
    const actions = buildActionOptions();
    const entities = buildEntityOptions();

    // "All Actions" / "All Records" plus one entry per label. The count is the
    // point: adding an action to ACTION_LABELS without adding its filter would
    // silently make it unfilterable, which is the drift this test replaced.
    expect(actions).toHaveLength(41);
    expect(entities).toHaveLength(14);
    expect(actions[0]).toEqual({ value: '', label: 'All Actions' });
  });

  it('sorts alphabetically and keeps the All choice first', () => {
    const [, second, third] = buildActionOptions();
    expect(second.label.localeCompare(third.label)).toBeLessThanOrEqual(0);
  });

  it('labels options in English rather than with the raw code', () => {
    const designUpload = buildActionOptions().find((o) => o.value === 'design.asset_uploaded');
    expect(designUpload?.label).toBe('Design file uploaded');
  });
});
