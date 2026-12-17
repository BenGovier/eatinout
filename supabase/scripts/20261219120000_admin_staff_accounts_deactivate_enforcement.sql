-- Rollback level 1: undo activate_enforcement only. Keeps all staff accounts, sessions and the activity log.
-- Returns to the bootstrap phase: the shared admin@eatout.com login is reactivated and can sign in with its
-- password only; every other staff account still needs the emailed code.
-- Use only if both named Super Admins lose access. Re-run activate_enforcement once resolved.

begin;

-- Must run before reactivation: the trigger blocks reactivating the shared account while enforcement is set.
update public.admin_security_settings
set enforcement_activated_at = null, enforcement_activated_by = null, updated_at = now()
where id;

update public.admin_staff
set status = 'active', suspended_at = null, suspended_by = null
where is_shared_account and status = 'suspended';

-- Put back the shared account's original password (retired by activate_enforcement).
do $$
begin
  if to_regclass('public.admin_shared_account_retirement') is not null then
    update public.users u
    set password_hash = r.previous_password_hash
    from public.admin_shared_account_retirement r
    where r.user_id = u.id;
    drop table public.admin_shared_account_retirement;
  end if;
end $$;

insert into public.admin_activity_log (actor_email, module, action, details)
values (current_user, 'team', 'security.enforcement.deactivate', '{}'::jsonb);

select u.email, s.role_key, s.status, s.is_shared_account
from public.admin_staff s join public.users u on u.id = s.user_id
where s.role_key = 'super_admin'
order by s.is_shared_account desc, u.email;

commit;
