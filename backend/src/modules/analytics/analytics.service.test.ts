import assert from 'node:assert/strict';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { analyticsYearToDate, getProductTrends, getSalesTimeline } from './analytics.service.js';

test('analytics year to date rolls over at Manila midnight', () => {
  assert.deepEqual(analyticsYearToDate('Asia/Manila', new Date('2026-12-31T15:59:59Z')), {
    from: '2026-01-01', to: '2026-12-31',
  });
  assert.deepEqual(analyticsYearToDate('Asia/Manila', new Date('2026-12-31T16:00:00Z')), {
    from: '2027-01-01', to: '2027-01-01',
  });
});

test('sales and product trends keep shop-local ISO weeks together across New Year', async () => {
  const rowsByTable: Record<string, unknown[]> = {
    sales_transactions: [{ created_at: '2026-12-31T12:00:00Z', total: 120 }],
    order_payments: [
      { created_at: '2027-01-03T15:59:59Z', amount: 80 },
      { created_at: '2027-01-03T16:00:00Z', amount: 50 },
    ],
    order_payment_refunds: [],
    sales_transaction_items: [
      { name: 'Shirt', quantity: 2, transaction: { created_at: '2026-12-31T12:00:00Z' } },
    ],
    order_items: [
      { name: 'Shirt', quantity: 3, order: { created_at: '2027-01-03T15:59:59Z' } },
      { name: 'Shirt', quantity: 1, order: { created_at: '2027-01-03T16:00:00Z' } },
    ],
  };
  const supabase = {
    from(table: string) {
      const query = {
        select: () => query,
        eq: () => query,
        neq: () => query,
        gte: () => query,
        lte: () => query,
        order: () => query,
        limit: () => query,
        maybeSingle: async () => ({ data: { time_zone: 'Asia/Manila' } }),
        range: async () => {
          assert.ok(Object.hasOwn(rowsByTable, table), `Unexpected table ${table}`);
          return { data: rowsByTable[table], error: null };
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
  const range = { from: '2026-12-28', to: '2027-01-10' };

  const sales = await getSalesTimeline(supabase, range, 'week');
  assert.deepEqual(sales.buckets, [
    { label: '2026 W53', revenue: 200, transactionCount: 2 },
    { label: '2027 W01', revenue: 50, transactionCount: 1 },
  ]);

  const products = await getProductTrends(supabase, range, 'week');
  assert.deepEqual(products.buckets, [
    { label: '2026 W53', items: [{ name: 'Shirt', quantity: 5 }] },
    { label: '2027 W01', items: [{ name: 'Shirt', quantity: 1 }] },
  ]);
});
