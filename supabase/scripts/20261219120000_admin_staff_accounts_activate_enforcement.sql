-- Final step. Activates mandatory email-code sign-in for every staff account and retires the shared login.
-- Aborts with nothing changed unless BOTH ben@eatinout.com and dina@eatinout.com:
--   * are active, non-shared Super Admins with no permission overrides, and
--   * have completed at least one sign-in with password + emailed code (an 'otp' session), which
--     proves the mailbox was verified and the sign-in works end to end.
-- Then, in one transaction: records activation, suspends admin@eatout.com and revokes all its sessions.
-- The app rejects any remaining shared-account cookie as soon as enforcement is recorded.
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
end $$;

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

-- Confirmation: two active Super Admins, shared account suspended with zero live sessions.
select u.email, s.role_key, s.status, s.is_shared_account,
       (select count(*) from public.admin_sessions a
         where a.user_id = s.user_id and a.revoked_at is null and a.expires_at > now()) as live_sessions
from public.admin_staff s join public.users u on u.id = s.user_id
where s.role_key = 'super_admin'
order by s.is_shared_account, u.email;

commit;
