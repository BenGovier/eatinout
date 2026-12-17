-- Explicit approval of NAMED existing administrator accounts. Edit the list, then run after the migration.
-- Only accounts that already have users.role = 'admin' can be approved here; nobody is promoted from a
-- customer or restaurant account. Everyone else should be invited from Admin > Team & permissions.
-- The whole script rolls back if any listed email is missing, deleted, or not an administrator.
--
-- role_key: super_admin | operations_manager | national_offers | support_agent | analyst | custom

begin;

create temporary table approvals (email text not null, role_key text not null) on commit drop;

insert into approvals (email, role_key) values
  -- ('first.last@eatinout.com', 'super_admin'),
  -- ('ops.person@eatinout.com', 'operations_manager'),
  ('replace-me@example.invalid', 'super_admin');

do $$
declare
  bad text;
begin
  select string_agg(a.email, ', ') into bad
  from approvals a
  left join public.users u on lower(u.email) = lower(a.email)
  where u.id is null or u.role <> 'admin' or coalesce(u.is_deleted, false);
  if bad is not null then
    raise exception 'Not approved (missing, deleted or not role admin): %', bad;
  end if;
end $$;

insert into public.admin_staff (user_id, role_key, status, is_shared_account)
select u.id, a.role_key, 'active', false
from approvals a
join public.users u on lower(u.email) = lower(a.email)
on conflict (user_id) do update
  set role_key = excluded.role_key, status = 'active', suspended_at = null, suspended_by = null;

select u.email, s.role_key, s.status, s.is_shared_account
from public.admin_staff s join public.users u on u.id = s.user_id
order by s.role_key, u.email;

commit;
