import { expect, test, type Page } from '@playwright/test';
import { auditRecord, customer, design, directoryUser, fixtureApi, insightHistoryRecord, item, order, transaction } from './fixtures';

const recordCount = 125;
const lateIndex = recordCount - 1;
const lateName = 'Cross-page needle';
const names = Array.from({ length: recordCount }, (_, index) => index === lateIndex ? lateName : `Earlier record ${index}`);

function listResponse(url: URL, rows: unknown[], audit = false) {
  const page = Number(url.searchParams.get('page') ?? '1');
  const limit = Number(url.searchParams.get(audit ? 'pageSize' : 'limit') ?? '20');
  const items = rows.slice((page - 1) * limit, page * limit);
  return audit
    ? { items, total: rows.length, page, pageSize: limit }
    : { data: items, total: rows.length, page, limit };
}

async function mockList(page: Page, endpoint: string, rows: unknown[], audit = false) {
  await page.route((url) => url.pathname === `/api/v1${endpoint}`, (route) =>
    route.fulfill({ json: { data: listResponse(new URL(route.request().url()), rows, audit) } }),
  );
}

const cases = [
  {
    label: 'stock with the low-stock and branch filters',
    url: '/inventory?stockView=list&lowStock=1&branch=balayan',
    endpoint: '/inventory',
    rows: names.map((name, index) => ({ ...item, id: `stock-${index}`, name, stock: 1 })),
    filters: { lowStock: '1', branch: 'balayan' },
  },
  {
    label: 'design repository',
    url: '/inventory?surface=designs&designView=list',
    endpoint: '/designs',
    rows: names.map((name, index) => ({ ...design, id: `design-${index}`, name })),
  },
  {
    label: 'users',
    url: '/users?usersView=list',
    endpoint: '/users',
    rows: names.map((name, index) => ({ ...directoryUser, id: `user-${index}`, name })),
  },
  {
    label: 'custom orders with Unpaid enabled',
    url: '/orders?layout=list&unpaid=true',
    endpoint: '/orders',
    rows: names.map((name, index) => ({ ...order, id: `order-${index}`, customer: name })),
    filters: { unpaid: 'true' },
  },
  {
    label: 'audit log',
    url: '/audit',
    endpoint: '/audit-logs',
    rows: names.map((name, index) => ({ ...auditRecord, id: `audit-${index}`, entityName: name })),
    audit: true,
  },
];

for (const entry of cases) {
  test(`table search finds a late record in ${entry.label}`, async ({ page }) => {
    await fixtureApi(page, 'admin');
    const requestedPages: number[] = [];
    await page.route((url) => url.pathname === `/api/v1${entry.endpoint}`, (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get(entry.audit ? 'pageSize' : 'limit') === '100') {
        const filters = Object.entries(entry.filters ?? {});
        if (filters.every(([key, value]) => url.searchParams.get(key) === value)) {
          requestedPages.push(Number(url.searchParams.get('page')));
        }
      }
      return route.fulfill({ json: { data: listResponse(url, entry.rows, entry.audit) } });
    });
    await page.goto(entry.url);
    await page.getByRole('button', { name: 'Next page' }).click();
    await expect(page.getByText('Earlier record 20', { exact: true })).toBeVisible();
    await expect(page.getByText(lateName, { exact: true })).toHaveCount(0);
    await page.getByPlaceholder('Search...').fill('  CROSS-PAGE NEEDLE  ');
    await expect(page.getByText(lateName, { exact: true })).toBeVisible();
    expect(requestedPages).toContain(2);
    await expect(page.getByRole('button', { name: 'Next page' })).toHaveCount(0);
  });
}

test('table search paginates customer matches and retries a failed page', async ({ page }) => {
  await fixtureApi(page, 'admin');
  const rows = names.map((name, index) => ({
    ...customer, id: `customer-${index}`, name,
    notes: index >= 101 ? 'Group marker' : '',
  }));
  let failSearchPage = true;
  await page.route((url) => url.pathname === '/api/v1/customers', (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('limit') === '100' && url.searchParams.get('page') === '2' && failSearchPage) {
      failSearchPage = false;
      return route.fulfill({ status: 503, json: { error: { message: 'Search page unavailable' } } });
    }
    return route.fulfill({ json: { data: listResponse(url, rows) } });
  });

  await page.goto('/customers');
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByText('Earlier record 20', { exact: true })).toBeVisible();
  const search = page.getByPlaceholder('Search...');
  await search.fill('Group marker');
  await expect(page.getByRole('alert')).toContainText('Search results could not be loaded.');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByText('Page 1 of 2 (24 total)')).toBeVisible();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByText('Page 2 of 2 (24 total)')).toBeVisible();
  await expect(page.getByText(lateName, { exact: true })).toBeVisible();
  await search.fill('marker');
  await expect(page.getByText('Page 1 of 2 (24 total)')).toBeVisible();
  await search.fill(lateName);
  await expect(page.getByText(lateName, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next page' })).toHaveCount(0);
  await search.clear();
  await expect(page.getByText('Page 2 of 7 (125 total)')).toBeVisible();
  await expect(page.getByText('Earlier record 20', { exact: true })).toBeVisible();
});

for (const view of ['retail', 'archived'] as const) {
  test(`table search reaches later sales API pages in the ${view} view`, async ({ page }) => {
    await fixtureApi(page, 'admin');
    await mockList(page, '/payments/transactions', names.map((name, index) => ({
      ...transaction,
      id: index === lateIndex ? 'TRX-LATE0124' : `TRX-REC${String(index).padStart(5, '0')}`,
      items: [{ ...transaction.items[0], name }],
    })));
    if (view === 'archived') {
      await mockList(page, '/orders', names.map((name, index) => ({
        ...order,
        id: index === lateIndex ? 'archive-JOBX0124' : `archive-JOB${String(index).padStart(5, '0')}`,
        customer: name,
      })));
    }
    await page.goto(`/orders?view=${view}&layout=list`);
    await page.getByRole('button', { name: 'Next page' }).click();
    await expect(page.getByText('#LATE0124', { exact: true })).toHaveCount(0);
    await page.getByRole('textbox', { name: view === 'retail' ? 'Filter transaction history' : 'Filter the archive' }).fill(lateName);
    await expect(page.getByText('#LATE0124', { exact: true })).toBeVisible();
    await expect(page.locator('tbody tr')).toHaveCount(view === 'archived' ? 2 : 1);
  });
}

test('Insight History searches the matching server pages from page one', async ({ page }) => {
  await fixtureApi(page, 'admin');
  const rows = names.map((overview, index) => ({
    ...insightHistoryRecord, id: `insight-${index}`, report: { ...insightHistoryRecord.report, overview },
  }));
  await page.route((url) => url.pathname === '/api/v1/analytics/insights', (route) => {
    const url = new URL(route.request().url());
    const term = url.searchParams.get('search');
    const data = listResponse(url, term ? rows.filter((row) => row.report.overview.toLowerCase().includes(term.toLowerCase())) : rows, true);
    return route.fulfill({ json: { data } });
  });
  await page.goto('/analytics/sales/history');
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByText('Earlier record 20', { exact: true })).toBeVisible();
  await page.getByPlaceholder('Search...').fill(lateName);
  await expect(page.getByText(lateName, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next page' })).toHaveCount(0);
});
