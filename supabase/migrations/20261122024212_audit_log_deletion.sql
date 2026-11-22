-- Audit trail deletion is deliberately narrower than audit reading. Removing an
-- entry must leave a new entry describing what was removed, and the delete plus
-- that replacement record must commit or roll back together.
insert into public.permissions (key, description)
values ('audit.delete', 'Delete audit log events')
on conflict (key) do nothing;

insert into public.role_permissions (role_id, permission_id)
select roles.id, permissions.id
from public.roles
join public.permissions on permissions.key = 'audit.delete'
where roles.name = 'admin'
on conflict do nothing;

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
declare
  deleted_log public.audit_logs%rowtype;
begin
  delete from public.audit_logs as log
  where log.id = p_log_id
    and (
      p_can_view_all_branches is true
      or (p_branch_id is not null and log.branch_id = p_branch_id)
    )
  returning log.* into deleted_log;

  if not found then
    return false;
  end if;

  perform public.write_audit_log(
    p_actor_id,
    'audit_log.deleted',
    'audit_log',
    deleted_log.id::text,
    jsonb_build_object(
      'deletedAction', deleted_log.action,
      'deletedEntityType', deleted_log.entity_type,
      'deletedEntityId', deleted_log.entity_id,
      'deletedAt', deleted_log.created_at
    ),
    p_ip_address,
    p_user_agent,
    p_request_id,
    deleted_log.branch_id
  );

  return true;
end;
$$;

revoke all on function public.delete_audit_log(uuid, uuid, uuid, boolean, inet, text, text)
  from public, anon, authenticated;
grant execute on function public.delete_audit_log(uuid, uuid, uuid, boolean, inet, text, text)
  to service_role;
