import type { Page } from '@playwright/test';
import type { AuditLogRecord, Customer, Design, InsightHistoryRecord, InventoryItem, Order, Transaction, UserSummary } from '@printsync/shared-types';
import { appOrigin, welcomeOrigin } from '../playwright.responsive.config';

export const item: InventoryItem = {
  id: 'fixture-stock',
  sku: 'STOCK-UNCOATED-HEAVYWEIGHT-A4-0123456789',
  name: 'Heavyweight paper for large-format custom screen printing',
  description: '',
  category: 'Paper',
  stock: 20,
  reorderLevel: 5,
  price: 250,
  costPrice: 120,
  uom: 'pc',
  imageUrl: null,
  createdAt: '2026-11-05T04:00:00Z',
  updatedAt: '2026-11-05T04:00:00Z',
  branchId: 'balayan',
};

export const design: Design = {
  id: 'fixture-design',
  name: 'Holiday Print',
  category: 'Holiday',
  month: 12,
  imageUrl: 'https://fixtures.invalid/holiday-print.png',
  createdAt: '2026-11-05',
  updatedAt: '2026-11-05T04:00:00Z',
  assetType: 'image/png',
  assetSizeBytes: 1200,
};

export const order: Order = {
  id: 'fixture-order',
  branchId: 'balayan',
  customer: 'International Community Printing Partnership and Volunteers',
  date: '2026-11-05',
  dueDate: '2026-11-08',
  item: item.name,
  lineItems: [{ name: item.name, quantity: 2, unitPrice: item.price }],
  quantity: 2,
  amount: 500,
  totalPaid: 250,
  balanceDue: 250,
  status: 'In Production',
  isCustom: true,
  notes: '',
  updatedAt: '2026-11-05T04:00:00Z',
};

export const transaction: Transaction = {
  id: 'TRX-20261105-0001',
  branchId: 'balayan',
  status: 'completed',
  items: [{ name: 'Heavyweight paper', quantity: 2, unitPrice: 250 }],
  subtotal: 500,
  discount: 0,
  tax: 0,
  total: 500,
  paymentMethod: 'Cash',
  paymentAmount: 500,
  customer: 'Fixture Retail Customer',
  date: '2026-11-05',
};

export const customer: Customer = {
  id: 'fixture-customer',
  name: 'Fixture Customer',
  phone: '09123456789',
  email: 'customer@example.test',
  notes: '',
  branchId: 'balayan',
  branchName: 'Balayan',
  createdAt: '2026-11-05T04:00:00Z',
  updatedAt: '2026-11-05T04:00:00Z',
};

export const directoryUser: UserSummary = {
  id: 'fixture-staff',
  name: 'Fixture Staff Member',
  email: 'staff@example.test',
  phone: '09987654321',
  role: 'staff',
  branchId: 'balayan',
  canViewAllBranches: false,
  imageUrl: null,
  createdAt: '2026-11-05T04:00:00Z',
  access: ['orders', 'inventory'],
};

export const auditRecord: AuditLogRecord = {
  id: 'fixture-audit',
  actorId: 'admin',
  actorName: 'Fixture Admin',
  action: 'order.created',
  entityType: 'order',
  entityId: order.id,
  entityName: 'Fixture audit order',
  branchId: 'balayan',
  branchName: 'Balayan',
  metadata: {},
  ipAddress: null,
  userAgent: null,
  createdAt: '2026-11-05T04:00:00Z',
};

export const insightHistoryRecord: InsightHistoryRecord = {
  id: 'fixture-insight',
  feature: 'sales',
  report: {
    overview: 'Fixture sales overview',
    keyFindings: ['Finding one', 'Finding two', 'Finding three'],
    riskWatchout: 'No unusual risk.',
    recommendedAction: 'Review current sales.',
    confidence: 0.9,
  },
  branchId: null,
  createdBy: 'admin',
  createdByName: 'Fixture Admin',
  createdAt: '2026-11-05T04:00:00Z',
};

const settings = {
  businessName: 'IC Printing Services',
  address: 'Balayan',
  vatRate: 0,
  currencySymbol: '₱',
  logoUrl: null,
  quantityDiscountTiers: [
    { minQuantity: 6, maxQuantity: 10, percent: 5 },
    { minQuantity: 11, maxQuantity: 20, percent: 8 },
    { minQuantity: 21, maxQuantity: 50, percent: 10 },
    { minQuantity: 51, maxQuantity: 100, percent: 15 },
  ],
  buyXGetOneThreshold: 12,
};

function paginated<T>(data: T[]) {
  return { data, page: 1, limit: 20, total: data.length };
}

export async function fixtureApi(page: Page, role: 'admin' | 'staff' | 'signed-out', scenario: 'empty' | 'with-rows' = 'empty') {
  const staffPermissions = ['orders.read', 'orders.update', 'inventory.read', 'customers.read', 'pos.read', 'payments.read', 'settings.read'];
  const adminPermissions = ['analytics.read', 'dashboard.read', 'audit.read', 'users.manage', 'inventory.manage', 'customers.manage', 'designs.manage', 'orders.create', 'orders.update', 'orders.delete', 'orders.cancel', 'payments.create', 'payments.void', 'payments.delete', 'order_payments.delete'];
  let currentOrder = { ...order };
  let fixtureUoms = [
    { id: 'uom-pc', name: 'pc' },
    { id: 'uom-ream', name: 'ream' },
  ];
  let fixtureCategories = [
    { id: 'category-paper', name: 'Paper' },
    { id: 'category-packaging', name: 'Packaging' },
  ];
  let fixtureDesigns = scenario === 'with-rows' ? [design] : [];
  let designUploadMetadata: { fileName: string; contentType: string; sizeBytes: number } | null = null;
  let uploadedDesignBytes = 0;
  let createdDesign: Design | null = null;

  // Every request stays inside the browser or the two dedicated loopback servers.
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== appOrigin && url.origin !== welcomeOrigin) return route.abort();
    if (url.pathname === '/mock-design-upload' && request.method() === 'PUT') {
      uploadedDesignBytes = request.postDataBuffer()?.byteLength ?? 0;
      return route.fulfill({ status: 200, body: '' });
    }
    if (!url.pathname.startsWith('/api/v1/')) {
      return request.method() === 'GET' ? route.continue() : route.abort();
    }
    const path = url.pathname.slice('/api/v1'.length);
    const respond = (data: unknown) => route.fulfill({ json: { data } });
    if (path === '/auth/login' || path === '/auth/refresh' || (path === '/auth/session' && role === 'signed-out')) {
      return route.fulfill({ status: 401, json: { error: { message: 'Invalid session' } } });
    }
    if (request.method() === 'PATCH' && path === '/orders/' + order.id) {
      currentOrder = { ...currentOrder, ...request.postDataJSON() };
      return respond(currentOrder);
    }
    if (request.method() === 'POST' && path === '/inventory/uoms') {
      const name = String(request.postDataJSON().name);
      const created = { id: 'uom-created', name };
      fixtureUoms.push(created);
      return route.fulfill({ status: 201, json: { data: created } });
    }
    const uomMatch = /^\/inventory\/uoms\/([^/]+)$/.exec(path);
    if (request.method() === 'PATCH' && uomMatch) {
      const current = fixtureUoms.find((unit) => unit.id === uomMatch[1]);
      if (!current) return route.fulfill({ status: 404, json: { error: { message: 'Unit not found.' } } });
      const updated = { ...current, ...request.postDataJSON() };
      fixtureUoms = fixtureUoms.map((unit) => unit.id === updated.id ? updated : unit);
      return respond(updated);
    }
    if (request.method() === 'DELETE' && uomMatch) {
      if (uomMatch[1] === 'uom-pc') {
        return route.fulfill({ status: 409, json: { error: { message: 'This unit is assigned to inventory items and cannot be deleted. Disable it to prevent future use.' } } });
      }
      fixtureUoms = fixtureUoms.filter((unit) => unit.id !== uomMatch[1]);
      return route.fulfill({ status: 204 });
    }
    if (request.method() === 'POST' && path === '/inventory/categories') {
      const name = String(request.postDataJSON().name);
      const created = { id: `category-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name };
      fixtureCategories.push(created);
      return route.fulfill({ status: 201, json: { data: created } });
    }
    if (request.method() === 'POST' && path === '/designs/assets') {
      designUploadMetadata = request.postDataJSON() as typeof designUploadMetadata;
      return route.fulfill({ json: { data: { uploadUrl: `${appOrigin}/mock-design-upload`, uploadTicket: 'fixture-design-ticket' } } });
    }
    if (request.method() === 'POST' && path === '/designs/assets/complete') {
      return route.fulfill({ json: { data: {
        imageUrl: 'https://fixtures.invalid/uploaded-design.png',
        assetType: designUploadMetadata?.contentType ?? 'image/png',
        assetSizeBytes: designUploadMetadata?.sizeBytes ?? uploadedDesignBytes,
      } } });
    }
    if (request.method() === 'POST' && path === '/designs') {
      createdDesign = {
        id: 'fixture-created-design',
        createdAt: '2026-11-16',
        updatedAt: '2026-11-16T04:00:00Z',
        ...request.postDataJSON(),
      } as Design;
      fixtureDesigns = [createdDesign, ...fixtureDesigns];
      return route.fulfill({ status: 201, json: { data: createdDesign } });
    }
    if (request.method() === 'POST' && path === '/public/order-tracking') {
      const body = request.postDataJSON() as { orderIdPrefix?: string; phoneLastFour?: string };
      if (body.orderIdPrefix !== 'a2cd679a-aa0c' || 'phoneLastFour' in body) return route.fulfill({ status: 404, json: { error: { message: 'We could not find an order starting with those characters. Check them and try again.' } } });
      return route.fulfill({ json: { data: {
        orderId: order.id,
        customerName: 'Fixture Customer',
        status: order.status,
        createdAt: order.date,
        updatedAt: order.updatedAt,
        dueDate: order.dueDate,
        lines: [{ name: 'Team shirt', quantity: 2, unitPrice: 250, discount: 0 }],
        total: 500,
        totalPaid: 250,
        balanceDue: 250,
        payments: [{ id: 'fixture-payment', date: '2026-11-05T04:00:00Z', method: 'Cash', amount: 250, change: 0, refund: null }],
        receipt: {
          order: {
            ...order,
            customer: 'Fixture Customer',
            item: 'Team shirt',
            lineItems: [{ name: 'Team shirt', quantity: 2, unitPrice: 250 }],
            notes: '',
            payments: [{ id: 'fixture-payment', orderId: order.id, amount: 250, method: 'Cash', notes: '', change: 0, createdAt: '2026-11-05T04:00:00Z' }],
          },
          branding: { businessName: 'IC Printing Services - Balayan', address: 'Balayan, Batangas', currencySymbol: '₱' },
        },
      } } });
    }
    const categoryMatch = /^\/inventory\/categories\/([^/]+)$/.exec(path);
    if (request.method() === 'PATCH' && categoryMatch) {
      const current = fixtureCategories.find((category) => category.id === categoryMatch[1]);
      if (!current) return route.fulfill({ status: 404, json: { error: { message: 'Category not found.' } } });
      const updated = { ...current, ...request.postDataJSON() };
      fixtureCategories = fixtureCategories.map((category) => category.id === updated.id ? updated : category);
      return respond(updated);
    }
    if (request.method() === 'DELETE' && categoryMatch) {
      if (categoryMatch[1] === 'category-paper') {
        return route.fulfill({ status: 409, json: { error: { message: 'This category is assigned to inventory items and cannot be deleted. Change those items to another category first.' } } });
      }
      fixtureCategories = fixtureCategories.filter((category) => category.id !== categoryMatch[1]);
      return route.fulfill({ status: 204 });
    }
    if (request.method() !== 'GET') return route.abort();
    switch (path) {
      case '/auth/session':
        return respond({ user: {
          id: role, role, name: 'Responsive fixture user', email: 'fixture@example.test',
          branchId: 'balayan', canViewAllBranches: role === 'admin',
          permissions: role === 'admin' ? [...staffPermissions, ...adminPermissions] : staffPermissions,
        } });
      case '/branding/current':
        return respond({ ...settings, businessName: `${settings.businessName} - Balayan` });
      case '/branding':
      case '/settings':
        return respond(settings);
      case '/branches':
        return respond([{ id: 'balayan', name: 'Balayan' }, { id: 'nasugbu', name: 'Nasugbu' }]);
      case '/inventory':
        return respond(paginated([item]));
      case '/inventory/uoms':
        return respond(fixtureUoms);
      case '/inventory/categories':
        return respond(fixtureCategories);
      case '/designs':
        return respond(paginated(fixtureDesigns));
      case '/customers':
        return respond(paginated(scenario === 'with-rows' ? [customer] : []));
      case '/users':
        return respond(paginated(scenario === 'with-rows' ? [directoryUser] : []));
      case '/orders':
        return respond(paginated([currentOrder]));
      case '/payments/transactions':
        return respond(paginated(scenario === 'with-rows'
          ? Array.from({ length: 11 }, (_, index) => ({ ...transaction, id: `TRX-20261105-${String(index + 1).padStart(4, '0')}`, customer: index === 0 ? transaction.customer : `Fixture Retail Customer ${index + 1}` }))
          : []));
      case '/orders/summary':
        return respond({
          total: 1, asOf: '2026-11-06T04:00:00', dueToday: 0, overdue: 0,
          open: 1, collectedToday: 0, totalReceivable: 250, unpaidCount: 1, lowStock: 0,
          totalStock: 20, totalValue: 5000,
          byStatus: [{ status: 'Pending', count: 0 }, { status: 'In Production', count: 1 }, { status: 'In Transit', count: 0 }, { status: 'Delivered', count: 0 }],
          worklist: [], lowStockItems: [],
          intake14: Array.from({ length: 14 }, (_, index) => {
            const date = new Date(Date.UTC(2026, 9, 24 + index));
            return { date: date.toISOString().slice(0, 10), count: index === 0 ? 4 : 0 };
          }),
        });
      case '/orders/' + order.id:
        return respond(currentOrder);
      case '/order-payments/' + order.id:
        return respond([]);
      case '/orders/calendar':
        return respond({
          events: scenario === 'with-rows'
            ? Array.from({ length: 11 }, (_, index) => ({ ...currentOrder, id: `fixture-calendar-${index + 1}`, customer: `Calendar Customer ${index + 1}` }))
            : [currentOrder],
          undated: { count: 0, events: [] }, anchor: 'due',
        });
      case '/audit-logs':
        return respond({ items: scenario === 'with-rows' ? [auditRecord] : [], total: scenario === 'with-rows' ? 1 : 0, page: 1, pageSize: 20 });
      case '/analytics/summary':
        return respond({
          range: { from: '2026-01-01', to: '2026-11-07' },
          revenue: 2750,
          transactionCount: 6,
          orderCount: 4,
          averageTransactionValue: 458.33,
          salesByDay: [],
          ordersByStatus: [],
          topItems: [{ name: item.name, quantity: 2, revenue: 500 }],
          inventoryAlerts: 1,
        });
      case '/analytics/branch-comparison': {
        const branch = (branchId: string, code: string, name: string, revenue: number) => ({
          branchId,
          code,
          name,
          revenue,
          transactionCount: 3,
          orderCount: 2,
          averageTransactionValue: revenue / 3,
          salesByDay: [],
          topItems: [],
        });
        return respond({
          range: { from: '2026-01-01', to: '2026-11-07' },
          branches: [branch('balayan', 'BAL', 'Balayan', 1800), branch('nasugbu', 'NAS', 'Nasugbu', 950)],
          combined: {
            revenue: 2750,
            transactionCount: 6,
            orderCount: 4,
            averageTransactionValue: 458.33,
            salesByDay: [],
            topItems: [],
          },
        });
      }
      case '/analytics/product-trends':
        return respond({
          range: { from: '2026-01-01', to: '2026-11-07' },
          bucket: 'month',
          buckets: [],
        });
      case '/analytics/inventory-forecast':
        return respond({
          range: { from: '2026-01-01', to: '2026-11-07' },
          horizonDays: 30,
          items: [],
        });
      case '/analytics/sales-timeline':
        return respond({ buckets: [
          { label: 'September 2026', revenue: 1245, transactionCount: 3 },
          { label: 'October 2026', revenue: 2750, transactionCount: 6 },
        ] });
      case '/analytics/insights':
        return respond({ items: scenario === 'with-rows' ? [insightHistoryRecord] : [], total: scenario === 'with-rows' ? 1 : 0, page: 1, pageSize: 20 });
      case '/events':
        return route.fulfill({ contentType: 'text/event-stream', body: 'event: connected\ndata: {}\n\n' });
      default:
        return respond(paginated([]));
    }
  });

  return {
    getDesignUploadState: () => ({ metadata: designUploadMetadata, uploadedBytes: uploadedDesignBytes, createdDesign }),
  };
}
