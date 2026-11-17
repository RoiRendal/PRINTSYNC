export interface Customer {
  id: string;
  name: string;
  phone: string;
  email: string;
  notes: string;
  updatedAt: string;
  /** Owning branch, included on cross-branch directory reads. */
  branchId?: string;
  branchName?: string;
}

export type CreateCustomer = Omit<Customer, 'id' | 'updatedAt'>;

export type UpdateCustomer = Partial<CreateCustomer>;
