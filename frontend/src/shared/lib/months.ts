/**
 * Month names, for the one place the app stores a month as a number.
 *
 * A design's month is stored as `1`–`12` (see
 * `supabase/migrations/20261006000100_designs_month.sql`) so it sorts and groups
 * chronologically, and the spelling is a display concern. It lives in `shared`
 * rather than in `features/designs` because the audit log renders the same value
 * — `features/audit/labels.ts` turns the log's machine codes into words — and
 * features here do not import from one another.
 *
 * `DateField` keeps its own copy for the calendar's own use; that one is private
 * to the widget and never leaves it.
 */
export const MONTH_NAMES: readonly string[] = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** The em dash every empty cell in this app uses, so an unset month reads as one. */
const NO_MONTH = '—';

/**
 * The label for a stored month.
 *
 * Anything outside `1`–`12` reads as "no month" rather than throwing or printing
 * `undefined`: a value the column's check constraint should have made impossible
 * is still better rendered as blank than as a crash on a list screen.
 */
export function monthLabel(month: number | null | undefined): string {
  if (month == null) return NO_MONTH;
  return MONTH_NAMES[month - 1] ?? NO_MONTH;
}

/**
 * Reads a month out of a `<select>`'s string value, where `''` is the "no month"
 * option. Both design forms parse it, so the rule lives in one place.
 */
export function monthFromSelectValue(value: string): number | null {
  if (value === '') return null;
  const month = Number(value);
  return Number.isInteger(month) && month >= 1 && month <= 12 ? month : null;
}
