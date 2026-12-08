-- Read-only verification for 20261209120000_national_offer_automation.sql. Every row should report ok = true.

-- Part A: catalog checks
select 'source image reuse column' as check_name, count(*) = 1 as ok
from information_schema.columns
where table_schema = 'public' and table_name = 'national_offer_sources' and column_name = 'image_reuse_authorised'
union all
select 'candidate automation columns', count(*) = 3
from information_schema.columns
where table_schema = 'public' and table_name = 'national_offer_candidates'
  and column_name in ('automation_status', 'automation_reasons', 'automation_checked_at')
union all
select 'candidate automation constraints', count(*) = 2
from pg_constraint
where conrelid = 'public.national_offer_candidates'::regclass
  and conname in ('national_offer_candidates_automation_status_check',
                  'national_offer_candidates_automation_reasons_check')
union all
select 'automation images table', count(*) = 1
from information_schema.tables
where table_schema = 'public' and table_name = 'national_automation_images'
union all
select 'automation images row level security', bool_and(c.relrowsecurity)
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname = 'national_automation_images'
union all
select 'automation images hidden from anon and authenticated',
  not bool_or(has_table_privilege(r, 'public.national_automation_images', 'select'))
from unnest(array['anon', 'authenticated']) as r
union all
select 'functions exist', count(*) = 4
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('national_automation_register_image', 'national_automation_apply_offer',
                    'national_automation_mark_verified', 'national_automation_expire_offers')
union all
select 'service_role can execute', bool_and(has_function_privilege('service_role', p.oid, 'execute'))
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('national_automation_register_image', 'national_automation_apply_offer',
                    'national_automation_mark_verified', 'national_automation_expire_offers')
union all
select 'anon and authenticated cannot execute',
  not bool_or(has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('national_automation_register_image', 'national_automation_apply_offer',
                    'national_automation_mark_verified', 'national_automation_expire_offers')
union all
select 'functions are not security definer', not bool_or(p.prosecdef)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('national_automation_register_image', 'national_automation_apply_offer',
                    'national_automation_mark_verified', 'national_automation_expire_offers');

-- Part B: data checks
select 'image reuse off for existing sources' as check_name, count(*) = 0 as ok
from public.national_offer_sources where image_reuse_authorised
union all
select 'candidate automation reasons are arrays', count(*) = 0
from public.national_offer_candidates where jsonb_typeof(automation_reasons) <> 'array';
