-- Read-only verification for 20261207120000_national_automation_foundations.sql
-- SELECT statements only. Safe to run before (expect empty results) and after the migration.

-- 1. The six automation tables exist with RLS enabled (expect 6 rows, all true).
select c.relname, c.relrowsecurity as rls_enabled
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
  and c.relname in ('national_offer_sources', 'national_scan_runs', 'national_source_scans',
                    'national_offer_candidates', 'national_automation_settings', 'national_api_usage')
order by 1;

-- 2. No privileges for public / anon / authenticated on new tables (expect 0 rows).
select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('national_offer_sources', 'national_scan_runs', 'national_source_scans',
                     'national_offer_candidates', 'national_automation_settings', 'national_api_usage')
  and grantee in ('PUBLIC', 'anon', 'authenticated');

-- 3. service_role privileges (expect SELECT/UPDATE on settings; SELECT/INSERT/UPDATE elsewhere; no DELETE).
select table_name, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and grantee = 'service_role'
  and table_name in ('national_offer_sources', 'national_scan_runs', 'national_source_scans',
                     'national_offer_candidates', 'national_automation_settings', 'national_api_usage')
order by 1, 2;

-- 4. No RLS policies on new tables (expect 0 rows: service-role only).
select tablename, policyname from pg_policies
where schemaname = 'public'
  and tablename in ('national_offer_sources', 'national_scan_runs', 'national_source_scans',
                    'national_offer_candidates', 'national_automation_settings', 'national_api_usage');

-- 5. Settings singleton with every switch off and GBP 50 budget (expect 1 row: all false, 5000).
select manual_scanning_enabled, scheduled_scanning_enabled, ai_extraction_enabled,
       auto_publication_enabled, auto_expiry_enabled, daily_summary_enabled,
       monthly_budget_pence, daily_firecrawl_credit_limit, monthly_firecrawl_credit_limit,
       max_sources_per_run, max_retries, max_input_tokens_per_extraction,
       max_output_tokens_per_extraction, monthly_ai_token_limit, version
from public.national_automation_settings;

-- 6. New national_offers columns (expect origin text not null default 'manual'; others nullable).
select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'national_offers'
  and column_name in ('origin', 'source_id', 'offer_key', 'last_verified_at')
order by column_name;

-- 7. Every existing offer is manual with no automation links (expect automation = 0, linked_manual = 0).
select count(*) filter (where origin = 'manual') as manual,
       count(*) filter (where origin = 'automation') as automation,
       count(*) filter (where origin = 'manual'
                        and (source_id is not null or offer_key is not null or last_verified_at is not null)) as linked_manual
from public.national_offers;

-- 8. Constraints added by the migration.
select conrelid::regclass as table_name, conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where connamespace = 'public'::regnamespace
  and (conrelid::regclass::text in ('national_offer_sources', 'national_scan_runs', 'national_source_scans',
                                    'national_offer_candidates', 'national_automation_settings', 'national_api_usage')
       or conname in ('national_offers_origin_check', 'national_offers_manual_has_no_automation_links',
                      'national_offers_offer_key_format', 'national_offers_source_id_fkey'))
order by 1, 2;

-- 9. Concurrency and duplicate-prevention indexes.
select tablename, indexname, indexdef
from pg_indexes
where schemaname = 'public'
  and indexname in ('national_scan_runs_single_running_idx', 'national_offer_candidates_one_pending_idx',
                    'national_offer_candidates_no_repeat_idx', 'national_api_usage_idempotency_key_key',
                    'national_offer_sources_brand_url_key', 'national_offers_brand_offer_key_idx',
                    'national_offer_sources_due_idx')
order by 1, 2;

-- 10. Functions are executable by service_role only (expect service_role true, others false).
select p.proname,
       has_function_privilege('service_role', p.oid, 'execute') as service_role,
       has_function_privilege('anon', p.oid, 'execute') as anon,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('national_start_scan_run', 'national_lease_due_sources', 'national_finish_scan_run',
                    'national_reserve_api_budget', 'national_settle_api_usage', 'national_review_candidate')
order by 1;

-- 11. Origin immutability trigger present (expect 1 row, BEFORE UPDATE).
select trigger_name, action_timing, event_manipulation
from information_schema.triggers
where event_object_schema = 'public' and event_object_table = 'national_offers'
  and trigger_name = 'national_offers_origin_immutable';

-- 12. Pre-existing objects untouched: existing national tables still have RLS and no anon/authenticated grants.
select c.relname, c.relrowsecurity
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
  and c.relname in ('national_brands', 'national_offers', 'national_offer_destinations',
                    'national_offer_claims', 'national_admin_audit_logs', 'national_offer_events')
order by 1;
select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and table_name like 'national_%' and grantee in ('anon', 'authenticated');
