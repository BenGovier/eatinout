-- Rollback for 20261219120000_admin_staff_accounts.sql.
-- Drops only the five admin_* tables and the trigger function. Users, customers, restaurants and
-- subscriptions are untouched. The app automatically returns to the previous single-admin behaviour
-- once these tables are gone. The staff activity log is lost: export it first from Team > Activity.

begin;

drop trigger if exists admin_staff_keep_super_admin on public.admin_staff;
drop function if exists public.admin_staff_keep_super_admin();

drop table if exists public.admin_activity_log;
drop table if exists public.admin_invitations;
drop table if exists public.admin_login_challenges;
drop table if exists public.admin_sessions;
drop table if exists public.admin_staff;

commit;
