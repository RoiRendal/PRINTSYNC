-- Make the idempotency key unique per branch, not globally.
--
-- ### The defect this closes
--
-- `create_transaction_with_payment` has an idempotency guard so a retried
-- checkout returns the sale it already made instead of charging twice. The guard
-- selected the existing row by key **alone**:
--
--     where idempotency_key = p_idempotency_key
--
-- The key is client-generated, and the index behind it was globally unique
-- (unqualified `idempotency_key text ... unique` in 20260930000200), so a
-- Nasugbu till presenting a key a Balayan till had already used matched
-- Balayan's row. The function then **returns** that row instead of inserting —
-- which is the correct replay behaviour for the *same* sale and exactly wrong
-- for a different one:
--
--   * the Nasugbu cashier is handed Balayan's transaction as their own receipt
--   * no row is inserted, so **no stock is deducted**
--   * no payment is recorded
--   * and no error is raised at any point
--
-- The sale disappears. It is the only finding in the audit that can lose money
-- with nothing on screen to indicate it happened.
--
-- ### Both lookup sites are branch-blind, not one
--
-- The guard runs twice by design — once up front, and again in the
-- `exception when unique_violation` handler that resolves a race between two
-- concurrent checkouts of the same sale. Both selected by key alone; both are
-- scoped here. Fixing only the first would leave the losing side of a race
-- handing back the other branch's sale.
--
-- ### Why the branch predicate is a SELECT change and not a new check
--
-- The in-function comment is explicit that the replay guard MUST run *before*
-- the branch is validated, so a legitimate retry is never blocked by a
-- branch check a differently-configured client might fail. Adding a predicate to
-- the SELECT preserves that property exactly: the guard still never raises, and a
-- branch mismatch simply means "no existing row found", so execution falls
-- through to the insert — which the composite index below now lets succeed where
-- the global one would have rejected it with a unique violation.
--
-- No new failure mode is introduced, and no legitimate same-branch replay changes
-- behaviour: the same key in the same branch still returns the same row.
--
-- ### The index swap is the other half
--
-- Scoping only the SELECT would still leave the global unique index rejecting the
-- Nasugbu insert with a unique violation — which the handler would then translate
-- into "return Balayan's sale" again. The predicate and the index have to move
-- together or neither is effective. So the global partial index is replaced by a
-- composite partial index on `(branch_id, idempotency_key)`.
--
-- The `where idempotency_key is not null` predicate is carried over unchanged:
-- a sale with no key must not collide with another keyless sale.
--
-- Pre-flight (all confirmed on the live project, 2026-10-11):
--   * §3 — exactly one index: `sales_transactions_idempotency_key_key`, global.
--   * §4 — **zero rows** for "is any key used by more than one branch", so the
--     composite index will build. That query is the only thing that can make this
--     migration fail, and it is re-run in the PR description.
--   * §5 — `create_transaction_with_payment` has exactly ONE arity, so the
--     `drop` below targets the live function and leaves no stale overload.
--
-- ⚠ The signature is 15 arguments, not 14. The trailing `p_branch_id uuid` was
-- added by 20261002000400. Dropping the wrong arity is silent: the drop matches
-- nothing, `create or replace` adds a SECOND overload, and the branch-blind
-- original stays live and stays called. Confirmed against the live catalogue
-- rather than copied from a plan.

drop index if exists public.sales_transactions_idempotency_key_key;

create unique index if not exists sales_transactions_branch_id_idempotency_key_key
  on public.sales_transactions (branch_id, idempotency_key)
  where idempotency_key is not null;

-- Dropped first to match the house pattern in 20261002000400, and because the
-- arity is what makes `create or replace` safe: with the signature unchanged it
-- would replace cleanly, but naming the full 15-argument arity here means a
-- future signature change cannot silently leave this one live.
drop function if exists public.create_transaction_with_payment(
  numeric, numeric, numeric, numeric, text, numeric, uuid, jsonb, text, text, inet, text, text, uuid, uuid
);

create or replace function public.create_transaction_with_payment(
  p_subtotal numeric,
  p_discount numeric,
  p_tax numeric,
  p_total numeric,
  p_payment_method text,
  p_received_amount numeric,
  p_created_by uuid,
  p_items jsonb,
  p_idempotency_key text default null,
  p_audit_request_id text default null,
  p_audit_ip_address inet default null,
  p_audit_user_agent text default null,
  p_customer text default null,
  p_customer_id uuid default null,
  p_branch_id uuid default null
)
returns public.sales_transactions
language plpgsql
security definer
set search_path = public
as $$
declare
  created_transaction public.sales_transactions;
  existing_transaction public.sales_transactions;
  item jsonb;
  inventory_id uuid;
  item_quantity integer;
  item_name text;
  item_price numeric;
  item_line_discount numeric;
  item_stock integer;
  stock_item_name text;
  calculated_subtotal numeric := 0;
  calculated_line_discounts numeric := 0;
begin
  -- ── Replay guard. MUST run before the branch is validated. ─────────────────
  -- A replay of a committed checkout must return the original sale unchanged, so
  -- it must not be blocked by anything — including a branch check that a retry
  -- from a differently-configured client might fail.
  if p_idempotency_key is not null then
    if length(btrim(p_idempotency_key)) not between 8 and 128 then
      raise exception 'Invalid idempotency key';
    end if;

    select * into existing_transaction
    from public.sales_transactions
    where idempotency_key = p_idempotency_key
      and branch_id = p_branch_id;

    if found then
      return existing_transaction;
    end if;
  end if;

  if p_discount < 0 or p_tax < 0 or p_payment_method not in ('Cash', 'Card', 'Custom Order')
    or p_received_amount <= 0 or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 then
    raise exception 'Invalid transaction details';
  end if;

  -- NEW: a sale without a branch is not a sale this system can file.
  if p_branch_id is null then
    raise exception 'A branch is required to record a sale';
  end if;

  for item in select * from jsonb_array_elements(p_items)
  loop
    inventory_id := nullif(item->>'itemId', '')::uuid;
    item_quantity := (item->>'quantity')::integer;
    item_name := btrim(item->>'name');
    item_price := coalesce((item->>'unitPrice')::numeric, 0);
    item_line_discount := coalesce((item->>'lineDiscount')::numeric, 0);

    if item_quantity is null or item_quantity <= 0 or item_name = '' or item_price < 0 then
      raise exception 'Invalid transaction item';
    end if;

    if item_line_discount < 0 or round(item_line_discount, 2) > round(item_quantity * item_price, 2) then
      raise exception 'Invalid transaction item discount';
    end if;

    if inventory_id is not null then
      perform 1 from public.inventory_items where id = inventory_id;
      if not found then
        raise exception 'Inventory item not found';
      end if;
    end if;

    calculated_subtotal := calculated_subtotal + (item_quantity * item_price);
    calculated_line_discounts := calculated_line_discounts + item_line_discount;
  end loop;

  if round(calculated_subtotal, 2) <> round(p_subtotal, 2)
    or round(calculated_line_discounts, 2) > round(p_discount, 2)
    or p_discount > p_subtotal
    or round(p_subtotal - p_discount + p_tax, 2) <> round(p_total, 2)
    or round(p_received_amount, 2) <> round(p_total, 2) then
    raise exception 'Transaction totals do not match the items';
  end if;

  -- ── Insert. The unique index is what actually makes this concurrency-safe. ──
  begin
    insert into public.sales_transactions (
      subtotal, discount, tax, total, payment_method, created_by, idempotency_key, customer, customer_id,
      branch_id, reference
    )
    values (
      p_subtotal, p_discount, p_tax, p_total, p_payment_method, p_created_by, p_idempotency_key,
      btrim(coalesce(p_customer, '')), p_customer_id,
      p_branch_id,
      public.next_document_number(p_branch_id, 'sale')
    )
    returning * into created_transaction;
  exception when unique_violation then
    select * into existing_transaction
    from public.sales_transactions
    where idempotency_key = p_idempotency_key
      and branch_id = p_branch_id;

    if not found then
      raise;
    end if;

    return existing_transaction;
  end;

  for item in select * from jsonb_array_elements(p_items)
  loop
    inventory_id := nullif(item->>'itemId', '')::uuid;
    item_quantity := (item->>'quantity')::integer;
    item_name := btrim(item->>'name');
    item_price := coalesce((item->>'unitPrice')::numeric, 0);
    item_line_discount := coalesce((item->>'lineDiscount')::numeric, 0);

    if inventory_id is not null then
      -- NEW: the row lock and the stock comparison are on the branch's own item.
      -- The predicate includes `branch_id = p_branch_id`, so a Nasugbu till
      -- cannot sell down a Balayan shelf even if it is handed a Balayan item id.
      select name, stock
        into stock_item_name, item_stock
      from public.inventory_items
      where id = inventory_id and branch_id = p_branch_id
      for update;

      if not found then
        raise exception 'Inventory item not found for this branch';
      end if;

      if item_stock < item_quantity then
        raise exception 'Only % left in stock for "%" (% requested).',
          item_stock, stock_item_name, item_quantity
          using detail = json_build_object(
            'itemId', inventory_id,
            'itemName', stock_item_name,
            'available', item_stock,
            'requested', item_quantity
          )::text;
      end if;

      update public.inventory_items
      set stock = stock - item_quantity
      where id = inventory_id;

      insert into public.inventory_movements (inventory_item_id, quantity, reason, actor_id)
      values (inventory_id, -item_quantity, 'Transaction stock deduction', p_created_by);
    end if;

    insert into public.sales_transaction_items (transaction_id, inventory_item_id, name, quantity, unit_price, line_discount)
    values (created_transaction.id, inventory_id, item_name, item_quantity, item_price, item_line_discount);
  end loop;

  insert into public.payments (transaction_id, amount, method, received_by)
  values (created_transaction.id, p_received_amount, p_payment_method, p_created_by);

  perform public.write_audit_log(
    p_actor_id => p_created_by,
    p_action => 'transaction.created',
    p_entity_type => 'sales_transaction',
    p_entity_id => created_transaction.id::text,
    p_metadata => jsonb_build_object('total', created_transaction.total, 'paymentMethod', created_transaction.payment_method, 'reference', created_transaction.reference),
    p_ip_address => p_audit_ip_address,
    p_user_agent => p_audit_user_agent,
    p_request_id => p_audit_request_id
  );

  return created_transaction;
end;
$$;

revoke all on function public.create_transaction_with_payment(
  numeric, numeric, numeric, numeric, text, numeric, uuid, jsonb, text, text, inet, text, text, uuid, uuid
) from public, anon, authenticated;

grant execute on function public.create_transaction_with_payment(
  numeric, numeric, numeric, numeric, text, numeric, uuid, jsonb, text, text, inet, text, text, uuid, uuid
) to service_role;
