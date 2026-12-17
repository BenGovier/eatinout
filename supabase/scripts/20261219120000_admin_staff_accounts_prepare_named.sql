-- Step 2 of activation. Run AFTER the migration and AFTER reviewing the read-only check script.
-- Grants Super Admin to ben@eatinout.com and dina@eatinout.com ONLY where an account already exists.
--   * Existing administrator (role 'admin'): approved as Super Admin. No user data changes.
--   * Existing customer (role 'user'): users.role becomes 'admin'; the prior role is recorded in
--     admin_role_promotions so rollback restores it. Password, name, subscription and all other data are untouched.
--   * Not found: skipped. Invite that address from Admin > Team & Permissions as Super Admin instead.
--   * Deleted, restaurant, unknown role or duplicate address: the whole script aborts with nothing changed.
-- Enforcement is NOT activated here, and the shared login stays active. Idempotent: safe to run again.

begin;

create temporary table named_super_admins (email text primary key) on commit drop;
insert into named_super_admins (email) values ('ben@eatinout.com'), ('dina@eatinout.com');

do $$
declare
  bad text;
begin
  if to_regclass('public.admin_staff') is null or to_regclass('public.admin_role_promotions') is null then
    raise exception 'Run supabase/migrations/20261219120000_admin_staff_accounts.sql first.';
  end if;

  select string_agg(lower(u.email), ', ') into bad
  from public.users u
  where lower(u.email) in (select email from named_super_admins)
  group by lower(u.email)
  having count(*) > 1;
  if bad is not null then
    raise exception 'Duplicate accounts for: %. Review manually.', bad;
  end if;

  select string_agg(u.email || ' (' || coalesce(u.role, 'null') ||
                    case when coalesce(u.is_deleted, false) then ', deleted' else '' end || ')', ', ')
    into bad
  from named_super_admins n
  join public.users u on lower(u.email) = n.email
  where coalesce(u.is_deleted, false) or u.role is null or u.role not in ('admin', 'user');
  if bad is not null then
    raise exception 'Not changed, needs manual review: %', bad;
  end if;
end $$;

-- Record the prior role of customer accounts before promoting them (first promotion wins; reruns keep it).
insert into public.admin_role_promotions (user_id, email, previous_role)
select u.id, lower(u.email), u.role
from named_super_admins n
join public.users u on lower(u.email) = n.email
where u.role = 'user'
on conflict (user_id) do nothing;

update public.users u
set role = 'admin'
from named_super_admins n
where lower(u.email) = n.email and u.role = 'user';

insert into public.admin_staff (user_id, role_key, permissions, status, is_shared_account)
select u.id, 'super_admin', '{}'::jsonb, 'active', false
from named_super_admins n
join public.users u on lower(u.email) = n.email
where u.role = 'admin'
on conflict (user_id) do update
  set role_key = 'super_admin', permissions = '{}'::jsonb, status = 'active',
      suspended_at = null, suspended_by = null;

-- Result: one row per named address.
select
  n.email,
  case when u.id is null then 'not found: send invitation' else 'ready: sign in with password + emailed code' end as status,
  s.role_key, s.status as staff_status,
  p.previous_role as recorded_previous_role
from named_super_admins n
left join public.users u on lower(u.email) = n.email
left join public.admin_staff s on s.user_id = u.id
left join public.admin_role_promotions p on p.user_id = u.id
order by n.email;

commit;
