-- Phase 3B: automated lifecycle monitoring for automation-origin national offers.
-- CORRECTED REVIEW DRAFT. Replaces the unapplied original migration, not a follow-up.
-- DO NOT INSTALL until the repository integration has been checked against this contract.
-- No execution against a live or local PostgreSQL instance has been performed.
-- Integration requirements: force a fresh, complete extraction for each source with live
-- automation offers; invoke record_check once with the complete validated offer-key set
-- and only after source identity / evidence / completeness are confirmed, while both leases
-- are still valid. Unchanged checks cannot verify presence or count absence. A complete empty
-- set must be positively verified, not inferred from an extraction failure.
-- Existing apply_offer RPC must keep its all-paused-offers block until explicit pause
-- provenance and safe automatic recovery are implemented. No automatic resume in this draft.
-- Both lifecycle and scheduled-scanning settings must be on before enabling auto-publication;
-- the settings constraint does NOT prove the cron actually works.
--
--   * national_offers.lifecycle_missing_checks: consecutive successful, complete checks that did not find the offer.
--   * national_offers.lifecycle_paused_reason: why lifecycle monitoring paused the offer ('withdrawn', 'unverified').
--   * national_automation_record_check: records one source check. Present offers are verified and reset;
--     absent offers are counted only when the check was a complete fresh extraction; two in a row pause the offer.
--     Only a complete, fresh, caller-validated extraction is accepted. Failed/incomplete checks do nothing.
--   * national_automation_pause_unverified: pauses published automation offers not verified for 72 hours.
--
-- Both functions only act while auto_expiry_enabled (shown to administrators as "Lifecycle monitoring") is on,
-- and only on origin = 'automation' offers. Manual offers are never touched.

begin;
SET LOCAL lock_timeout = '5s';

do $$
begin
  if to_regprocedure('public.national_automation_expire_offers(integer)') is null then
    raise exception 'Lifecycle migration stopped: apply 20261209120000_national_offer_automation.sql first';
  end if;
  -- Block concurrent setting changes until the migration commits.
  perform 1 from public.national_automation_settings
  where id = '00000000-0000-0000-0000-000000000001'::uuid for update;
  if not found then raise exception 'Lifecycle migration stopped: settings row missing'; end if;
  if exists (select 1 from public.national_automation_settings where auto_publication_enabled or auto_expiry_enabled or scheduled_scanning_enabled) then
    raise exception 'Lifecycle migration stopped: disable automatic publication, lifecycle monitoring and scheduled scanning first';
  end if;
  if exists (select 1 from public.national_scan_runs where status = 'running') then
    raise exception 'Lifecycle migration stopped: a scan is running; finish or resolve it first';
  end if;
end;
$$;

-- 1. Columns --------------------------------------------------------------------------------------
alter table public.national_offers
  add column if not exists lifecycle_missing_checks integer not null default 0,
  add column if not exists lifecycle_paused_reason text;

alter table public.national_offers drop constraint if exists national_offers_lifecycle_missing_checks_check;
alter table public.national_offers
  add constraint national_offers_lifecycle_missing_checks_check check (lifecycle_missing_checks >= 0 and (origin = 'automation' or lifecycle_missing_checks = 0));

alter table public.national_offers drop constraint if exists national_offers_lifecycle_paused_reason_check;
alter table public.national_offers
  add constraint national_offers_lifecycle_paused_reason_check
  check (lifecycle_paused_reason is null or (origin = 'automation' and lifecycle_paused_reason in ('withdrawn', 'unverified')));

-- Preserve verification timestamps exactly. Old offers must be genuinely verified before
-- lifecycle monitoring is enabled; stale ones are eligible for the normal 72-hour rule.
-- A run ID on the locked source is sufficient for idempotency because only one scan run
-- can be running, and only its current lease owner can call record_check.
alter table public.national_offer_sources
  add column if not exists last_lifecycle_run_id uuid;

-- A database guard, independent of the admin UI. The scheduled flag alone does not
-- establish successful cron execution; operators must prove that separately.
alter table public.national_automation_settings
  drop constraint if exists national_automation_settings_lifecycle_publication_check;
alter table public.national_automation_settings
  add constraint national_automation_settings_lifecycle_publication_check
  check (not auto_publication_enabled or (auto_expiry_enabled and scheduled_scanning_enabled));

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
  v_keys text[] := p_offer_keys;
  v_source public.national_offer_sources%rowtype;
  v_run_expires timestamptz;
  v_row record;
begin
  if p_mode is null or p_mode not in ('unchanged', 'extracted') then
    raise exception 'p_mode must be unchanged or extracted';
  end if;

  select s.auto_expiry_enabled into v_enabled
  from public.national_automation_settings s where s.id = '00000000-0000-0000-0000-000000000001'::uuid for share;
  if not coalesce(v_enabled, false) then
    return;
  end if;

  -- An unchanged fingerprint is not independent evidence of presence or absence.
  -- Require a fresh, complete extraction, including verified empty sets.
  if p_mode = 'unchanged' then
    return;
  end if;
  if not coalesce(p_complete, false) then
    return;
  end if;
  if v_keys is null or exists (
    select 1 from unnest(v_keys) as k(offer_key)
    where k.offer_key is null or k.offer_key !~ '^[a-f0-9]{64}$'
  ) then
    raise exception 'record_check requires a validated, non-null offer key array';
  end if;

  -- Lock in the same order as the existing scan RPCs: settings, run, source, offers.
  -- Locks prevent a lease handover or source edit while this transaction writes.
  select r.lease_expires_at into v_run_expires
  from public.national_scan_runs r
  where r.id = p_run_id and r.status = 'running' and r.lease_owner = p_lease_owner
    and r.lease_expires_at > clock_timestamp()
  for update;
  if not found then return; end if;

  select s.* into v_source
  from public.national_offer_sources s
  where s.id = p_source_id and s.lease_run_id = p_run_id
    and s.lease_expires_at > clock_timestamp()
    and s.status = 'active' and s.permission_verified and s.terms_verified
    and s.verified_at is not null
  for update;
  if not found then return; end if;
  if v_run_expires <= clock_timestamp() or v_source.lease_expires_at <= clock_timestamp() then
    return;
  end if;

  -- At most one complete check per source per run. The marker and all offer writes
  -- commit together; a retry after rollback can run safely.
  if v_source.last_lifecycle_run_id is not distinct from p_run_id then
    return;
  end if;
  update public.national_offer_sources s
  set last_lifecycle_run_id = p_run_id
  where s.id = p_source_id;

  perform set_config('national.automation_actor', 'on', true);

  update public.national_offers o
  set last_verified_at = clock_timestamp(), lifecycle_missing_checks = 0
  where o.source_id = p_source_id and o.origin = 'automation' and o.offer_key = any (v_keys)
    and o.publication_status = 'published';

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

-- 4. Explicit republication clears the lifecycle pause reason ---------------------------------------------
create or replace function public.national_offers_clear_lifecycle_reason()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.origin = 'automation' and new.publication_status = 'published' and old.publication_status <> 'published' then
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
update public.national_offer_sources
set scan_frequency_hours = 24,
    next_scan_at = case when next_scan_at is null then null
                        else least(next_scan_at, now() + interval '24 hours') end
where scan_frequency_hours > 24;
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
