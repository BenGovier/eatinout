-- Read-only checks after 20261219120000_admin_staff_accounts.sql. Every statement is a SELECT.
-- Safe to re-run at any stage: after the migration, after the invitations are accepted, and after activation.

begin transaction read only;

-- 1. All seven tables exist, with RLS enabled (expect 7 rows, rls_enabled = true)
select relname as table_name, relrowsecurity as rls_enabled
from pg_class
where relnamespace = 'public'::regnamespace and relkind = 'r'
  and relname in ('admin_staff', 'admin_sessions', 'admin_login_challenges', 'admin_invitations',
                  'admin_activity_log', 'admin_security_settings', 'admin_role_promotions')
order by relname;

-- 2a. No RLS policies on these tables (expect 0 rows)
select tablename, policyname
from pg_policies
where schemaname = 'public'
  and tablename in ('admin_staff', 'admin_sessions', 'admin_login_challenges', 'admin_invitations',
                    'admin_activity_log', 'admin_security_settings', 'admin_role_promotions');

-- 2b. No anon/authenticated table grants (expect 0 rows)
select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('admin_staff', 'admin_sessions', 'admin_login_challenges', 'admin_invitations',
                     'admin_activity_log', 'admin_security_settings', 'admin_role_promotions')
  and grantee in ('anon', 'authenticated');

-- 2c. Trigger function not executable by anon/authenticated (expect both false)
select has_function_privilege('anon', 'public.admin_staff_keep_super_admin()', 'execute') as anon_can_execute,
       has_function_privilege('authenticated', 'public.admin_staff_keep_super_admin()', 'execute') as authenticated_can_execute;

-- 3. Last-Super-Admin trigger present and enabled (expect 1 row, tgenabled = 'O')
select tgname, tgenabled
from pg_trigger
where tgrelid = 'public.admin_staff'::regclass and not tgisinternal;

-- 4. Enforcement switch (expect exactly 1 row).
--    Bootstrap phase: enforcement_activated_at IS NULL. After activation: set, with enforcement_activated_by.
select enforcement_activated_at, enforcement_activated_by, updated_at,
       case when enforcement_activated_at is null then 'bootstrap' else 'enforced' end as phase
from public.admin_security_settings;

-- 5. Staff list (no secrets).
--    Bootstrap: admin@eatout.com is an active Super Admin with is_shared_account = true.
--    After activation: admin@eatout.com suspended; ben@ and dina@ active Super Admins with last_login_at set.
select u.email, u.role as users_role, s.role_key, s.status, s.is_shared_account,
       s.approved_at, s.last_login_at, s.suspended_at
from public.admin_staff s
join public.users u on u.id = s.user_id
order by s.role_key, u.email;

-- 6. Named Super Admin readiness (expect 2 rows). Before activation both must show
--    staff_status = 'active', role_key = 'super_admin', otp_sign_ins >= 1.
select n.email,
       u.id is not null                       as user_exists,
       s.role_key,
       s.status                               as staff_status,
       s.last_login_at,
       (select count(*) from public.admin_sessions x
         where x.user_id = u.id and x.auth_method = 'otp') as otp_sign_ins,
       (select i.expires_at from public.admin_invitations i
         where i.email = n.email and i.accepted_at is null and i.revoked_at is null
         order by i.created_at desc limit 1)  as open_invitation_expires_at,
       (select max(i.accepted_at) from public.admin_invitations i where i.email = n.email) as invitation_accepted_at
from (values ('ben@eatinout.com'), ('dina@eatinout.com')) as n(email)
left join public.users u on lower(u.email) = n.email and not coalesce(u.is_deleted, false)
left join public.admin_staff s on s.user_id = u.id
order by n.email;

-- 7. Active Super Admins (expect >= 1 always; expect 2 named, non-shared after activation)
select count(*)                                          as active_super_admins,
       count(*) filter (where not is_shared_account)     as active_named_super_admins,
       count(*) filter (where is_shared_account)         as active_shared_super_admins
from public.admin_staff
where role_key = 'super_admin' and status = 'active';

-- 8. Administrators in users who have NOT been approved as staff (no admin access until approved or invited)
select u.email, u.created_at
from public.users u
left join public.admin_staff s on s.user_id = u.id
where u.role = 'admin' and s.user_id is null and not coalesce(u.is_deleted, false)
order by u.created_at;

-- 9. Accounts promoted to administrator for staff access (restorable by rollback). Expect 0 rows for
--    ben@/dina@ since they are created fresh by invitation, not promoted.
select email, previous_role, promoted_at, restored_at
from public.admin_role_promotions
order by promoted_at;

-- 10. Live sessions by method. After activation expect live bootstrap sessions = 0 and no live
--     sessions for the shared account.
select x.auth_method,
       s.is_shared_account,
       count(*) filter (where x.revoked_at is null and x.expires_at > now()) as live_sessions,
       count(*)                                                              as all_sessions
from public.admin_sessions x
left join public.admin_staff s on s.user_id = x.user_id
group by x.auth_method, s.is_shared_account
order by x.auth_method, s.is_shared_account;

-- 11. Recent activity
select created_at, actor_email, module, action, status_code
from public.admin_activity_log
order by created_at desc
limit 25;

rollback;
