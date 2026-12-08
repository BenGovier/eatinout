-- Rolls back 20261210120000_national_offer_lifecycle_corrected.sql. FOR REVIEW; run manually.
-- Removes only the lifecycle objects. Source scan frequencies raised to 24 hours are not restored.
-- Offers already paused stay paused; lifecycle reasons, counters and run markers are dropped.
-- Next scan times shortened by installation are not restored. No verification timestamp was reset by installation.

begin;
SET LOCAL lock_timeout = '5s';

do $$
begin
  perform 1 from public.national_automation_settings
  where id = '00000000-0000-0000-0000-000000000001'::uuid for update;
  if exists (select 1 from public.national_automation_settings where auto_publication_enabled or auto_expiry_enabled or scheduled_scanning_enabled) then
    raise exception 'Lifecycle rollback stopped: disable automatic publication, lifecycle monitoring and scheduled scanning first';
  end if;
  if exists (select 1 from public.national_scan_runs where status = 'running') then
    raise exception 'Lifecycle rollback stopped: a scan is running';
  end if;
end;
$$;

drop trigger if exists national_offers_clear_lifecycle_reason on public.national_offers;
drop function if exists public.national_offers_clear_lifecycle_reason();
drop function if exists public.national_automation_record_check(uuid, text, uuid, text, boolean, text[]);
drop function if exists public.national_automation_pause_unverified(integer);

alter table public.national_automation_settings drop constraint if exists national_automation_settings_lifecycle_publication_check;
alter table public.national_offer_sources drop column if exists last_lifecycle_run_id;
alter table public.national_offer_sources drop constraint if exists national_offer_sources_daily_monitoring_check;
alter table public.national_offers drop constraint if exists national_offers_lifecycle_paused_reason_check;
alter table public.national_offers drop constraint if exists national_offers_lifecycle_missing_checks_check;
alter table public.national_offers
  drop column if exists lifecycle_paused_reason,
  drop column if exists lifecycle_missing_checks;

commit;
