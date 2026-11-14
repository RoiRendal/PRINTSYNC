-- Support the SET NULL foreign-key action when an actor account is removed.
create index if not exists order_payment_refunds_created_by_idx
  on public.order_payment_refunds(created_by)
  where created_by is not null;
