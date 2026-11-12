export interface Customer {
  id: string;
  name: string;
  phone: string;
  email: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
  /** Owning branch, included on cross-branch directory reads. */
  branchId?: string;
  branchName?: string;
}

export type CreateCustomer = Omit<Customer, 'id' | 'createdAt' | 'updatedAt'>;

export type UpdateCustomer = Partial<CreateCustomer>;
