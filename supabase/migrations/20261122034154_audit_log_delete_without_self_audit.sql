-- Deleting an audit event is itself the cleanup operation. Do not write a
-- replacement audit event: that would keep the table's total from decreasing.
create or replace function public.delete_audit_log(
  p_log_id uuid,
  p_actor_id uuid,
  p_branch_id uuid,
  p_can_view_all_branches boolean,
  p_ip_address inet,
  p_user_agent text,
  p_request_id text default null
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  delete from public.audit_logs as log
  where log.id = p_log_id
    and (
      p_can_view_all_branches is true
      or (p_branch_id is not null and log.branch_id = p_branch_id)
    );

  return found;
end;
$$;
