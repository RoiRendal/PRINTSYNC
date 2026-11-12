export interface InventoryItem {
  id: string;
  sku: string;
  name: string;
  /** Item notes; existing records read as an empty string. */
  description: string;
  category: string;
  stock: number;
  reorderLevel: number;
  price: number;
  costPrice: number;
  /**
   * Unit of measure, shown beside a price — `250.00 / pc`.
   *
   * A property of the ITEM, not of a sale line: a ream of paper is sold by the
   * ream. Non-null because the column is `not null default 'pc'`, so a row read
   * from the API always carries one.
   */
  uom: string;
  imageUrl: string | null;
  createdAt: string;
  updatedAt: string;
  /** Owning branch, included on reads so cross-branch lists can identify stock. */
  branchId?: string;
  branchName?: string;
}

/**
 * The payload the client sends to create an item.
 *
 * `description` and `uom` remain optional for callers that predate those fields;
 * `sku` is required and must be nonblank. The unit defaults to `'pc'` server-side.
 */
export type CreateInventoryItem = Omit<
  InventoryItem,
  'id' | 'createdAt' | 'updatedAt' | 'description' | 'uom' | 'branchId'
> & {
  description?: string;
  uom?: string;
};

export type UpdateInventoryItem = Partial<CreateInventoryItem>;
