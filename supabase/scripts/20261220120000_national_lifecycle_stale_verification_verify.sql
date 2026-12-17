-- Read-only checks for 20261220120000_national_lifecycle_stale_verification.sql.
-- Rows with ok = true or false are checks. Rows with ok = null are information for the operator (see detail).
select 'functions' as section, 'flag_unverified exists with expected signature' as check_name,
  to_regprocedure('public.national_automation_flag_unverified(integer)') is not null as ok, null::text as detail
union all
select 'functions', 'flag_unverified never updates national_offers',
  coalesce((select p.prosrc !~* 'update\s+public\.national_offers' and p.prosrc not like '%''paused''%'
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'national_automation_flag_unverified'), false), null
union all
select 'functions', 'pause_unverified only delegates to flag_unverified',
  coalesce((select p.prosrc like '%national_automation_flag_unverified%' and p.prosrc not like '%paused%'
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'national_automation_pause_unverified'), false), null
union all
select 'functions', 'service_role can execute; anon and authenticated cannot',
  has_function_privilege('service_role', 'public.national_automation_flag_unverified(integer)', 'execute')
  and has_function_privilege('service_role', 'public.national_automation_pause_unverified(integer)', 'execute')
  and not has_function_privilege('anon', 'public.national_automation_flag_unverified(integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.national_automation_flag_unverified(integer)', 'execute')
  and not has_function_privilege('anon', 'public.national_automation_pause_unverified(integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.national_automation_pause_unverified(integer)', 'execute'), null
union all
select 'tasks', 'task kind allows verification_review',
  coalesce((select pg_get_constraintdef(c.oid) like '%verification_review%' from pg_constraint c
    where c.conrelid = 'public.national_admin_tasks'::regclass and c.conname = 'national_admin_tasks_kind_check'), false), null
union all
select 'deadlines', 'no live offer is past its expiry or review deadline (run after the next cron pass)',
  not exists (select 1 from public.national_offers o
    where o.publication_status = 'published'
      and ((o.ends_at is not null and o.ends_at <= now())
           or (o.ends_at is null and o.review_due_at is not null and o.review_due_at <= now()))), null
union all
select 'data', 'live automation offers not verified for 72 hours (stay live, flagged for review)', null,
  (select count(*)::text from public.national_offers o
    where o.origin = 'automation' and o.publication_status = 'published'
      and coalesce(o.last_verified_at, o.created_at) <= now() - interval '72 hours')
union all
select 'data', 'open verification review tasks', null,
  (select count(*)::text from public.national_admin_tasks where kind = 'verification_review' and status = 'open')
union all
select 'data', 'offers still paused by the former 72-hour rule (review; republish if still running)', null,
  (select coalesce(string_agg(b.name || ': ' || coalesce(o.title, o.id::text), '; ' order by b.name), 'none')
    from public.national_offers o join public.national_brands b on b.id = o.brand_id
    where o.publication_status = 'paused' and o.lifecycle_paused_reason = 'unverified');
