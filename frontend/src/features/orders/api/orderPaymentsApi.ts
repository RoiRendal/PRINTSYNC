import { apiClient, type ApiClient } from '../../../shared/api/client';
import type { OrderPayment, CreateOrderPayment } from '@printsync/shared-types';

// The order-payment contract is shared; re-export it so the API and the store agree.
export type { OrderPayment, CreateOrderPayment };

// Derived from the shared method union so the two cannot drift apart.
export type OrderPaymentMethod = OrderPayment['method'];

export function createOrderPaymentsApi(client: ApiClient = apiClient) {
  return {
    list: (orderId: string) => client.get<OrderPayment[]>(`/order-payments/${orderId}`),
    create: (payload: CreateOrderPayment, branch?: string) => client.post<OrderPayment, CreateOrderPayment>(`/order-payments${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`, payload),
    // Takes the payment back off the order — the undo on each history row. The
    // server gates it on `order_payments.delete` and moves the balance back on
    // its own; the caller re-reads the list and the order afterwards.
    remove: (id: string, branch?: string) => client.delete(`/order-payments/${id}${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`),
  };
}

export const orderPaymentsApi = createOrderPaymentsApi();
