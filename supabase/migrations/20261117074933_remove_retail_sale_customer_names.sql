-- Retail receipts are anonymous. Clear historical identities and make the POS
-- sale wrapper ignore customer fields from any older or non-UI client.
update public.sales_transactions
set customer = '', customer_id = null
where customer <> '' or customer_id is not null;

create or replace function public.pos_create_sale(p_args jsonb, p_phone text, p_email text, p_allow_duplicate boolean)
returns public.sales_transactions
language plpgsql security definer set search_path = public as $$
declare
  v_existing public.sales_transactions;
  v_branch uuid := (p_args->>'p_branch_id')::uuid;
begin
  -- Preserve idempotent replay semantics while ensuring customer fields from
  -- older clients cannot be resolved, created, or written to retail receipts.
  perform pg_advisory_xact_lock(hashtextextended(v_branch::text || ':' || (p_args->>'p_idempotency_key'), 1));
  select * into v_existing from public.sales_transactions
    where branch_id = v_branch and idempotency_key = p_args->>'p_idempotency_key';
  if found then return v_existing; end if;

  return public.create_transaction_with_payment(
    p_subtotal => (p_args->>'p_subtotal')::numeric, p_discount => (p_args->>'p_discount')::numeric,
    p_tax => (p_args->>'p_tax')::numeric, p_total => (p_args->>'p_total')::numeric,
    p_payment_method => p_args->>'p_payment_method', p_received_amount => (p_args->>'p_received_amount')::numeric,
    p_created_by => (p_args->>'p_created_by')::uuid, p_items => p_args->'p_items',
    p_idempotency_key => p_args->>'p_idempotency_key', p_audit_request_id => p_args->>'p_audit_request_id',
    p_audit_ip_address => nullif(p_args->>'p_audit_ip_address', '')::inet, p_audit_user_agent => p_args->>'p_audit_user_agent',
    p_customer => null, p_customer_id => null, p_branch_id => v_branch);
end; $$;

revoke all on function public.pos_create_sale(jsonb,text,text,boolean) from public, anon, authenticated;
grant execute on function public.pos_create_sale(jsonb,text,text,boolean) to service_role;
