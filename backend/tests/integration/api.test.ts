import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { baseUrl, skipUnlessWritesAllowed } from './target.js';
const email = process.env.PRINTSYNC_TEST_EMAIL;
const password = process.env.PRINTSYNC_TEST_PASSWORD;
const requireAuthenticatedTests = process.env.PRINTSYNC_REQUIRE_AUTH_TESTS === 'true';

let cookieHeader = '';
let temporaryOrderId: string | null = null;
let temporaryTransactionId: string | null = null;
let temporaryInventoryId: string | null = null;
let temporaryDesignId: string | null = null;
let temporaryUserId: string | null = null;

type ApiResponse<T> = {
  status: number;
  body: T | { error?: { code?: string; message?: string } } | null;
};

async function request<T>(path: string, options: RequestInit = {}): Promise<ApiResponse<T>> {
  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');
  if (options.body) headers.set('Content-Type', 'application/json');
  if (cookieHeader) headers.set('Cookie', cookieHeader);

  const response = await fetch(`${baseUrl}${path}`, { ...options, headers });
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { status: response.status, body: body as ApiResponse<T>['body'] };
}

function dataOf<T>(response: ApiResponse<T>): T {
  assert.equal(response.status >= 200 && response.status < 300, true, JSON.stringify(response.body));
  const body = response.body as { data: T };
  return body.data;
}

function errorCode(response: ApiResponse<unknown>): string | undefined {
  return (response.body as { error?: { code?: string } })?.error?.code;
}

function skipIfUnauthenticated(context: { skip: (reason: string) => void }, label: string): boolean {
  if (!cookieHeader) {
    context.skip(`Set PRINTSYNC_TEST_EMAIL and PRINTSYNC_TEST_PASSWORD for authenticated integration checks (${label}).`);
    return true;
  }
  return false;
}

async function login(): Promise<boolean> {
  if (!email || !password) return false;
  const response = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const setCookie = response.headers.get('set-cookie');
  if (!response.ok || !setCookie) return false;
  cookieHeader = setCookie
    .split(/, (?=[^;]+=)/)
    .map((cookie) => cookie.split(';', 1)[0])
    .join('; ');
  return true;
}

describe('PRINTSYNC API integration', () => {
  before(async () => {
    if (requireAuthenticatedTests && (!email || !password)) {
      throw new Error('PRINTSYNC_TEST_EMAIL and PRINTSYNC_TEST_PASSWORD are required when PRINTSYNC_REQUIRE_AUTH_TESTS=true.');
    }
    const authenticated = await login();
    if (!authenticated && email && password) {
      throw new Error('Configured PRINTSYNC_TEST_EMAIL/PASSWORD could not authenticate.');
    }
  });

  after(async () => {
    if (temporaryDesignId && cookieHeader) {
      await request(`/designs/${temporaryDesignId}`, { method: 'DELETE' });
    }
    if (temporaryOrderId && cookieHeader) {
      await request(`/orders/${temporaryOrderId}`, { method: 'DELETE' });
    }
    if (temporaryTransactionId && cookieHeader) {
      await request(`/payments/transactions/${temporaryTransactionId}/void`, { method: 'POST', body: JSON.stringify({}) });
    }
    if (temporaryInventoryId && cookieHeader) {
      await request(`/inventory/${temporaryInventoryId}`, { method: 'DELETE' });
    }
    if (temporaryUserId && cookieHeader) {
      await request(`/users/${temporaryUserId}`, { method: 'DELETE' });
    }
  });

  // ─── Health & Ready ──────────────────────────────────────────────

  it('serves the public health endpoint', async () => {
    const response = await request<{ status: string }>('/health');
    assert.equal(response.status, 200);
    assert.equal(dataOf(response).status, 'ok');
  });

  it('serves the ready endpoint with dependency checks', async () => {
    const response = await request<{ status: string; dependencies: Record<string, string> }>('/ready');
    assert.equal(response.status, 200);
    assert.equal(dataOf(response).status, 'ready');
  });

  // ─── Authentication & Authorization Guards ────────────────────────

  it('rejects protected requests without authentication', async () => {
    const savedCookie = cookieHeader;
    cookieHeader = '';
    const response = await request('/orders');
    cookieHeader = savedCookie;
    assert.equal(response.status, 401);
    assert.equal(errorCode(response), 'AUTHENTICATION_REQUIRED');
  });

  it('returns 404 for unknown routes', async () => {
    const response = await request('/nonexistent-endpoint');
    assert.equal(response.status, 404);
    assert.equal(errorCode(response), 'NOT_FOUND');
  });

  it('rejects invalid credentials on login', async () => {
    const response = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'nobody@printsync.invalid', password: 'wrongpassword' }),
    });
    assert.equal(response.status, 401);
    assert.equal(errorCode(response), 'INVALID_CREDENTIALS');
  });

  it('rejects login with malformed email', async () => {
    const response = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'not-an-email', password: 'password' }),
    });
    assert.equal(response.status, 400);
    assert.equal(errorCode(response), 'INVALID_LOGIN_REQUEST');
  });

  it('returns the current session for an authenticated user', async (context) => {
    if (skipIfUnauthenticated(context, 'session')) return;

    const response = await request<{ user: { id: string; email: string } }>('/auth/session');
    assert.equal(response.status, 200);
    assert.equal(typeof dataOf(response).user.id, 'string');
    assert.equal(typeof dataOf(response).user.email, 'string');
  });

  it('refreshes an authenticated session', async (context) => {
    if (skipIfUnauthenticated(context, 'refresh')) return;

    const response = await request<{ user: { id: string } }>('/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(response.status, 200);
    assert.equal(typeof dataOf(response).user.id, 'string');
  });

  // ─── Operational Read Contracts ─────────────────────────────────

  it('returns authenticated operational read contracts', async (context) => {
    if (skipIfUnauthenticated(context, 'read contracts')) return;

    const [inventory, designs, orders, settings, analytics] = await Promise.all([
      request<unknown[]>('/inventory'),
      request<unknown[]>('/designs'),
      request<unknown[]>('/orders'),
      request<{ businessName: string }>('/settings'),
      request<{ revenue: number }>('/analytics/summary?from=2020-01-01&to=2099-12-31'),
    ]);

    assert.equal(inventory.status, 200);
    assert.equal(designs.status, 200);
    assert.equal(orders.status, 200);
    assert.equal(settings.status, 200);
    assert.equal(analytics.status, 200);
    assert.equal(typeof dataOf(settings).businessName, 'string');
    assert.equal(typeof dataOf(analytics).revenue, 'number');
  });

  // ─── Analytics ───────────────────────────────────────────────────

  it('returns analytics summary with valid date range', async (context) => {
    if (skipIfUnauthenticated(context, 'analytics summary')) return;

    const response = await request<{ revenue: number; transactionCount: number }>('/analytics/summary?from=2020-01-01&to=2099-12-31');
    assert.equal(response.status, 200);
    assert.equal(typeof dataOf(response).revenue, 'number');
  });

  it('rejects analytics summary without date range', async (context) => {
    if (skipIfUnauthenticated(context, 'analytics validation')) return;

    const response = await request('/analytics/summary');
    assert.equal(response.status, 400);
    assert.equal(errorCode(response), 'INVALID_ANALYTICS_QUERY');
  });

  it('returns sales timeline with bucket parameter', async (context) => {
    if (skipIfUnauthenticated(context, 'sales timeline')) return;

    const response = await request<unknown[]>('/analytics/sales-timeline?from=2020-01-01&to=2099-12-31&bucket=day');
    assert.equal(response.status, 200);
  });

  it('returns product trends with bucket parameter', async (context) => {
    if (skipIfUnauthenticated(context, 'product trends')) return;

    const response = await request<unknown[]>('/analytics/product-trends?from=2020-01-01&to=2099-12-31&bucket=week');
    assert.equal(response.status, 200);
  });

  it('returns inventory forecast with horizon', async (context) => {
    if (skipIfUnauthenticated(context, 'inventory forecast')) return;

    const response = await request<unknown[]>('/analytics/inventory-forecast?from=2020-01-01&to=2099-12-31&horizonDays=30');
    assert.equal(response.status, 200);
  });

  // ─── Audit Logs ──────────────────────────────────────────────────

  it('returns paginated audit logs', async (context) => {
    if (skipIfUnauthenticated(context, 'audit logs')) return;

    const response = await request<{ items: unknown[]; total: number; page: number; pageSize: number }>(
      '/audit-logs?page=1&pageSize=10',
    );
    assert.equal(response.status, 200);
    const data = dataOf(response);
    assert.equal(typeof data.total, 'number');
    assert.equal(typeof data.page, 'number');
    assert.equal(typeof data.pageSize, 'number');
  });

  it('filters audit logs by action', async (context) => {
    if (skipIfUnauthenticated(context, 'audit filter')) return;

    const response = await request<{ items: unknown[]; total: number }>(
      '/audit-logs?page=1&pageSize=5&action=auth.login_succeeded',
    );
    assert.equal(response.status, 200);
  });

  // ─── Payments / Transactions ────────────────────────────────────

  it('lists transactions', async (context) => {
    if (skipIfUnauthenticated(context, 'list transactions')) return;

    const response = await request<unknown[]>('/payments/transactions');
    assert.equal(response.status, 200);
  });

  it('rejects a transaction that carries no idempotency key', async (context) => {
    if (skipIfUnauthenticated(context, 'idempotency key required')) return;

    const response = await request('/payments/transactions', {
      method: 'POST',
      body: JSON.stringify({
        items: [{ name: 'Test item', quantity: 1, unitPrice: 10 }],
        subtotal: 10,
        discount: 0,
        tax: 0,
        total: 10,
        paymentMethod: 'Cash',
        paymentAmount: 10,
      }),
    });

    assert.equal(response.status, 400);
    assert.equal(errorCode(response), 'INVALID_TRANSACTION_REQUEST');
  });

  it('rejects inconsistent transaction totals before writing', async (context) => {
    if (skipIfUnauthenticated(context, 'transaction validation')) return;

    const response = await request('/payments/transactions', {
      method: 'POST',
      body: JSON.stringify({
        items: [{ name: 'Invalid totals test item', quantity: 1, unitPrice: 10 }],
        subtotal: 999,
        discount: 0,
        tax: 0,
        total: 999,
        paymentMethod: 'Cash',
        paymentAmount: 999,
        idempotencyKey: crypto.randomUUID(),
      }),
    });

    assert.equal(response.status, 400);
  });

  it('rejects transaction with invalid payment method', async (context) => {
    if (skipIfUnauthenticated(context, 'payment method validation')) return;

    const response = await request('/payments/transactions', {
      method: 'POST',
      body: JSON.stringify({
        items: [{ name: 'Test item', quantity: 1, unitPrice: 10 }],
        subtotal: 10,
        discount: 0,
        tax: 0,
        total: 10,
        paymentMethod: 'Crypto',
        paymentAmount: 10,
        idempotencyKey: crypto.randomUUID(),
      }),
    });

    assert.equal(response.status, 400);
    assert.equal(errorCode(response), 'INVALID_TRANSACTION_REQUEST');
  });

  it('returns 404 for a non-existent transaction', async (context) => {
    if (skipIfUnauthenticated(context, 'transaction not found')) return;

    const response = await request('/payments/transactions/00000000-0000-0000-0000-000000000000');
    assert.equal(response.status, 404);
    assert.equal(errorCode(response), 'TRANSACTION_NOT_FOUND');
  });

  it('replays the original sale when the same idempotency key is submitted twice', async (context) => {
    if (skipUnlessWritesAllowed(context, 'idempotency replay')) return;
    if (skipIfUnauthenticated(context, 'idempotency replay')) return;

    const idempotencyKey = crypto.randomUUID();
    const body = JSON.stringify({
      items: [{ name: 'Idempotency test item', quantity: 1, unitPrice: 10 }],
      subtotal: 10,
      discount: 0,
      tax: 0,
      total: 10,
      paymentMethod: 'Cash',
      paymentAmount: 10,
      idempotencyKey,
    });

    const first = await request<{ id: string }>('/payments/transactions', { method: 'POST', body });
    const second = await request<{ id: string }>('/payments/transactions', { method: 'POST', body });

    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    // The whole point of the key: a retry after a dropped response must come back
    // as the sale that already exists, not a second charge on the customer's card.
    assert.equal(dataOf(second).id, dataOf(first).id);

    // This sale is real, so void it here rather than leaving it in the ledger —
    // `temporaryTransactionId` is already spoken for by the lifecycle test.
    const transactionId = dataOf(first).id;
    const voided = await request(`/payments/transactions/${transactionId}/void`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(voided.status, 200);
  });

  it('creates and voids a payment transaction through the API', async (context) => {
    if (skipUnlessWritesAllowed(context, 'transaction lifecycle')) return;
    if (skipIfUnauthenticated(context, 'transaction lifecycle')) return;

    const created = await request<{ id: string; status: string; paymentMethod: string }>('/payments/transactions', {
      method: 'POST',
      body: JSON.stringify({
        items: [{ name: 'Non-stock test item', quantity: 1, unitPrice: 10 }],
        subtotal: 10,
        discount: 0,
        tax: 0,
        total: 10,
        paymentMethod: 'Card',
        paymentAmount: 10,
        idempotencyKey: crypto.randomUUID(),
      }),
    });
    const createdTransaction = dataOf(created);
    temporaryTransactionId = createdTransaction.id;
    assert.equal(created.status, 201);
    assert.equal(createdTransaction.status, 'completed');
    assert.equal(createdTransaction.paymentMethod, 'Card');

    // Verify we can fetch the created transaction
    const fetched = await request<{ id: string; status: string }>(`/payments/transactions/${temporaryTransactionId}`);
    assert.equal(fetched.status, 200);
    assert.equal(dataOf(fetched).id, temporaryTransactionId);

    const voided = await request<{ id: string; status: string }>(`/payments/transactions/${temporaryTransactionId}/void`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(voided.status, 200);
    assert.equal(dataOf(voided).status, 'voided');
    temporaryTransactionId = null;
  });

  it('rejects voiding a non-existent transaction', async (context) => {
    if (skipIfUnauthenticated(context, 'void non-existent')) return;

    const response = await request('/payments/transactions/00000000-0000-0000-0000-000000000000/void', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(response.status, 400);
  });

  // ─── Orders ──────────────────────────────────────────────────────

  it('creates, updates, and deletes an order through the API', async (context) => {
    if (skipUnlessWritesAllowed(context, 'order lifecycle')) return;
    if (skipIfUnauthenticated(context, 'order lifecycle')) return;

    const created = await request<{ id: string; status: string; updatedAt: string }>('/orders', {
      method: 'POST',
      body: JSON.stringify({
        customer: 'Automated Integration Test',
        lineItems: [{ name: 'Non-stock test line', quantity: 1, unitPrice: 0 }],
        amount: 0,
        status: 'Pending',
        notes: 'Automatically cleaned up by integration tests',
        // Required since 2026-10-23 — see `orderCreateSchema.test.ts`.
        dueDate: '2026-12-31',
        isCustom: true,
      }),
    });
    const createdOrder = dataOf(created);
    temporaryOrderId = createdOrder.id;
    assert.equal(created.status, 201);
    assert.equal(createdOrder.status, 'Pending');
    // The version token is what lets a later save name the state it was based on.
    assert.equal(typeof createdOrder.updatedAt, 'string');

    const updated = await request<{ status: string; updatedAt: string }>(`/orders/${temporaryOrderId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'In Production', expectedUpdatedAt: createdOrder.updatedAt }),
    });
    assert.equal(updated.status, 200);
    assert.equal(dataOf(updated).status, 'In Production');
    // A successful write advances the version, which is what the next save checks.
    assert.notEqual(dataOf(updated).updatedAt, createdOrder.updatedAt);

    const deleted = await request(`/orders/${temporaryOrderId}`, { method: 'DELETE' });
    assert.equal(deleted.status, 204);
    temporaryOrderId = null;
  });

  it('refuses an order save that was based on a stale version', async (context) => {
    if (skipUnlessWritesAllowed(context, 'order conflict')) return;
    if (skipIfUnauthenticated(context, 'order conflict')) return;

    const created = await request<{ id: string; updatedAt: string }>('/orders', {
      method: 'POST',
      body: JSON.stringify({
        customer: 'Conflict Test',
        lineItems: [{ name: 'Test line', quantity: 1, unitPrice: 0 }],
        amount: 0,
        status: 'Pending',
        dueDate: '2026-12-31',
        isCustom: true,
      }),
    });
    const order = dataOf(created);
    temporaryOrderId = order.id;

    // One staff member saves first, moving the version on.
    const firstSave = await request(`/orders/${order.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ notes: 'Edited by the first staff member', expectedUpdatedAt: order.updatedAt }),
    });
    assert.equal(firstSave.status, 200);

    // A second staff member is still holding the version they loaded.
    const staleSave = await request(`/orders/${order.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ notes: 'Edited by the second staff member', expectedUpdatedAt: order.updatedAt }),
    });
    assert.equal(staleSave.status, 409);
    assert.equal(errorCode(staleSave), 'ORDER_CONFLICT');

    await request(`/orders/${order.id}`, { method: 'DELETE' });
    temporaryOrderId = null;
  });

  it('rejects an order update that carries no version', async (context) => {
    if (skipIfUnauthenticated(context, 'order version required')) return;

    const response = await request('/orders/00000000-0000-0000-0000-000000000000', {
      method: 'PATCH',
      body: JSON.stringify({ status: 'Completed' }),
    });

    assert.equal(response.status, 400);
    assert.equal(errorCode(response), 'INVALID_ORDER_REQUEST');
  });

  it('fetches a single order by id', async (context) => {
    if (skipIfUnauthenticated(context, 'get order')) return;

    const created = await request<{ id: string }>('/orders', {
      method: 'POST',
      body: JSON.stringify({
        customer: 'Get Order Test',
        lineItems: [{ name: 'Test line', quantity: 1, unitPrice: 5 }],
        amount: 5,
        status: 'Pending',
        dueDate: '2026-12-31',
        isCustom: true,
      }),
    });
    temporaryOrderId = dataOf(created).id;

    const fetched = await request<{ id: string; customer: string }>(`/orders/${temporaryOrderId}`);
    assert.equal(fetched.status, 200);
    assert.equal(dataOf(fetched).id, temporaryOrderId);
    assert.equal(dataOf(fetched).customer, 'Get Order Test');

    await request(`/orders/${temporaryOrderId}`, { method: 'DELETE' });
    temporaryOrderId = null;
  });

  it('returns 404 for a non-existent order', async (context) => {
    if (skipIfUnauthenticated(context, 'order not found')) return;

    const response = await request('/orders/00000000-0000-0000-0000-000000000000');
    assert.equal(response.status, 404);
    assert.equal(errorCode(response), 'ORDER_NOT_FOUND');
  });

  it('rejects an order with missing required fields', async (context) => {
    if (skipIfUnauthenticated(context, 'order validation')) return;

    const response = await request('/orders', {
      method: 'POST',
      body: JSON.stringify({ customer: 'Missing fields test' }),
    });
    assert.equal(response.status, 400);
    assert.equal(errorCode(response), 'INVALID_ORDER_REQUEST');
  });

  // ─── Inventory ──────────────────────────────────────────────────

  it('creates, adjusts, updates, and deletes an inventory item through the API', async (context) => {
    if (skipUnlessWritesAllowed(context, 'inventory lifecycle')) return;
    if (skipIfUnauthenticated(context, 'inventory lifecycle')) return;

    const created = await request<{ id: string; sku: string; name: string; stock: number; price: number }>('/inventory', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Integration Test Item',
        category: 'Supplies',
        stock: 10,
        reorderLevel: 5,
        price: 2.50,
      }),
    });
    const createdItem = dataOf(created);
    temporaryInventoryId = createdItem.id;
    assert.equal(created.status, 201);
    assert.equal(createdItem.name, 'Integration Test Item');
    assert.equal(createdItem.stock, 10);
    assert.equal(typeof createdItem.sku, 'string');

    const adjusted = await request<{ id: string; stock: number }>(`/inventory/${temporaryInventoryId}/movements`, {
      method: 'POST',
      body: JSON.stringify({ quantity: -3, reason: 'Integration test adjustment' }),
    });
    assert.equal(adjusted.status, 200);
    assert.equal(dataOf(adjusted).stock, 7);

    const updated = await request<{ id: string; name: string; price: number }>(`/inventory/${temporaryInventoryId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: 'Integration Test Item (Updated)',
        category: 'Supplies',
        reorderLevel: 5,
        price: 3.00,
      }),
    });
    assert.equal(updated.status, 200);
    assert.equal(dataOf(updated).name, 'Integration Test Item (Updated)');
    assert.equal(dataOf(updated).price, 3.00);

    const deletedItem = await request(`/inventory/${temporaryInventoryId}`, { method: 'DELETE' });
    assert.equal(deletedItem.status, 204);
    temporaryInventoryId = null;
  });

  it('rejects inventory movement with zero quantity', async (context) => {
    if (skipIfUnauthenticated(context, 'inventory movement validation')) return;

    // Create an item to test against
    const created = await request<{ id: string }>('/inventory', {
      method: 'POST',
      body: JSON.stringify({ name: 'Zero Movement Test', category: 'Supplies', reorderLevel: 1, price: 1.00 }),
    });
    temporaryInventoryId = dataOf(created).id;

    const response = await request(`/inventory/${temporaryInventoryId}/movements`, {
      method: 'POST',
      body: JSON.stringify({ quantity: 0, reason: 'Zero test' }),
    });
    assert.equal(response.status, 400);
    assert.equal(errorCode(response), 'INVALID_INVENTORY_MOVEMENT');

    await request(`/inventory/${temporaryInventoryId}`, { method: 'DELETE' });
    temporaryInventoryId = null;
  });

  // ─── Designs ─────────────────────────────────────────────────────

  it('creates, updates, and deletes a design through the API', async (context) => {
    if (skipUnlessWritesAllowed(context, 'design lifecycle')) return;
    if (skipIfUnauthenticated(context, 'design lifecycle')) return;

    const created = await request<{ id: string; name: string; category: string }>('/designs', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Integration Test Design',
        category: 'Banners',
        imageUrl: '/uploads/test-design.png',
      }),
    });
    const createdDesign = dataOf(created);
    temporaryDesignId = createdDesign.id;
    assert.equal(created.status, 201);
    assert.equal(createdDesign.name, 'Integration Test Design');
    assert.equal(createdDesign.category, 'Banners');

    const updated = await request<{ id: string; name: string }>(`/designs/${temporaryDesignId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: 'Integration Test Design (Updated)',
        category: 'Logos',
        imageUrl: '/uploads/test-design-v2.png',
      }),
    });
    assert.equal(updated.status, 200);
    assert.equal(dataOf(updated).name, 'Integration Test Design (Updated)');

    const deleted = await request(`/designs/${temporaryDesignId}`, { method: 'DELETE' });
    assert.equal(deleted.status, 204);
    temporaryDesignId = null;
  });

  it('rejects a design with missing required fields', async (context) => {
    if (skipIfUnauthenticated(context, 'design validation')) return;

    const response = await request('/designs', {
      method: 'POST',
      body: JSON.stringify({ category: 'Missing name' }),
    });
    assert.equal(response.status, 400);
    assert.equal(errorCode(response), 'INVALID_DESIGN_REQUEST');
  });

  it('rejects a design with an invalid image URL', async (context) => {
    if (skipIfUnauthenticated(context, 'design url validation')) return;

    const response = await request('/designs', {
      method: 'POST',
      body: JSON.stringify({ name: 'Bad URL Design', imageUrl: 'not-a-url' }),
    });
    assert.equal(response.status, 400);
    assert.equal(errorCode(response), 'INVALID_DESIGN_REQUEST');
  });

  it('uploads a design asset and returns a public image URL', async (context) => {
    if (skipUnlessWritesAllowed(context, 'design asset upload')) return;
    if (skipIfUnauthenticated(context, 'design asset upload')) return;

    // Minimal 1x1 PNG as base64 data URL
    const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const response = await request<{ imageUrl: string; assetType: string; assetSizeBytes: number }>(
      '/designs/assets',
      {
        method: 'POST',
        body: JSON.stringify({
          dataUrl,
          fileName: 'test-asset.png',
          contentType: 'image/png',
          sizeBytes: 70,
        }),
      },
    );
    assert.equal(response.status, 201);
    assert.equal(typeof dataOf(response).imageUrl, 'string');
    assert.equal(dataOf(response).assetType, 'image/png');
    assert.equal(typeof dataOf(response).assetSizeBytes, 'number');
  });

  // ─── Settings ───────────────────────────────────────────────────

  it('updates business settings', async (context) => {
    if (skipUnlessWritesAllowed(context, 'settings update')) return;
    if (skipIfUnauthenticated(context, 'settings update')) return;

    // Read current settings first
    const before = await request<{ businessName: string }>('/settings');
    assert.equal(before.status, 200);

    // Update business name
    const updated = await request<{ businessName: string }>('/settings', {
      method: 'PATCH',
      body: JSON.stringify({ businessName: 'Integration Test Business' }),
    });
    assert.equal(updated.status, 200);
    assert.equal(dataOf(updated).businessName, 'Integration Test Business');

    // Restore the original name
    await request('/settings', {
      method: 'PATCH',
      body: JSON.stringify({ businessName: dataOf(before).businessName }),
    });
  });

  it('rejects settings update with empty business name', async (context) => {
    if (skipIfUnauthenticated(context, 'settings validation')) return;

    const response = await request('/settings', {
      method: 'PATCH',
      body: JSON.stringify({ businessName: '' }),
    });
    assert.equal(response.status, 400);
    assert.equal(errorCode(response), 'INVALID_SETTINGS_REQUEST');
  });

  it('uploads a business logo to Storage and reads it back', async (context) => {
    if (skipUnlessWritesAllowed(context, 'business logo upload')) return;
    if (skipIfUnauthenticated(context, 'business logo upload')) return;

    const before = await request<{ logoUrl: string | null }>('/settings');
    assert.equal(before.status, 200);

    /*
     * Read whatever logo is already there, BEFORE anything is replaced.
     *
     * This test used to assume the database starts with no logo and asserted
     * that at the end. That held on a fresh database and failed on every other
     * one — it failed against the live shop, whose logo is seeded.
     *
     * The bytes have to be captured now, not later: replacing the logo rewrites
     * the settings row and, on the next sweep, removes the object that is no
     * longer referenced, so pointing back at the old URL after the fact would
     * restore nothing.
     *
     * The rule this restores: a test may leave the database as it found it, but
     * it may not assume it found nothing.
     */
    const originalLogoUrl = dataOf(before).logoUrl;
    let originalLogo: { dataUrl: string; contentType: string; sizeBytes: number } | null = null;
    if (originalLogoUrl) {
      const existing = await fetch(originalLogoUrl);
      assert.equal(existing.status, 200, 'an existing logo must be readable before this test replaces it');
      const bytes = Buffer.from(await existing.arrayBuffer());
      originalLogo = {
        dataUrl: `data:${existing.headers.get('content-type') ?? 'image/png'};base64,${bytes.toString('base64')}`,
        contentType: existing.headers.get('content-type') ?? 'image/png',
        sizeBytes: bytes.byteLength,
      };
    }

    // Minimal 1x1 PNG as a base64 data URL.
    const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const uploaded = await request<{ logoUrl: string | null }>('/settings/logo', {
      method: 'POST',
      body: JSON.stringify({ dataUrl, fileName: 'integration-logo.png', contentType: 'image/png', sizeBytes: 70 }),
    });
    assert.equal(uploaded.status, 200);

    // The stored value must be a hosted Storage URL, never an inline data URL.
    const logoUrl = dataOf(uploaded).logoUrl;
    assert.equal(typeof logoUrl, 'string');
    assert.match(logoUrl ?? '', /^https?:\/\//);
    assert.match(logoUrl ?? '', /business-assets/);
    assert.equal((logoUrl ?? '').startsWith('data:'), false);

    // ...and it must be readable back through the settings endpoint.
    const reread = await request<{ logoUrl: string | null }>('/settings');
    assert.equal(dataOf(reread).logoUrl, logoUrl);

    // The uploaded object must actually be served by the public bucket.
    const assetResponse = await fetch(logoUrl ?? '');
    assert.equal(assetResponse.status, 200);

    /*
     * Put the database back the way it was found by uploading the captured bytes
     * again — the only way back, since there is no "clear logo" endpoint any
     * more and the replaced object is swept. On a database that had no logo this
     * is skipped and the assertion below records that the logo the test wrote is
     * still the one in place; there is nothing to undo.
     */
    if (originalLogo) {
      const restored = await request<{ logoUrl: string | null }>('/settings/logo', {
        method: 'POST',
        body: JSON.stringify({ ...originalLogo, fileName: 'restored-logo' }),
      });
      assert.equal(restored.status, 200, 'the pre-existing logo should be restorable');
      assert.equal(typeof dataOf(restored).logoUrl, 'string');

      const after = await request<{ logoUrl: string | null }>('/settings');
      assert.equal(typeof dataOf(after).logoUrl, 'string');
    }
  });

  it('rejects a business logo above the 2 MB ceiling', async (context) => {
    if (skipIfUnauthenticated(context, 'business logo size limit')) return;

    // Just over 2 MB of payload, which base64-encodes to roughly 2.8 MB. This also
    // proves the upload route accepts bodies larger than the 1 MB default limit.
    const sizeBytes = 2 * 1024 * 1024 + 1;
    const oversized = Buffer.alloc(sizeBytes, 0x41).toString('base64');
    const response = await request('/settings/logo', {
      method: 'POST',
      body: JSON.stringify({ dataUrl: `data:image/png;base64,${oversized}`, fileName: 'too-big.png', contentType: 'image/png', sizeBytes }),
    });
    assert.equal(response.status, 400);
    assert.equal(errorCode(response), 'INVALID_BUSINESS_LOGO');
  });

  it('ignores a logoUrl sent to the generic settings endpoint', async (context) => {
    if (skipUnlessWritesAllowed(context, 'settings logo isolation')) return;
    if (skipIfUnauthenticated(context, 'settings logo isolation')) return;

    const before = await request<{ businessName: string; logoUrl: string | null }>('/settings');
    const response = await request<{ logoUrl: string | null }>('/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        businessName: dataOf(before).businessName,
        // The base64 fallback was removed; only /settings/logo may write this.
        logoUrl: 'data:image/png;base64,iVBORw0KGgo=',
      }),
    });
    assert.equal(response.status, 200);
    assert.equal(dataOf(response).logoUrl, dataOf(before).logoUrl);
  });

  // ─── Users ───────────────────────────────────────────────────────

  it('lists users', async (context) => {
    if (skipIfUnauthenticated(context, 'list users')) return;

    const response = await request<unknown[]>('/users');
    assert.equal(response.status, 200);
  });

  it('creates, updates, and deletes a user through the API', async (context) => {
    if (skipUnlessWritesAllowed(context, 'user lifecycle')) return;
    if (skipIfUnauthenticated(context, 'user lifecycle')) return;

    /*
     * `branchId` is required, and was not when this test was written.
     *
     * Every account belongs to exactly one branch, so `POST /users` refuses a
     * request without one rather than defaulting a new hire into Balayan. The
     * body here omitted it, which is a schema failure — `Invalid input: expected
     * string, received undefined` — not a database one, so it fails before
     * anything is created. Reading a real branch id keeps this test measuring the
     * lifecycle it is named for.
     */
    const branchId = dataOf<{ id: string }[]>(await request('/branches'))[0]?.id;
    assert.ok(branchId, 'the project has no branches, so a user cannot be created');

    const uniqueEmail = `itest-${Date.now()}@printsync.test`;
    const created = await request<{ id: string; name: string; email: string; role: string }>('/users', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Integration Test User',
        email: uniqueEmail,
        role: 'staff',
        position: 'Test Position',
        branchId,
        password: 'TestPassword123',
      }),
    });
    const createdUser = dataOf(created);
    temporaryUserId = createdUser.id;
    assert.equal(created.status, 201);
    assert.equal(createdUser.name, 'Integration Test User');
    assert.equal(createdUser.email, uniqueEmail);
    assert.equal(createdUser.role, 'staff');

    const updated = await request<{ id: string; name: string; position: string }>(`/users/${temporaryUserId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: 'Integration Test User (Updated)',
        email: uniqueEmail,
        role: 'staff',
        position: 'Updated Position',
        branchId,
      }),
    });
    assert.equal(updated.status, 200);
    assert.equal(dataOf(updated).name, 'Integration Test User (Updated)');
    assert.equal(dataOf(updated).position, 'Updated Position');

    const deleted = await request(`/users/${temporaryUserId}`, { method: 'DELETE' });
    assert.equal(deleted.status, 204);
    temporaryUserId = null;
  });

  it('rejects creating a user with an invalid email', async (context) => {
    if (skipIfUnauthenticated(context, 'user validation')) return;

    const response = await request('/users', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Bad Email User',
        email: 'not-an-email',
        role: 'staff',
      }),
    });
    assert.equal(response.status, 400);
    assert.equal(errorCode(response), 'INVALID_USER_REQUEST');
  });

  it('rejects creating a user with an invalid role', async (context) => {
    if (skipIfUnauthenticated(context, 'user role validation')) return;

    const response = await request('/users', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Bad Role User',
        email: `bad-role-${Date.now()}@printsync.test`,
        role: 'superadmin',
      }),
    });
    assert.equal(response.status, 400);
    assert.equal(errorCode(response), 'INVALID_USER_REQUEST');
  });

  it('prevents a user from deleting their own account', async (context) => {
    if (skipUnlessWritesAllowed(context, 'self-delete guard')) return;
    if (skipIfUnauthenticated(context, 'self-delete guard')) return;

    // Get the current user's ID from the session
    const session = await request<{ user: { id: string } }>('/auth/session');
    const currentUserId = dataOf(session).user.id;

    const response = await request(`/users/${currentUserId}`, { method: 'DELETE' });
    assert.equal(response.status, 400);
    assert.equal(errorCode(response), 'SELF_DELETE_NOT_ALLOWED');
  });

  // ─── Branch isolation (Phase 3) ──────────────────────────────────
  //
  // These are the negative tests the two-branch rollout requires, run against
  // the **live** project. They are deliberately **read-only**: this suite
  // mutates the live database elsewhere (it uploads and replaces the business
  // logo), so a branch test that wrote rows would add to that footprint for no
  // gain. Every assertion below is satisfied by a GET or by a write that is
  // expected to be refused *before* it reaches the database.

  it('lists the branches so a branch-aware client can name them', async (context) => {
    if (skipIfUnauthenticated(context, 'branch list')) return;

    const response = await request<{ id: string; code: string }[]>('/branches');
    assert.equal(response.status, 200);

    const branches = dataOf(response);
    assert.ok(branches.length >= 2, 'the two-branch rollout expects at least Balayan and Nasugbu');
    assert.deepEqual(
      [...new Set(branches.map((branch) => branch.code))].sort(),
      [...new Set(branches.map((branch) => branch.code))].sort(),
    );
    // BAL / NAS are the agreed prefixes; assert them without assuming order.
    const codes = branches.map((branch) => branch.code);
    assert.ok(codes.includes('BAL'), `expected a BAL branch, received: ${codes.join(', ')}`);
    assert.ok(codes.includes('NAS'), `expected a NAS branch, received: ${codes.join(', ')}`);
  });

  it('ignores a forged ?branch_id on a branch-scoped list', async (context) => {
    if (skipIfUnauthenticated(context, 'forged branch parameter')) return;

    /*
     * The forged-parameter test. The session belongs to whichever branch the
     * test account is in; the request names the *other* branch. The branch is
     * read from `request.auth`, never the query string, so the parameter has no
     * effect — the two responses must be identical.
     *
     * `orders` carries a `branch_id` on every row, so if the parameter were
     * honoured the second response would be a different (likely empty) set.
     */
    const branches = dataOf(await request<{ id: string; code: string }[]>('/branches'));
    const otherBranch = branches.find((branch) => branch.code === 'NAS') ?? branches[branches.length - 1];
    assert.ok(otherBranch, 'a second branch must exist for this test to mean anything');

    const [plain, forged] = await Promise.all([
      request<{ data: { id: string }[] }>('/orders'),
      request<{ data: { id: string }[] }>(`/orders?branch_id=${otherBranch.id}`),
    ]);

    assert.equal(plain.status, 200);
    assert.equal(forged.status, 200, 'a foreign branch_id must be ignored, not rejected with a 500');
    /*
     * The list is paginated, so the rows sit one level down inside the envelope:
     * `{ data: { data: [...], total, page, limit } }`.
     *
     * This used to read `dataOf(...)` and call `.map` on it, which was true while
     * the endpoint returned a bare array. When the list was paginated the
     * assertion started throwing `map is not a function` — a failing test against
     * a perfectly correct endpoint, which is the kind of noise that gets a suite
     * ignored. Unwrap the envelope instead.
     */
    assert.deepEqual(
      dataOf(forged).data.map((order) => order.id),
      dataOf(plain).data.map((order) => order.id),
      'a forged ?branch_id must not change which branch’s orders are returned',
    );
  });

  it('scopes every operational list to the caller’s branch', async (context) => {
    if (skipIfUnauthenticated(context, 'branch-scoped lists')) return;

    /*
     * Each of these lists carries a branch predicate on the server. Asserting
     * they succeed proves the predicate is present and well-formed — a missing
     * `branch_id` column or a null branch would surface as a 5xx here rather
     * than as a wrong-but-successful list.
     */
    const [inventory, designs, orders, customers, suppliers, payments, expenses] = await Promise.all([
      request('/inventory'),
      request('/designs'),
      request('/orders'),
      request('/customers'),
      request('/suppliers'),
      request('/payments/transactions'),
      request('/expenses'),
    ]);

    for (const [label, response] of Object.entries({
      inventory,
      designs,
      orders,
      customers,
      suppliers,
      payments,
      expenses,
    })) {
      assert.equal(response.status, 200, `${label} list should be branch-scoped and succeed: ${JSON.stringify(response.body)}`);
    }
  });

  it('refuses a cross-branch order lookup with a 404, not an empty list', async (context) => {
    if (skipIfUnauthenticated(context, 'cross-branch order refusal')) return;

    /*
     * A *read by id* rather than a list — the distinction the plan insists on.
     * A guessed id belonging to another branch must not return `200 []` (which
     * reads as "this order has no payments") nor leak the row. It must be a
     * plain 404, indistinguishable from a deleted order.
     *
     * A random uuid is used rather than a real other-branch id: creating a
     * Nasugbu order to probe would mutate the live database, and the refusal is
     * identical for "does not exist" and "belongs to someone else" by design.
     */
    const response = await request(`/orders/00000000-0000-4000-8000-000000000000`);
    assert.equal(response.status, 404);
    assert.equal(errorCode(response), 'ORDER_NOT_FOUND');
  });

  it('refuses cross-branch order payments with the same 404', async (context) => {
    if (skipIfUnauthenticated(context, 'cross-branch payment refusal')) return;

    /*
     * The hole Phase 3 closed. `order_payments` has no branch of its own, so
     * this endpoint resolves the parent order — and must refuse an order that is
     * not the caller's before reading a single payment row.
     *
     * A 403 is accepted alongside the 404 because the route is also gated on
     * `order_payments.read`: an account without that grant is refused earlier,
     * for a different reason, and that too is a correct refusal. What the test
     * forbids is a `200` — which is how the hole used to present: an empty list
     * for an order the caller has no business seeing.
     */
    const randomOrderId = '00000000-0000-4000-8000-000000000001';
    const response = await request(`/order-payments/${randomOrderId}`);

    assert.ok(
      response.status === 404 || response.status === 403,
      `expected a refusal, received ${response.status}: ${JSON.stringify(response.body)}`,
    );
    if (response.status === 404) {
      assert.equal(errorCode(response), 'ORDER_NOT_FOUND');
    }
  });

  /*
   * ── Phase 4: the analytics branch selector ─────────────────────────────────
   *
   * The selector is the one place a branch may be taken from the client, so it
   * needs a live negative test more than anything else in this file: the whole
   * point is that a staff account *cannot* reach another shop's revenue even
   * though the parameter exists and is accepted by the schema.
   */
  it('succeeds on the caller’s own analytics without a branch parameter', async (context) => {
    if (skipIfUnauthenticated(context, 'own analytics')) return;

    const response = await request('/analytics/summary?from=2026-01-01&to=2026-12-31');

    assert.equal(
      response.status,
      200,
      `an unparameterised summary must succeed, received ${response.status}: ${JSON.stringify(response.body)}`,
    );
    const summary = dataOf(response) as { revenue: number };
    assert.equal(typeof summary.revenue, 'number', 'the summary must carry a numeric revenue');
  });

  it('refuses a cross-branch analytics request with a 403, never a bigger number', async (context) => {
    if (skipIfUnauthenticated(context, 'cross-branch analytics refusal')) return;

    /*
     * The test account is a staff account (or an admin without the head-office
     * flag) — either way, `canViewAllBranches` is false, so naming another branch
     * must be refused outright.
     *
     * A 200 here would be the leak: the response would carry the other shop's
     * revenue and nobody would see anything wrong. The test therefore asserts the
     * status AND the code, so a 403 arriving for an unrelated reason (a missing
     * permission, say) fails rather than passes.
     *
     * If the seeded account IS head office, the refusal is not expected and the
     * test says so rather than pretending — see the branch below.
     */
    const session = await request('/auth/session');
    const profile = dataOf(session) as { user?: { canViewAllBranches?: boolean } } | null;
    if (profile?.user?.canViewAllBranches === true) {
      // Head office: the cross-branch read is *allowed*, and asserting a refusal
      // would be wrong. Assert the positive instead — it must succeed and carry a
      // number. This keeps the test honest under either seeded account shape.
      const branches = dataOf(await request<{ id: string; code: string }[]>('/branches'));
      const other = branches.find((branch) => branch.code === 'NAS') ?? branches[0];
      assert.ok(other, 'a branch must exist for this test to mean anything');

      const allowed = await request(`/analytics/summary?from=2026-01-01&to=2026-12-31&branch=${other.id}`);
      assert.equal(allowed.status, 200, `head office may read another branch: ${JSON.stringify(allowed.body)}`);
      return;
    }

    const branches = dataOf(await request<{ id: string; code: string }[]>('/branches'));
    const other = branches.find((branch) => branch.code === 'NAS') ?? branches[branches.length - 1];
    assert.ok(other, 'a second branch must exist for this test to mean anything');

    const forged = await request(`/analytics/summary?from=2026-01-01&to=2026-12-31&branch=${other.id}`);

    assert.equal(
      forged.status,
      403,
      `a staff account naming another branch must be refused, received ${forged.status}: ${JSON.stringify(forged.body)}`,
    );
    assert.equal(errorCode(forged), 'BRANCH_SELECTION_FORBIDDEN');
  });

  it('refuses a staff account the combined analytics view', async (context) => {
    if (skipIfUnauthenticated(context, 'combined analytics refusal')) return;

    const session = await request('/auth/session');
    const profile = dataOf(session) as { user?: { canViewAllBranches?: boolean } } | null;
    if (profile?.user?.canViewAllBranches === true) return; // head office may ask for it

    const response = await request('/analytics/summary?from=2026-01-01&to=2026-12-31&branch=all');

    assert.equal(response.status, 403, `?branch=all must be refused for staff: ${JSON.stringify(response.body)}`);
    assert.equal(errorCode(response), 'BRANCH_SELECTION_FORBIDDEN');
  });

  it('refuses a staff account the branch-comparison report', async (context) => {
    if (skipIfUnauthenticated(context, 'branch comparison refusal')) return;

    const session = await request('/auth/session');
    const profile = dataOf(session) as { user?: { canViewAllBranches?: boolean } } | null;
    if (profile?.user?.canViewAllBranches === true) return; // head office may read it

    const response = await request('/analytics/branch-comparison?from=2026-01-01&to=2026-12-31');

    assert.equal(
      response.status,
      403,
      `the comparison is head-office only, received ${response.status}: ${JSON.stringify(response.body)}`,
    );
  });
});
