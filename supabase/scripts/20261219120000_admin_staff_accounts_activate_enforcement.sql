-- Final step. Activates mandatory email-code sign-in for every staff account and retires the shared login.
-- Aborts with nothing changed unless BOTH ben@eatinout.com and dina@eatinout.com:
--   * are active, non-shared Super Admins with no permission overrides, and
--   * have completed at least one sign-in with password + emailed code (an 'otp' session), which
--     proves the mailbox was verified and the sign-in works end to end.
-- Then, in one transaction: records activation, suspends admin@eatout.com and revokes all its sessions.
-- The app rejects any remaining shared-account cookie as soon as enforcement is recorded.
-- Production still runs the older login, which ignores admin_staff and checks only users.password_hash.
-- So this script also replaces the shared account's password_hash with a hash of a random value nobody
-- knows. Both deployments then reject its password. The old hash is kept in an RLS-locked table so
-- deactivation can restore it.
-- Undo: 20261219120000_admin_staff_accounts_deactivate_enforcement.sql

begin;

do $$
declare
  missing text;
  activated timestamptz;
begin
  select enforcement_activated_at into activated from public.admin_security_settings where id;
  if activated is not null then
    raise exception 'Enforcement already active since %.', activated;
  end if;

  select string_agg(n.email, ', ') into missing
  from (values ('ben@eatinout.com'), ('dina@eatinout.com')) as n(email)
  where not exists (
    select 1
    from public.users u
    join public.admin_staff s on s.user_id = u.id
    where lower(u.email) = n.email
      and u.role = 'admin'
      and not coalesce(u.is_deleted, false)
      and s.role_key = 'super_admin'
      and s.status = 'active'
      and not s.is_shared_account
      and s.permissions = '{}'::jsonb
      and exists (
        select 1 from public.admin_sessions a
        where a.user_id = u.id and a.auth_method = 'otp' and a.created_at >= s.approved_at
      )
  );
  if missing is not null then
    raise exception 'Not activated. Still needs Super Admin access and a completed emailed-code sign-in: %', missing;
  end if;

  if to_regprocedure('extensions.crypt(text,text)') is null
     or to_regprocedure('extensions.gen_salt(text,integer)') is null
     or to_regprocedure('extensions.gen_random_bytes(integer)') is null then
    raise exception 'pgcrypto not found in the extensions schema. Nothing changed.';
  end if;
end $$;

create table if not exists public.admin_shared_account_retirement (
  user_id                text primary key references public.users (id) on delete cascade,
  previous_password_hash text,
  retired_at             timestamptz not null default now()
);
alter table public.admin_shared_account_retirement enable row level security;
revoke all on public.admin_shared_account_retirement from anon, authenticated;

insert into public.admin_shared_account_retirement (user_id, previous_password_hash)
select u.id, u.password_hash
from public.users u join public.admin_staff s on s.user_id = u.id
where s.is_shared_account
on conflict (user_id) do nothing;

update public.users u
set password_hash = extensions.crypt(encode(extensions.gen_random_bytes(32), 'hex'), extensions.gen_salt('bf', 10))
from public.admin_staff s
where s.user_id = u.id and s.is_shared_account;

update public.admin_security_settings
set enforcement_activated_at = now(),
    enforcement_activated_by = current_user,
    updated_at = now()
where id;

update public.admin_staff s
set status = 'suspended', suspended_at = now()
from public.users u
where u.id = s.user_id and s.is_shared_account and s.status = 'active';

update public.admin_sessions a
set revoked_at = now(), revoked_reason = 'shared_account_retired'
from public.admin_staff s
where s.user_id = a.user_id and s.is_shared_account and a.revoked_at is null;

insert into public.admin_activity_log (actor_email, module, action, details)
values (current_user, 'team', 'security.enforcement.activate',
        jsonb_build_object('named_super_admins', jsonb_build_array('ben@eatinout.com', 'dina@eatinout.com')));

-- Confirmation: two active Super Admins, shared account suspended with zero live sessions and a retired password.
select u.email, s.role_key, s.status, s.is_shared_account,
       (select count(*) from public.admin_sessions a
         where a.user_id = s.user_id and a.revoked_at is null and a.expires_at > now()) as live_sessions,
       exists (select 1 from public.admin_shared_account_retirement r where r.user_id = s.user_id) as password_retired
from public.admin_staff s join public.users u on u.id = s.user_id
where s.role_key = 'super_admin'
order by s.is_shared_account, u.email;

commit;
