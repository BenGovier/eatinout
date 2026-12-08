-- Rolls back 20261210120000_national_offer_lifecycle.sql. FOR REVIEW; run manually.
-- Removes only the lifecycle objects. Source scan frequencies raised to 24 hours are not restored.
-- Offers already paused by lifecycle monitoring stay paused; only their recorded reason is dropped.

begin;
SET LOCAL lock_timeout = '5s';

do $$
begin
  if to_regclass('public.national_automation_settings') is not null
     and exists (select 1 from public.national_automation_settings where auto_publication_enabled or auto_expiry_enabled) then
    raise exception 'Lifecycle rollback stopped: disable automatic publication and lifecycle monitoring first';
  end if;
end;
$$;

drop trigger if exists national_offers_clear_lifecycle_reason on public.national_offers;
drop function if exists public.national_offers_clear_lifecycle_reason();
drop function if exists public.national_automation_record_check(uuid, text, uuid, text, boolean, text[]);
drop function if exists public.national_automation_pause_unverified(integer);

alter table public.national_offer_sources drop constraint if exists national_offer_sources_daily_monitoring_check;
alter table public.national_offers drop constraint if exists national_offers_lifecycle_paused_reason_check;
alter table public.national_offers drop constraint if exists national_offers_lifecycle_missing_checks_check;
alter table public.national_offers
  drop column if exists lifecycle_paused_reason,
  drop column if exists lifecycle_missing_checks;

commit;
