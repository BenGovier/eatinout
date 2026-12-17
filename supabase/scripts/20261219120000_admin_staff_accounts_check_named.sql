-- READ-ONLY. Safe to run before or after the migration. Changes nothing.
-- Shows whether the two named Super Admin addresses and the shared login already exist, and as what.
-- Run it in a read-only transaction to be certain: the final ROLLBACK discards nothing because nothing is written.

begin transaction read only;

-- 1. Account lookup (case-insensitive). One row per address, even if no account exists.
select
  n.email                                   as requested_email,
  u.id                                      as user_id,
  u.email                                   as stored_email,
  u.role                                    as current_role,
  coalesce(u.is_deleted, false)             as is_deleted,
  (u.password_hash is not null)             as has_password,
  u.created_at,
  case
    when u.id is null                         then 'NOT FOUND -> invite from Team & Permissions'
    when coalesce(u.is_deleted, false)        then 'DELETED -> stop, review manually'
    when u.role = 'admin'                     then 'EXISTING ADMIN -> approve with prepare script'
    when u.role = 'user'                      then 'EXISTING CUSTOMER -> promote with prepare script (prior role recorded)'
    when u.role = 'restaurant'                then 'RESTAURANT ACCOUNT -> stop, review manually'
    else                                           'UNKNOWN ROLE -> stop, review manually'
  end                                       as next_step
from (values ('ben@eatinout.com'), ('dina@eatinout.com'), ('admin@eatout.com')) as n(email)
left join public.users u on lower(u.email) = n.email
order by n.email;

-- 2. Duplicate addresses differing only by case (must be zero rows for each address).
select lower(email) as email, count(*) as accounts
from public.users
where lower(email) in ('ben@eatinout.com', 'dina@eatinout.com', 'admin@eatout.com')
group by lower(email)
having count(*) > 1;

-- 3. Customer-side data attached to the named addresses (preserved by every script; shown for the record).
select u.email, u.subscription_status, u.is_trialing, u.has_subscribed_before
from public.users u
where lower(u.email) in ('ben@eatinout.com', 'dina@eatinout.com');

-- 4. Staff state, only if the migration has already been applied (returns an error-free empty result otherwise).
select
  to_regclass('public.admin_staff')             is not null as staff_tables_present,
  to_regclass('public.admin_security_settings') is not null as enforcement_switch_present;

rollback;
