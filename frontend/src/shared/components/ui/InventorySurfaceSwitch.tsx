import { SegmentedControl } from './SegmentedControl';

/**
 * Which surface of the Inventory page is showing — the stock list or the design
 * repository.
 *
 * The switch itself is the one the page used to draw in its own row above both
 * surfaces. It moved into each surface's toolbar — a row of its own, above the
 * search / refresh / delete / add row — because the switch decides which
 * surface is on screen, so it belongs to that surface rather than to the page.
 * Both surfaces carry it: whoever is looking at one always has the way to the
 * other.
 *
 * ### Why this lives in `shared/components/ui`
 *
 * It used to live beside the stock tables, with a comment explaining that it was
 * "the Inventory page's switch, not a generic control". That was true of the
 * state it drives — `?surface=` is owned by `InventoryPage` — but not of the
 * component: `DesignRepository` renders it too, so it had two owning features.
 *
 * The two features then imported each other: `InventoryPage` renders
 * `DesignRepository`, and `DesignRepository` imported this file back out of
 * `features/inventory`. Neither feature could be tested, extracted or deleted on
 * its own. A control two features render is a shared control, which is the same
 * rule the repository already applies to helpers ("a helper two features need
 * goes in `shared/lib`") — applied here to a component.
 *
 * The *state* is still the page's: this takes `value` and `onChange` and knows
 * nothing about the URL.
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
