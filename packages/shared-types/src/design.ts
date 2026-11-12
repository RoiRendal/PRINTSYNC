export interface Design {
  id: string;
  name: string;
  category: string;
  /**
   * The month the owner filed this design under, `1`–`12`, or `null` when it has
   * none.
   *
   * This is deliberately NOT derived from `createdAt`. The created date is a
   * fact the system records; this is a judgement the owner makes — a Christmas
   * design drawn in March still belongs to December — so a design created in one
   * month can be categorised under another, and the two are allowed to disagree.
   */
  month: number | null;
  imageUrl: string;
  createdAt: string;
  updatedAt: string;
  assetType: string | null;
  assetSizeBytes: number | null;
  /** Owning branch, included on cross-branch catalogue reads. */
  branchId?: string;
  branchName?: string;
}

export type CreateDesign = Omit<Design, 'id' | 'createdAt' | 'updatedAt'>;

export type UpdateDesign = Partial<CreateDesign>;
