import { apiClient, type ApiClient } from '../../../shared/api/client';
import type { PaginatedResponse } from '@printsync/shared-types';
import type { CreateCustomer, Customer, UpdateCustomer } from '@printsync/shared-types';
import { ApiError } from '../../../shared/api/errors';

export function createCustomersApi(client: ApiClient = apiClient) {
  return {
    list: (query?: { page?: number; limit?: number; branch?: string }) => client.get<PaginatedResponse<Customer>>('/customers', query),
    listAll: async (): Promise<Customer[]> => {
      const customers: Customer[] = [];
      for (let page = 1; page <= 100; page += 1) {
        const response = await client.get<PaginatedResponse<Customer>>('/customers', { page, limit: 100 });
        customers.push(...response.data);
        if (customers.length >= response.total || response.data.length < 100) return customers;
      }
      throw new ApiError('The customer directory is too large to load. Contact your administrator.', 503);
    },
    /**
     * One customer by id — the order's contact prompt after a phase move.
     *
     * Read by id rather than searched for by name: the order carries the
     * customer's id, and two customers can share a name. Gated on
     * `customers.read` server-side, which staff hold.
     */
    get: (id: string) => client.get<Customer>(`/customers/${id}`),
    create: (payload: CreateCustomer, branch?: string) => client.post<Customer, CreateCustomer>(`/customers${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`, payload),
    update: (id: string, payload: UpdateCustomer, branch?: string) => client.patch<Customer, UpdateCustomer>(`/customers/${id}${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`, payload),
    remove: (id: string, branch?: string) => client.delete<void>(`/customers/${id}${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`),
    /**
     * How many orders point at this customer.
     *
     * Read before the delete is confirmed, so the warning can name the number
     * rather than asking staff to accept an unquantified "this may affect orders".
     * Gated on `customers.read`, so staff can see it even though only an admin can
     * perform the delete itself.
     */
    orderCount: (id: string) => client.get<{ orderCount: number }>(`/customers/${id}/order-count`),
  };
}

export const customersApi = createCustomersApi();
