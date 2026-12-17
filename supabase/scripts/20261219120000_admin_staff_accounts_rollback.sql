-- Rollback level 2: remove 20261219120000_admin_staff_accounts.sql entirely.
-- 1. Restores the original role of any customer account promoted by the prepare script.
-- 2. Drops the seven admin_* tables and the trigger function.
-- Users (other than the recorded role restore), customers, restaurants and subscriptions are untouched.
-- Accounts created by accepting an invitation remain as ordinary role 'admin' users; review them afterwards.
-- The app automatically returns to the previous single-admin behaviour (admin@eatout.com, password only)
-- once these tables are gone. The staff activity log is lost: export it first from Team > Activity.

begin;

do $$
begin
  if to_regclass('public.admin_role_promotions') is not null then
    update public.users u
    set role = p.previous_role
    from public.admin_role_promotions p
    where p.user_id = u.id and p.restored_at is null and p.previous_role is not null and u.role = 'admin';
  end if;
end $$;

drop trigger if exists admin_staff_keep_super_admin on public.admin_staff;
drop function if exists public.admin_staff_keep_super_admin();

drop table if exists public.admin_role_promotions;
drop table if exists public.admin_security_settings;
drop table if exists public.admin_activity_log;
drop table if exists public.admin_invitations;
drop table if exists public.admin_login_challenges;
drop table if exists public.admin_sessions;
drop table if exists public.admin_staff;

commit;
