-- Rollback for supabase/migrations/20261207120000_national_automation_foundations.sql
--
-- Run only if the automation foundations must be removed. This deletes every row in the six automation
-- tables (sources, scan history, candidates, usage ledger, settings) and the four automation columns on
-- national_offers. Existing national_offers rows, destinations, claims, brands and audit logs are kept.
--
-- Refuses to run while any national_offers row has origin = 'automation', because dropping the column
-- would erase which offers were created by automation.

begin;
SET LOCAL lock_timeout = '5s';

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'national_offers' and column_name = 'origin'
  ) and exists (select 1 from public.national_offers where origin = 'automation') then
    raise exception 'Rollback stopped: automation-created offers exist. Review them before rolling back.';
  end if;
end;
$$;

drop function if exists public.national_review_candidate(uuid, text, text, uuid, text, text);
drop function if exists public.national_settle_api_usage(uuid, text, integer, integer);
drop function if exists public.national_reserve_api_budget(text, text, integer, integer, uuid, uuid);
drop function if exists public.national_finish_scan_run(uuid, text, text, text);
drop function if exists public.national_lease_due_sources(uuid, text, integer, integer);
drop function if exists public.national_start_scan_run(text, text, text, integer);

drop trigger if exists national_offers_origin_immutable on public.national_offers;
drop function if exists public.national_offers_guard_origin();

drop index if exists public.national_offers_source_idx;
drop index if exists public.national_offers_brand_offer_key_idx;
alter table public.national_offers
  drop constraint if exists national_offers_source_id_fkey,
  drop constraint if exists national_offers_offer_key_format,
  drop constraint if exists national_offers_manual_has_no_automation_links,
  drop constraint if exists national_offers_origin_check,
  drop column if exists last_verified_at,
  drop column if exists offer_key,
  drop column if exists source_id,
  drop column if exists origin;

drop table if exists public.national_api_usage;
drop table if exists public.national_offer_candidates;
drop table if exists public.national_source_scans;
alter table if exists public.national_offer_sources drop constraint if exists national_offer_sources_lease_run_fkey;
drop table if exists public.national_scan_runs;
drop table if exists public.national_offer_sources;
drop table if exists public.national_automation_settings;

commit;
