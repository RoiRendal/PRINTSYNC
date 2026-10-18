import type { PrintType } from '../types';

/**
 * How a printing process is written for a person.
 *
 * One label table, because the till's picker and the printed job ticket must
 * agree: a slip that says "DTF" while the dropdown said "Direct to Film" would
 * read as two different processes to the shop floor. `DTF` stays an acronym —
 * the Boss's vocabulary — rather than being expanded into words nobody says.
 */
export const PRINT_TYPE_LABELS: Record<PrintType, string> = {
  sublimation: 'Sublimation',
  dtf: 'DTF',
};

/** The label for a process, or `''` when the line carries none. */
export function printTypeLabel(type: PrintType | undefined): string {
  return type ? PRINT_TYPE_LABELS[type] : '';
}

/**
 * The picker's options, in the order the till offers them.
 *
 * The blank value is first and reads as words — "No printing" — because a line
 * that is not printed is a real answer, not a missing one, and an empty option
 * would look like an unset field the cashier forgot to fill in.
 */
export const PRINT_TYPE_OPTIONS: ReadonlyArray<{ value: PrintType | ''; label: string }> = [
  { value: '', label: 'No printing' },
  { value: 'sublimation', label: PRINT_TYPE_LABELS.sublimation },
  { value: 'dtf', label: PRINT_TYPE_LABELS.dtf },
];
