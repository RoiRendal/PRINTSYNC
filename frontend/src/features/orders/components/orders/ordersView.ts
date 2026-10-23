import type { ViewShape } from '../../../../shared/components/ui';

/**
 * The shapes the Orders board can be drawn in.
 *
 * One list, two surfaces: the table and the calendar are the same records read
 * two ways, so both pickers offer the SAME set. Two literal arrays would drift
 * the moment one of them grew a shape — which is exactly what happens when the
 * week view lands, and it should be one edit.
 *
 * `parseViewShape` is given this set at the page, so a bookmark carrying a shape
 * this board cannot draw (`?layout=image`) falls back to the table instead of
 * handing the page a renderer it does not have.
 */
export const ORDER_VIEW_SHAPES: readonly ViewShape[] = ['list', 'month'];
