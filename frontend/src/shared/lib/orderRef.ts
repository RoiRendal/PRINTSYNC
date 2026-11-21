/**
 * The order reference a person reads — `#PS-a1b2c3d4`.
 *
 * There is no `order_number` column anywhere in the schema, so an order's
 * readable reference is derived from its id rather than stored. Two shapes exist
 * in real data and both have to survive:
 *
 * - a seeded or legacy id that is already short and meaningful (`ORD-0001`) is
 *   shown whole — truncating it would destroy the only readable part;
 * - a live id is a UUID, far too long to read aloud or match against a job
 *   ticket, so it becomes its first eight characters. That is the prefix shown
 *   in Production Detail and accepted by public order tracking; using the UUID's
 *   tail made the same order appear to have a different ID in the Orders list.
 *
 * This shared display rule is used by the Orders table, calendar, archive, and
 * audit log. Keeping it in one place prevents those views from naming the same
 * order differently.
 *
 * ⚠ It lives here and NOT in `@printsync/shared-types`, even though both the
 * backend and the frontend read orders. That package is a **type-only**
 * dependency by deliberate design: `vite.config.ts` withholds its alias so that
 * an accidental *value* import fails the build rather than silently bundling the
 * package, and the backend does not resolve it at runtime at all. A display rule
 * belongs with the display code regardless — an order's reference is how it is
 * *shown*, not part of the contract.
 */
export function formatOrderRef(id: string): string {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return `#${id.slice(0, 8).toLowerCase()}`;
  }

  return `#${id.length > 10 ? id.replace('ORD-', 'PS-').slice(-8) : id}`;
}
