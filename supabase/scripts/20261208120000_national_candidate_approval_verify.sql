-- Read-only verification for 20261208120000_national_candidate_approval.sql. Every row should report ok = true.

-- Part A: catalog checks
select 'source extraction columns' as check_name, count(*) = 3 as ok
from information_schema.columns
where table_schema = 'public' and table_name = 'national_offer_sources'
  and column_name in ('last_extracted_content_hash', 'last_extraction_at', 'last_extraction_status')
union all
select 'scan extraction columns', count(*) = 5
from information_schema.columns
where table_schema = 'public' and table_name = 'national_source_scans'
  and column_name in ('extraction_status', 'candidates_new', 'candidates_changed', 'candidates_duplicate',
                      'estimated_cost_pence')
union all
select 'extraction reset trigger', count(*) = 1
from pg_trigger where tgname = 'national_offer_sources_target_change_extraction' and not tgisinternal
union all
select 'functions exist', count(*) = 3
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('national_lease_source', 'national_record_source_extraction', 'national_approve_candidate')
union all
select 'service_role can execute', bool_and(has_function_privilege('service_role', p.oid, 'execute'))
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('national_lease_source', 'national_record_source_extraction', 'national_approve_candidate')
union all
select 'anon and authenticated cannot execute',
  not bool_or(has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('national_lease_source', 'national_record_source_extraction', 'national_approve_candidate',
                    'national_offer_sources_reset_extraction')
union all
select 'functions are not security definer', not bool_or(p.prosecdef)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('national_lease_source', 'national_record_source_extraction', 'national_approve_candidate');

-- Part B: data checks
select 'approved candidates point at automation offers' as check_name, count(*) = 0 as ok
from public.national_offer_candidates c
left join public.national_offers o on o.id = c.resulting_offer_id
where c.review_status = 'approved' and (o.id is null or o.origin is distinct from 'automation')
union all
select 'at most one pending candidate per offer key', count(*) = 0
from (select brand_id, offer_key from public.national_offer_candidates where review_status = 'pending'
      group by brand_id, offer_key having count(*) > 1) d
union all
select 'extracted hashes are well formed', count(*) = 0
from public.national_offer_sources
where last_extracted_content_hash is not null and last_extracted_content_hash !~ '^[a-f0-9]{64}$';
