-- Read-only verification for 20261207120000_national_automation_foundations.sql
-- SELECT statements only.
--
-- Part A queries read the system catalogs only. They are safe before the migration (they return empty
-- results) and after it.
-- Part B queries read the new tables and columns directly. Run them ONLY AFTER the migration: before it
-- they fail with "relation does not exist" or "column does not exist".

-- ===================================================================================================
-- Part A: catalog checks (safe before and after the migration)
-- ===================================================================================================

-- A1. The six automation tables exist with RLS enabled (after: 6 rows, all true).
select c.relname, c.relrowsecurity as rls_enabled
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
  and c.relname in ('national_offer_sources', 'national_scan_runs', 'national_source_scans',
                    'national_offer_candidates', 'national_automation_settings', 'national_api_usage')
order by 1;

-- A2. Effective table privileges per role, including inherited and default privileges.
-- After, expect:
--   public, anon, authenticated: every column false.
--   service_role: select true everywhere; insert true except on settings; update true;
--                 delete, truncate, references and trigger false everywhere.
select c.relname as table_name, r.role,
       has_table_privilege(r.role, c.oid, 'SELECT') as can_select,
       has_table_privilege(r.role, c.oid, 'INSERT') as can_insert,
       has_table_privilege(r.role, c.oid, 'UPDATE') as can_update,
       has_table_privilege(r.role, c.oid, 'DELETE') as can_delete,
       has_table_privilege(r.role, c.oid, 'TRUNCATE') as can_truncate,
       has_table_privilege(r.role, c.oid, 'REFERENCES') as can_reference,
       has_table_privilege(r.role, c.oid, 'TRIGGER') as can_trigger
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
cross join (values ('public'), ('anon'), ('authenticated'), ('service_role')) r(role)
where n.nspname = 'public' and c.relkind = 'r'
  and c.relname in ('national_offer_sources', 'national_scan_runs', 'national_source_scans',
                    'national_offer_candidates', 'national_automation_settings', 'national_api_usage')
order by 1, 2;

-- A3. Any DELETE or TRUNCATE privilege left on a new table for an application role (expect 0 rows).
select c.relname as table_name, r.role, p.privilege
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
cross join (values ('public'), ('anon'), ('authenticated'), ('service_role')) r(role)
cross join (values ('DELETE'), ('TRUNCATE')) p(privilege)
where n.nspname = 'public' and c.relkind = 'r'
  and c.relname in ('national_offer_sources', 'national_scan_runs', 'national_source_scans',
                    'national_offer_candidates', 'national_automation_settings', 'national_api_usage')
  and has_table_privilege(r.role, c.oid, p.privilege);

-- A4. No RLS policies on new tables (expect 0 rows: service-role only).
select tablename, policyname from pg_policies
where schemaname = 'public'
  and tablename in ('national_offer_sources', 'national_scan_runs', 'national_source_scans',
                    'national_offer_candidates', 'national_automation_settings', 'national_api_usage');

-- A5. Effective function privileges (after: 10 rows).
-- Expect service_role true and every other role false, except the two guard (trigger) functions, which
-- must be false for every role including service_role.
select p.proname, pg_get_function_identity_arguments(p.oid) as arguments,
       has_function_privilege('public', p.oid, 'execute') as public,
       has_function_privilege('anon', p.oid, 'execute') as anon,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
       has_function_privilege('service_role', p.oid, 'execute') as service_role
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('national_start_scan_run', 'national_lease_due_sources', 'national_finish_scan_run',
                    'national_record_source_scan', 'national_reserve_api_budget',
                    'national_authorize_api_dispatch', 'national_settle_api_usage', 'national_reject_candidate',
                    'national_offers_guard_origin', 'national_offer_sources_guard_verification')
order by 1;

-- A6. New national_offers columns (after: origin text not null default 'manual'; others nullable).
select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'national_offers'
  and column_name in ('origin', 'source_id', 'offer_key', 'last_verified_at')
order by column_name;

-- A7. Constraints added by the migration.
select conrelid::regclass as table_name, conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where connamespace = 'public'::regnamespace
  and (conrelid::regclass::text in ('national_offer_sources', 'national_scan_runs', 'national_source_scans',
                                    'national_offer_candidates', 'national_automation_settings', 'national_api_usage')
       or conname in ('national_offers_origin_check', 'national_offers_manual_has_no_automation_links',
                      'national_offers_offer_key_format', 'national_offers_source_id_fkey',
                      'national_offers_id_brand_key'))
order by 1, 2;

-- A8. Concurrency and duplicate-prevention indexes.
select tablename, indexname, indexdef
from pg_indexes
where schemaname = 'public'
  and indexname in ('national_scan_runs_single_running_idx', 'national_offer_candidates_one_pending_idx',
                    'national_offer_candidates_no_repeat_idx', 'national_api_usage_idempotency_key_key',
                    'national_offer_sources_brand_url_key', 'national_offers_brand_offer_key_idx',
                    'national_offer_sources_due_idx', 'national_offers_id_brand_key')
order by 1, 2;

-- A9. Guard triggers (after: national_offers_origin_immutable for INSERT, UPDATE and DELETE, and
-- national_offer_sources_target_change for UPDATE; all BEFORE).
select event_object_table, trigger_name, action_timing, event_manipulation
from information_schema.triggers
where event_object_schema = 'public'
  and trigger_name in ('national_offers_origin_immutable', 'national_offer_sources_target_change')
order by 1, 2, 4;

-- A10. Pre-existing objects untouched: existing national tables still have RLS and no anon/authenticated grants.
select c.relname, c.relrowsecurity
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
  and c.relname in ('national_brands', 'national_offers', 'national_offer_destinations',
                    'national_offer_claims', 'national_admin_audit_logs', 'national_offer_events')
order by 1;
select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and table_name like 'national_%' and grantee in ('anon', 'authenticated');

-- ===================================================================================================
-- Part B: data checks (run ONLY AFTER the migration)
-- ===================================================================================================

-- B1. Settings singleton: every switch off, GBP 50 budget, 150 daily and 4,500 monthly Firecrawl credits.
select manual_scanning_enabled, scheduled_scanning_enabled, ai_extraction_enabled,
       auto_publication_enabled, auto_expiry_enabled, daily_summary_enabled,
       monthly_budget_pence, daily_firecrawl_credit_limit, monthly_firecrawl_credit_limit,
       max_sources_per_run, max_retries, max_input_tokens_per_extraction,
       max_output_tokens_per_extraction, monthly_ai_token_limit, version
from public.national_automation_settings;

-- B2. Every existing offer is manual with no automation links (expect automation = 0, linked_manual = 0).
select count(*) filter (where origin = 'manual') as manual,
       count(*) filter (where origin = 'automation') as automation,
       count(*) filter (where origin = 'manual'
                        and (source_id is not null or offer_key is not null or last_verified_at is not null)) as linked_manual
from public.national_offers;

-- B3. Ledger health (expect 0 rows straight after the migration). Later, rows here show dispatched requests
-- still awaiting their actual cost, or committed requests that exceeded their reservation.
select id, provider, status, dispatched_at, exceeded_reservation, estimated_cost_pence, actual_cost_pence
from public.national_api_usage
where (status = 'reserved' and dispatched_at is not null) or exceeded_reservation
order by reserved_at desc;
