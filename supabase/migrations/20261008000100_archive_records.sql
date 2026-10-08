-- A record can leave the lists without being destroyed.
--
-- Clearing out piled-up receipts used to mean one of two things, and both moved
-- the books:
--
--   - voiding a sale REVERSES it, which returns the stock it consumed;
--   - deleting an order runs `delete_order_with_items`, which also returns stock
--     (and writes an 'Order stock release for deletion' movement).
--
-- For a genuine historical sale that is the wrong answer. The goods were sold and
-- are gone; putting them back on the shelf inflates inventory above what is
-- physically there, and it does so silently. The owner asked to get rid of old
-- receipts WITHOUT returning the stock, and they are right.
--
-- But a hard delete carries a second cost that is easy to miss: the record stops
-- existing, so it also stops counting as revenue. Tidying a list should not change
-- a shop's sales figures.
--
-- So archiving is a flag, not a delete. An archived row:
--
--   - is excluded from the two LIST endpoints (retail sales history and the orders
--     list), which is the thing the user actually asked for;
--   - keeps its stock exactly as it is — nothing is returned, nothing deducted;
--   - still counts in analytics, reporting and exports, because those read the
--     tables directly rather than through the list endpoints;
--   - can be brought back, because nothing was destroyed.
--
-- ORDERING: this only ADDS nullable columns, and the new list queries filter on
-- them — so this must be applied **before** the code that filters ships. Against a
-- database without these columns, `archived_at` filters would fail outright
-- (PostgREST 42703 / undefined column), which is loud rather than silent but would
-- still take the lists down. Applying it first is safe the other way: nothing reads
-- the columns until the filters exist, and a null column reads as "not archived"
-- for every existing row.

alter table public.sales_transactions
  add column if not exists archived_at timestamptz;

alter table public.orders
  add column if not exists archived_at timestamptz;

comment on column public.sales_transactions.archived_at is
  'When this sale was archived (hidden from the till history). The row is kept: stock is untouched and the sale still counts as revenue. Null means live.';

comment on column public.orders.archived_at is
  'When this job was archived (hidden from the orders board). The row is kept, its stock is untouched, and it still counts in reporting. Null means live.';
