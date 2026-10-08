-- Change given on an order payment.
--
-- DEPLOY ORDER: **ADD a column the new API selects → run BEFORE the API.**
-- The updated `orderPayments` service reads `change` on every list, so the old
-- code keeps working against this schema and the new code must not run without
-- it. This migration is additive and safe to apply first.
--
-- Why the column exists at all.
--
-- `order_payments.amount` is the amount **applied to the order** — the money that
-- belongs to the job. It is not the cash the customer put on the counter. When a
-- customer tenders more than they still owe, the excess is change: it is handed
-- straight back and it is not revenue, not a balance, and not a deposit.
--
-- Before this column there was nowhere to put that fact, and the ceiling on
-- `amount` did not exist either, so a ₱2,500 tender against a ₱2,300 order was
-- written down as ₱2,500 paid — `total_paid` totalled more than the order was
-- worth, and the receipt in the customer's hand over-stated what they paid.
-- The service now clamps the applied amount to the outstanding balance and
-- records the difference here, so the ledger stays true at ₱2,300 while the
-- counter still has a written record that ₱200 went back.
--
-- Defaulted to 0 rather than made nullable: every historical row gave no change
-- (the concept did not exist), so zero is the honest value and consumers never
-- have to branch on null. It is also `check (change >= 0)` — change is money
-- returned, and a negative one would mean the customer owed more, which is what
-- `amount` already says.

alter table public.order_payments
  add column if not exists change numeric(12, 2) not null default 0
    check (change >= 0);

comment on column public.order_payments.amount is
  'Amount applied to the order. Never more than the outstanding balance at the time of recording; any excess tendered is stored in `change`.';
comment on column public.order_payments.change is
  'Cash handed back to the customer on this payment. Not revenue and not a credit — it is money that passed through the till.';
