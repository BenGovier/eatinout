-- Rollback for supabase/migrations/20261207120000_national_automation_foundations.sql
--
-- Run only if the automation foundations must be removed. This deletes every row in the six automation
-- tables (sources, scan history, candidates, usage ledger, settings), the four automation columns, the
-- (id, brand_id) key and the guard trigger on national_offers. Existing national_offers rows,
-- destinations, claims, brands and audit logs are kept.
--
-- Before running:
--   1. Turn every automation switch off in Admin > National > Automation settings.
--   2. Remove NATIONAL_AUTOMATION_ENABLED (or set it to anything other than "true") and redeploy, so no
--      worker can start.
--   3. Wait until no scan run is running.
--
-- The script refuses to run when:
--   - any automation switch is still on;
--   - a scan run is still running with a live lease (a worker may be active);
--   - a dispatched external request has not been settled (its billing outcome would be lost);
--   - any national_offers row has origin = 'automation' (dropping the column would erase which offers
--     automation created).
-- If the migration is already absent the checks are skipped, a notice is raised and every statement
-- below is a no-op.

begin;
SET LOCAL lock_timeout = '5s';

do $$
declare
  v_tables integer;
  v_has_origin boolean;
begin
  select count(*) into v_tables
  from (values ('national_automation_settings'), ('national_offer_sources'), ('national_scan_runs'),
               ('national_source_scans'), ('national_offer_candidates'), ('national_api_usage')) t(name)
  where to_regclass('public.' || t.name) is not null;

  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'national_offers' and column_name = 'origin'
  ) into v_has_origin;

  if v_tables = 0 and not v_has_origin then
    raise notice 'National automation migration is already absent; nothing to roll back.';
    return;
  end if;

  if to_regclass('public.national_automation_settings') is not null then
    -- Blocks concurrent settings changes until this transaction ends.
    lock table public.national_automation_settings in share row exclusive mode;
    if exists (
      select 1 from public.national_automation_settings
      where manual_scanning_enabled or scheduled_scanning_enabled or ai_extraction_enabled
         or auto_publication_enabled or auto_expiry_enabled or daily_summary_enabled
    ) then
      raise exception 'Rollback stopped: turn every automation switch off first.';
    end if;
  end if;

  if to_regclass('public.national_scan_runs') is not null then
    lock table public.national_scan_runs in share row exclusive mode;
    if exists (
      select 1 from public.national_scan_runs where status = 'running' and lease_expires_at > now()
    ) then
      raise exception 'Rollback stopped: a scan run is still active. Stop all workers and wait for it to finish.';
    end if;
  end if;

  if to_regclass('public.national_api_usage') is not null then
    lock table public.national_api_usage in share row exclusive mode;
    if exists (
      select 1 from public.national_api_usage where status = 'reserved' and dispatched_at is not null
    ) then
      raise exception 'Rollback stopped: dispatched API requests are unsettled. Record their actual cost first.';
    end if;
  end if;

  if v_has_origin and exists (select 1 from public.national_offers where origin = 'automation') then
    raise exception 'Rollback stopped: automation-created offers exist. Review them before rolling back.';
  end if;
end;
$$;

drop function if exists public.national_reject_candidate(uuid, text, uuid, text);
drop function if exists public.national_settle_api_usage(uuid, text, integer, integer, integer, integer);
drop function if exists public.national_authorize_api_dispatch(uuid, text);
drop function if exists public.national_reserve_api_budget(text, text, integer, integer, integer, integer, uuid, uuid);
drop function if exists public.national_record_source_scan(uuid, text, uuid, text, integer, text, text, text, text, integer);
drop function if exists public.national_finish_scan_run(uuid, text, text, text);
drop function if exists public.national_lease_due_sources(uuid, text, integer, integer);
drop function if exists public.national_start_scan_run(text, text, text, integer);

drop trigger if exists national_offers_origin_immutable on public.national_offers;
drop function if exists public.national_offers_guard_origin();

-- Tables that reference national_offers (id, brand_id) or national_offer_sources go first.
drop table if exists public.national_api_usage;
drop table if exists public.national_offer_candidates;
drop table if exists public.national_source_scans;

drop index if exists public.national_offers_source_idx;
drop index if exists public.national_offers_brand_offer_key_idx;
alter table public.national_offers
  drop constraint if exists national_offers_source_id_fkey,
  drop constraint if exists national_offers_id_brand_key,
  drop constraint if exists national_offers_offer_key_format,
  drop constraint if exists national_offers_manual_has_no_automation_links,
  drop constraint if exists national_offers_origin_check,
  drop column if exists last_verified_at,
  drop column if exists offer_key,
  drop column if exists source_id,
  drop column if exists origin;

alter table if exists public.national_offer_sources drop constraint if exists national_offer_sources_lease_run_fkey;
drop table if exists public.national_scan_runs;
drop trigger if exists national_offer_sources_target_change on public.national_offer_sources;
drop table if exists public.national_offer_sources;
drop function if exists public.national_offer_sources_guard_verification();
drop table if exists public.national_automation_settings;

commit;
