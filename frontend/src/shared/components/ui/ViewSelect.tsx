import { DropdownMenu } from './DropdownMenu';
import type { DropdownOption } from './DropdownMenu';

/**
 * The shapes a list surface can be drawn in.
 *
 * One vocabulary for every surface on purpose: the stock list, the design
 * repository, the till's catalogue and now the orders board all offer the same
 * picker, and a surface should not be able to invent its own name for "the
 * table". Adding a shape here is a contract change, not a local decision — which
 * is why `parseViewShape` takes the set a surface actually offers (see below).
 */
export type ViewShape = 'list' | 'image' | 'month' | 'week';

/**
 * What each shape is called, in the menu and in the trigger.
 *
 * A map rather than an ordered list, because the order is the caller's: a
 * surface offers the shapes it can draw, in the order it wants them read.
 */
const VIEW_LABELS: Record<ViewShape, string> = {
  list: 'List View',
  image: 'Image View',
  month: 'Month View',
  week: 'Week View',
};

/**
 * The shapes a surface offers when it does not say.
 *
 * `list` and `image` are the original pair — the stock list, the design
 * repository and the till's catalogue. A surface that can draw a calendar passes
 * its own set, so it can never be handed a shape it has no renderer for.
 */
export const DEFAULT_VIEW_SHAPES: readonly ViewShape[] = ['list', 'image'];

/**
 * Read a view out of the URL, or fall back.
 *
 * Every surface persists its choice with `useUrlFilter` and every surface has to
 * deal with the same three cases — a valid value, an absent param, and a stale
 * bookmark carrying something that was never a view.
 *
 * `allowed` is what keeps a stale bookmark honest: `?stockView=month` is a real
 * value of the vocabulary, but the stock list has no calendar, so it falls back
 * rather than rendering nothing. Without the allowlist, extending the vocabulary
 * for one surface would have silently changed the meaning of a bad URL on the
 * other three.
 */
export function parseViewShape(
  raw: string | null | undefined,
  fallback: ViewShape,
  allowed: readonly ViewShape[] = DEFAULT_VIEW_SHAPES,
): ViewShape {
  return allowed.includes(raw as ViewShape) ? (raw as ViewShape) : fallback;
}

export interface ViewSelectProps {
  value: ViewShape;
  onChange: (value: ViewShape) => void;
  /** e.g. "Stock view" — what is being chosen, not what is chosen. */
  ariaLabel: string;
  /**
   * The shapes this surface can draw, in the order the menu should read them.
   * Defaults to the original list/image pair, so every existing caller is
   * unchanged.
   */
  shapes?: readonly ViewShape[];
  className?: string;
}

/**
 * The view picker — ERPNext's `ListViewSelect`, in PrintSync's terms.
 *
 * The trigger shows the CURRENT shape as words plus a chevron; the menu lists
 * every shape the surface offers and marks the chosen one. There is deliberately
 * **no icon in the trigger**: ERPNext pairs a glyph with the label, but
 * PrintSync's rule is that a glyph beside a visible label saying the same thing
 * is decoration, and this app removes those. The chevron stays because it is not
 * decoration — it is the only thing marking this as a control that opens.
 *
 * Which shape is the default is the caller's decision, not this component's: the
 * stock list defaults to the table, the design repository to the grid.
 */
export function ViewSelect({
  value,
  onChange,
  ariaLabel,
  shapes = DEFAULT_VIEW_SHAPES,
  className,
}: ViewSelectProps) {
  const options: readonly DropdownOption<ViewShape>[] = shapes.map((shape) => ({
    value: shape,
    label: VIEW_LABELS[shape],
  }));

  return (
    <DropdownMenu
      value={value}
      options={options}
      onChange={onChange}
      ariaLabel={ariaLabel}
      className={className}
    />
  );
}
