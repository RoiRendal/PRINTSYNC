import { SegmentedControl } from '../../../../shared/components/ui';

/**
 * Which list the Orders page is showing.
 *
 * The switch itself is the one the page used to draw in its own row above the
 * three tables. It moved into the tables' toolbars — a row of its own, above
 * the search / refresh / delete / add row — because the switch decides which
 * table is on screen, so it belongs to that table rather than to the page.
 *
 * It is a component rather than three copies of the same options because all
 * three tables render it identically: a second copy would be a second thing to
 * keep in step, and this switch decides which records the user is looking at.
 */
export type OrderListView = 'custom' | 'retail' | 'archived';

export function OrderListSwitch({
  value,
  onChange,
}: {
  value: OrderListView;
  onChange: (view: OrderListView) => void;
}) {
  return (
    <SegmentedControl
      aria-label="Order list"
      size="sm"
      value={value}
      onChange={onChange}
      /*
        `self-start` keeps the track at its own width. The toolbar header is a
        column, whose default `align-items: stretch` would otherwise pull the
        track across the whole card with the pills bunched at one end.
      */
      className="self-start"
      options={[
        { value: 'custom', label: 'Custom Orders' },
        { value: 'retail', label: 'Retail Sales' },
        { value: 'archived', label: 'Archived' },
      ]}
    />
  );
}
