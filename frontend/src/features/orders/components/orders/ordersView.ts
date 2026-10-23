import type { ViewShape } from '../../../../shared/components/ui';

/**
 * The shapes the Orders board can be drawn in.
 *
 * One list, three surfaces: the table, a month and a week are the same records
 * read three ways, so both pickers offer the SAME set. Two literal arrays would
 * drift the moment one of them grew a shape — and the one that fell behind would
 * be a picker whose menu disagreed with the other screen's.
 *
 * `parseViewShape` is given this set at the page, so a bookmark carrying a shape
 * this board cannot draw (`?layout=image`) falls back to the table instead of
 * handing the page a renderer it does not have.
 */
export const ORDER_VIEW_SHAPES: readonly ViewShape[] = ['list', 'month', 'week'];
