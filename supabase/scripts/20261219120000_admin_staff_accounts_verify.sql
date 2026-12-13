-- Read-only checks after 20261219120000_admin_staff_accounts.sql. Every statement is a SELECT.

begin transaction read only;

-- 1. All five tables exist, with RLS enabled (expect 5 rows, rls_enabled = true)
select relname as table_name, relrowsecurity as rls_enabled
from pg_class
where relnamespace = 'public'::regnamespace
  and relname in ('admin_staff', 'admin_sessions', 'admin_login_challenges', 'admin_invitations', 'admin_activity_log')
order by relname;

-- 2. No RLS policies and no anon/authenticated grants (expect 0 rows each)
select tablename, policyname from pg_policies
where schemaname = 'public' and tablename like 'admin\_%' escape '\'
  and tablename in ('admin_staff', 'admin_sessions', 'admin_login_challenges', 'admin_invitations', 'admin_activity_log');

select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('admin_staff', 'admin_sessions', 'admin_login_challenges', 'admin_invitations', 'admin_activity_log')
  and grantee in ('anon', 'authenticated');

-- 3. Last-Super-Admin trigger present (expect 1 row)
select tgname, tgenabled from pg_trigger
where tgrelid = 'public.admin_staff'::regclass and not tgisinternal;

-- 4. Staff list (no secrets). Expect the shared login as an active Super Admin, is_shared_account = true
select u.email, s.role_key, s.status, s.is_shared_account, s.approved_at, s.last_login_at
from public.admin_staff s join public.users u on u.id = s.user_id
order by s.role_key, u.email;

-- 5. Administrators who have NOT been approved yet (they have no admin access until approved or invited)
select u.email, u.created_at
from public.users u
left join public.admin_staff s on s.user_id = u.id
where u.role = 'admin' and s.user_id is null and not coalesce(u.is_deleted, false)
order by u.created_at;

-- 6. Active Super Admins (expect >= 1)
select count(*) as active_super_admins
from public.admin_staff where role_key = 'super_admin' and status = 'active';

-- 7. Sessions and recent activity
select count(*) filter (where revoked_at is null and expires_at > now()) as live_sessions,
       count(*) as all_sessions
from public.admin_sessions;

select created_at, actor_email, module, action, status_code
from public.admin_activity_log order by created_at desc limit 25;

rollback;
