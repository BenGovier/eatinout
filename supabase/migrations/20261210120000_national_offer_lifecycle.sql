-- Phase 3B: automated lifecycle monitoring for automation-origin national offers.
-- FOR REVIEW. Not applied by the application; run manually after review.
--
--   * national_offers.lifecycle_missing_checks: consecutive successful, complete checks that did not find the offer.
--   * national_offers.lifecycle_paused_reason: why lifecycle monitoring paused the offer ('withdrawn', 'unverified').
--   * national_automation_record_check: records one source check. Present offers are verified and reset;
--     absent offers are counted only when the check was a complete fresh extraction; two in a row pause the offer.
--     Failed scrapes never reach this function, so they are never treated as a withdrawal.
--   * national_automation_pause_unverified: pauses published automation offers not verified for 72 hours.
--
-- Both functions only act while auto_expiry_enabled (shown to administrators as "Lifecycle monitoring") is on,
-- and only on origin = 'automation' offers. Manual offers are never touched.

begin;
SET LOCAL lock_timeout = '5s';

do $$
begin
  if not exists (select 1 from pg_proc where proname = 'national_automation_expire_offers') then
    raise exception 'Lifecycle migration stopped: apply 20261209120000_national_offer_automation.sql first';
  end if;
  if exists (select 1 from public.national_automation_settings where auto_publication_enabled or auto_expiry_enabled) then
    raise exception 'Lifecycle migration stopped: disable automatic publication and lifecycle monitoring first';
  end if;
end;
$$;

-- 1. Columns --------------------------------------------------------------------------------------
alter table public.national_offers
  add column if not exists lifecycle_missing_checks integer not null default 0,
  add column if not exists lifecycle_paused_reason text;

alter table public.national_offers drop constraint if exists national_offers_lifecycle_missing_checks_check;
alter table public.national_offers
  add constraint national_offers_lifecycle_missing_checks_check check (lifecycle_missing_checks >= 0);

alter table public.national_offers drop constraint if exists national_offers_lifecycle_paused_reason_check;
alter table public.national_offers
  add constraint national_offers_lifecycle_paused_reason_check
  check (lifecycle_paused_reason is null or (origin = 'automation' and lifecycle_paused_reason in ('withdrawn', 'unverified')));

-- Monitoring starts from now: existing offers get a fresh 72-hour window instead of being paused on day one.
update public.national_offers
set last_verified_at = now()
where origin = 'automation' and publication_status = 'published';

-- 2. Recording a check ----------------------------------------------------------------------------
create or replace function public.national_automation_record_check(
  p_run_id uuid,
  p_lease_owner text,
  p_source_id uuid,
  p_mode text,
  p_complete boolean,
  p_offer_keys text[]
)
returns table (offer_id text, action text)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_enabled boolean;
  v_keys text[] := coalesce(p_offer_keys, array[]::text[]);
  v_row record;
begin
  if p_mode not in ('unchanged', 'extracted') then
    raise exception 'p_mode must be unchanged or extracted';
  end if;

  select s.auto_expiry_enabled into v_enabled
  from public.national_automation_settings s where s.id = '00000000-0000-0000-0000-000000000001'::uuid for share;
  if not coalesce(v_enabled, false) then
    return;
  end if;

  -- Only the run that currently holds this source's lease may record a check for it.
  if not exists (
    select 1
    from public.national_scan_runs r
    join public.national_offer_sources s on s.lease_run_id = r.id
    where r.id = p_run_id and r.status = 'running' and r.lease_owner = p_lease_owner and r.lease_expires_at > now()
      and s.id = p_source_id and s.lease_expires_at > now()
  ) then
    return;
  end if;

  perform set_config('national.automation_actor', 'on', true);

  if p_mode = 'unchanged' then
    -- Same content as the last successful extraction: offers that were present then are still present.
    -- Offers already counted as missing are neither verified nor counted again.
    update public.national_offers o
    set last_verified_at = now()
    where o.source_id = p_source_id and o.origin = 'automation' and o.publication_status = 'published'
      and o.lifecycle_missing_checks = 0;
    return;
  end if;

  update public.national_offers o
  set last_verified_at = now(), lifecycle_missing_checks = 0
  where o.source_id = p_source_id and o.origin = 'automation' and o.offer_key = any (v_keys);

  -- An incomplete check (page cut short) proves presence but never absence.
  if not coalesce(p_complete, false) then
    return;
  end if;

  for v_row in
    update public.national_offers o
    set lifecycle_missing_checks = o.lifecycle_missing_checks + 1
    where o.source_id = p_source_id and o.origin = 'automation' and o.publication_status = 'published'
      and (o.offer_key is null or not (o.offer_key = any (v_keys)))
    returning o.id::text as id, o.brand_id, o.lifecycle_missing_checks as missing
  loop
    if v_row.missing >= 2 then
      update public.national_offers o
      set publication_status = 'paused', lifecycle_paused_reason = 'withdrawn', updated_by = NULL, updated_at = now()
      where o.id::text = v_row.id and o.origin = 'automation' and o.publication_status = 'published';
      insert into public.national_admin_audit_logs
        (actor_user_id, action, entity_type, entity_id, changed_fields, before_summary, after_summary)
      values (NULL, 'automation.offer_withdrawn', 'national_offer', v_row.id,
              array['publication_status'], jsonb_build_object('publication_status', 'published'),
              jsonb_build_object('actor_type', 'system', 'system_actor', 'system:national-automation',
                                 'publication_status', 'paused', 'brand_id', v_row.brand_id,
                                 'source_id', p_source_id, 'consecutive_missing_checks', v_row.missing));
      offer_id := v_row.id;
      action := 'paused_withdrawn';
    else
      offer_id := v_row.id;
      action := 'missing';
    end if;
    return next;
  end loop;
end;
$$;

-- 3. Unverifiable offers --------------------------------------------------------------------------
create or replace function public.national_automation_pause_unverified(p_limit integer)
returns table (offer_id text)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_enabled boolean;
  v_row record;
begin
  select s.auto_expiry_enabled into v_enabled
  from public.national_automation_settings s where s.id = '00000000-0000-0000-0000-000000000001'::uuid for share;
  if not coalesce(v_enabled, false) then
    return;
  end if;
  perform set_config('national.automation_actor', 'on', true);
  for v_row in
    select o.id::text as id, o.brand_id, o.last_verified_at from public.national_offers o
    where o.origin = 'automation' and o.publication_status = 'published'
      and coalesce(o.last_verified_at, o.created_at) <= now() - interval '72 hours'
    order by coalesce(o.last_verified_at, o.created_at)
    limit greatest(1, least(coalesce(p_limit, 100), 500))
    for update skip locked
  loop
    update public.national_offers o
    set publication_status = 'paused', lifecycle_paused_reason = 'unverified', updated_by = NULL, updated_at = now()
    where o.id::text = v_row.id and o.origin = 'automation' and o.publication_status = 'published';
    insert into public.national_admin_audit_logs
      (actor_user_id, action, entity_type, entity_id, changed_fields, before_summary, after_summary)
    values (NULL, 'automation.offer_unverified', 'national_offer', v_row.id,
            array['publication_status'], jsonb_build_object('publication_status', 'published'),
            jsonb_build_object('actor_type', 'system', 'system_actor', 'system:national-automation',
                               'publication_status', 'paused', 'brand_id', v_row.brand_id,
                               'last_verified_at', v_row.last_verified_at));
    offer_id := v_row.id;
    return next;
  end loop;
end;
$$;

-- 4. Republication clears the lifecycle pause reason ---------------------------------------------
create or replace function public.national_offers_clear_lifecycle_reason()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.publication_status = 'published' and old.publication_status <> 'published' then
    new.lifecycle_paused_reason := null;
    new.lifecycle_missing_checks := 0;
  end if;
  return new;
end;
$$;

drop trigger if exists national_offers_clear_lifecycle_reason on public.national_offers;
create trigger national_offers_clear_lifecycle_reason
  before update of publication_status on public.national_offers
  for each row execute function public.national_offers_clear_lifecycle_reason();

-- 5. Daily monitoring: no source is checked less often than once a day ----------------------------
update public.national_offer_sources set scan_frequency_hours = 24 where scan_frequency_hours > 24;
alter table public.national_offer_sources drop constraint if exists national_offer_sources_daily_monitoring_check;
alter table public.national_offer_sources
  add constraint national_offer_sources_daily_monitoring_check check (scan_frequency_hours <= 24);

-- 6. Access control -------------------------------------------------------------------------------
revoke all on function public.national_automation_record_check(uuid, text, uuid, text, boolean, text[])
  from public, anon, authenticated, service_role;
revoke all on function public.national_automation_pause_unverified(integer) from public, anon, authenticated, service_role;
revoke all on function public.national_offers_clear_lifecycle_reason() from public, anon, authenticated, service_role;
grant execute on function public.national_automation_record_check(uuid, text, uuid, text, boolean, text[]) to service_role;
grant execute on function public.national_automation_pause_unverified(integer) to service_role;

commit;
