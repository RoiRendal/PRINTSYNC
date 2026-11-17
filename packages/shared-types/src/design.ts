export interface Design {
  id: string;
  name: string;
  category: string;
  /**
   * The month the owner filed this design under, `1`–`12`, or `null` when it has
   * none.
   *
   * This is owner-assigned, not a value derived from record metadata — a design
   * uploaded in March can still belong to December.
   */
  month: number | null;
  imageUrl: string;
  updatedAt: string;
  assetType: string | null;
  assetSizeBytes: number | null;
  /** Owning branch, included on cross-branch catalogue reads. */
  branchId?: string;
  branchName?: string;
}

export type CreateDesign = Omit<Design, 'id' | 'updatedAt'>;

export type UpdateDesign = Partial<CreateDesign>;
