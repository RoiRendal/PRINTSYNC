import { useMemo } from 'react';
import type { InventoryItem } from '../../inventory/types';

/**
 * The "no category filter" value.
 *
 * `POSPage` seeds the filter with it and builds the dropdown's option list from
 * it, `useFilteredProducts` tests for it, and `POSCatalog` renders it as the
 * first option under the wordier label "All categories". One exported constant
 * rather than a fourth copy of the literal — the three files have to agree on
 * it or the filter silently stops clearing.
 */
export const ALL_CATEGORIES = 'All';

export function useFilteredProducts(inventory: InventoryItem[], searchTerm: string, activeCategory: string) {
  return useMemo(() => {
    return inventory.filter(product => {
      const matchesSearch = product.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
                          product.id.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesCategory = activeCategory === ALL_CATEGORIES || product.category === activeCategory;
      return matchesSearch && matchesCategory;
    });
  }, [inventory, searchTerm, activeCategory]);
}
