/**
 * Return inclusive UUID bounds for an `8-4` order ID prefix.
 *
 * UUIDs have five groups (`8-4-4-4-12`). The caller already supplies the first
 * two, so these bounds append the three remaining groups exactly once.
 */
export function orderIdPrefixBounds(prefix: string): { lower: string; upper: string } {
  return {
    lower: `${prefix}-0000-0000-000000000000`,
    upper: `${prefix}-ffff-ffff-ffffffffffff`,
  };
}
