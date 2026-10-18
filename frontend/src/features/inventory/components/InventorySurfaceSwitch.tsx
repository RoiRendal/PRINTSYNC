import { SegmentedControl } from '../../../shared/components/ui';

/**
 * Which surface of the Inventory page is showing — the stock list or the
 * design repository.
 *
 * The switch itself is the one the page used to draw in its own row above both
 * surfaces. It moved into each surface's toolbar — a row of its own, above the
 * search / refresh / delete / add row — because the switch decides which
 * surface is on screen, so it belongs to that surface rather than to the page.
 * Both surfaces carry it: whoever is looking at one always has the way to the
 * other.
 *
 * It lives beside the stock tables rather than in `shared/components/ui`
 * because it is the Inventory page's switch, not a generic control — the URL
 * param it drives (`surface`) is owned by `InventoryPage`. `DesignRepository`
 * imports it from here for the same reason the POS catalog imports
 * `stockFigureClass` from this feature: the surface state cross the page's
 * boundary, and one copy of the options is one thing to keep in step.
 */
export type InventorySurface = 'inventory' | 'designs';

export function InventorySurfaceSwitch({
  value,
  onChange,
}: {
  value: InventorySurface;
  onChange: (surface: InventorySurface) => void;
}) {
  return (
    <SegmentedControl
      aria-label="Inventory view"
      value={value}
      // `useUrlFilter` deletes on its clear value, so passing the default back
      // is what clears the param — passing '' would store `?surface=`.
      onChange={onChange}
      /*
        `self-start` keeps the track at its own width. The toolbar header is a
        column, whose default `align-items: stretch` would otherwise pull the
        track across the whole card with the pills bunched at one end.
      */
      className="self-start"
      options={[
        { value: 'inventory', label: 'Stocks' },
        { value: 'designs', label: 'Designs' },
      ]}
    />
  );
}
