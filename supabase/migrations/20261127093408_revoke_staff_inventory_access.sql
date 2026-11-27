delete from public.role_permissions as grants
using public.roles, public.permissions
where grants.role_id = roles.id
  and grants.permission_id = permissions.id
  and roles.name = 'staff'
  and permissions.key = 'inventory.read';
