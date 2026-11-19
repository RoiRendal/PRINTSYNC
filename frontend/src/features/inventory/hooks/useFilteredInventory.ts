import type { InventoryItem } from '../types';

export function matchesInventorySearch(item: InventoryItem, query: string) {
  return item.name.toLowerCase().includes(query) ||
    item.sku.toLowerCase().includes(query) ||
    item.id.toLowerCase().includes(query) ||
    item.category.toLowerCase().includes(query);
}
