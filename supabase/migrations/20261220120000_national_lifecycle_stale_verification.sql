-- National offer lifecycle: a stale verification raises a review task and an early rescan; it never hides an offer.
-- REVIEW DRAFT. Not executed against any database. Apply only after review.
-- Rollback: supabase/scripts/20261220120000_national_lifecycle_stale_verification_rollback.sql
-- Verify (SELECT only): supabase/scripts/20261220120000_national_lifecycle_stale_verification_verify.sql
--
-- Before this migration, national_automation_pause_unverified paused every published automation offer whose
-- last_verified_at was more than 72 hours old, and it ran at the end of every scan run, including a manual scan of
-- one unrelated merchant. Republishing never refreshes last_verified_at, so an administrator-confirmed offer was
-- paused again on the next run (Prezzo, Toby Carvery, Zizzi).
--
--   1. national_admin_tasks.kind gains 'verification_review'.
--   2. national_automation_flag_unverified(p_limit): for live automation offers not verified by a complete scan for
--      72 hours and still inside their confirmed expiry or review deadline, opens one Needs Attention task per
--      staleness episode and brings the source's next scan forward. Closes tasks whose offer has since been verified
--      or is no longer live. Never changes an offer, its deadlines or last_verified_at.
--   3. national_automation_pause_unverified(p_limit) keeps its signature for callers that are already deployed, but
--      now only flags. Nothing pauses offers for stale verification any more.
--
-- Unchanged, and still the only automatic ways an offer is hidden:
--   national_enforce_offer_deadlines   expired / review_overdue (both origins)
--   national_automation_expire_offers  confirmed expiry passed (automation)
--   national_automation_record_check   withdrawn after two consecutive complete, fresh checks of the same source

begin;
set local lock_timeout = '5s';

do $$
begin
  if to_regprocedure('public.national_automation_pause_unverified(integer)') is null then
    raise exception 'Stale verification migration stopped: apply 20261210120000_national_offer_lifecycle.sql first';
  end if;
  if to_regprocedure('public.national_enforce_offer_deadlines(integer)') is null
     or to_regclass('public.national_admin_tasks') is null then
    raise exception 'Stale verification migration stopped: apply 20261215120000_national_merchant_management.sql first';
  end if;
end;
$$;

-- 1. Task kind ------------------------------------------------------------------------------------------------------
alter table public.national_admin_tasks drop constraint if exists national_admin_tasks_kind_check;
alter table public.national_admin_tasks add constraint national_admin_tasks_kind_check
  check (kind in ('renewal_review', 'classification_review', 'verification_review'));

-- 2. Flag stale verification ------------------------------------------------------------------------------------------
create or replace function public.national_automation_flag_unverified(p_limit integer)
returns table (offer_id text, source_id uuid)
language plpgsql
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_enabled boolean;
  v_row record;
  v_task uuid;
begin
  select s.auto_expiry_enabled into v_enabled
  from public.national_automation_settings s where s.id = '00000000-0000-0000-0000-000000000001'::uuid for share;
  if not coalesce(v_enabled, false) then
    return;
  end if;

  -- Close tasks that no longer apply: the offer was verified after the task opened, or it is no longer live.
  update public.national_admin_tasks t
  set status = 'resolved', resolved_at = now(), resolved_by = 'system:national-automation', updated_at = now()
  where t.kind = 'verification_review' and t.status = 'open'
    and not exists (
      select 1 from public.national_offers o
      where o.id::text = t.offer_id and o.publication_status = 'published'
        and coalesce(o.last_verified_at, o.created_at) <= t.created_at);

  for v_row in
    select o.id::text as id, o.brand_id, o.source_id as src, o.last_verified_at as verified
    from public.national_offers o
    where o.origin = 'automation' and o.publication_status = 'published'
      and coalesce(o.last_verified_at, o.created_at) <= now() - interval '72 hours'
      -- Deadline enforcement owns offers past their confirmed expiry or review deadline.
      and (o.ends_at is null or o.ends_at > now())
      and (o.ends_at is not null or o.review_due_at is null or o.review_due_at > now())
      -- One task per staleness episode, even after an administrator resolves it.
      and not exists (
        select 1 from public.national_admin_tasks t
        where t.kind = 'verification_review' and t.offer_id = o.id::text
          and t.created_at >= coalesce(o.last_verified_at, o.created_at))
    order by coalesce(o.last_verified_at, o.created_at)
    limit greatest(1, least(coalesce(p_limit, 100), 500))
  loop
    v_task := null;
    insert into public.national_admin_tasks (kind, brand_id, offer_id, detail)
    values ('verification_review', v_row.brand_id, v_row.id,
            jsonb_build_object('reason', 'verification_stale', 'last_verified_at', v_row.verified, 'source_id', v_row.src))
    on conflict do nothing
    returning id into v_task;
    if v_task is null then
      continue;
    end if;

    update public.national_offer_sources s
    set next_scan_at = now()
    where s.id = v_row.src and s.status = 'active' and (s.next_scan_at is null or s.next_scan_at > now());

    insert into public.national_admin_audit_logs
      (actor_user_id, action, entity_type, entity_id, changed_fields, before_summary, after_summary)
    values (null, 'automation.offer_verification_stale', 'national_offer', v_row.id, array['verification_review'],
            jsonb_build_object('publication_status', 'published', 'last_verified_at', v_row.verified),
            jsonb_build_object('actor_type', 'system', 'system_actor', 'system:national-automation',
                               'publication_status', 'published', 'brand_id', v_row.brand_id,
                               'source_id', v_row.src, 'task_id', v_task));
    offer_id := v_row.id;
    source_id := v_row.src;
    return next;
  end loop;
end;
$$;

-- 3. Compatibility: the old entry point now only flags --------------------------------------------------------------
create or replace function public.national_automation_pause_unverified(p_limit integer)
returns table (offer_id text)
language sql
set search_path = public, pg_temp
as $$
  select f.offer_id from public.national_automation_flag_unverified(p_limit) f;
$$;

-- 4. Access control --------------------------------------------------------------------------------------------------
revoke all on function public.national_automation_flag_unverified(integer) from public, anon, authenticated, service_role;
revoke all on function public.national_automation_pause_unverified(integer) from public, anon, authenticated, service_role;
grant execute on function public.national_automation_flag_unverified(integer) to service_role;
grant execute on function public.national_automation_pause_unverified(integer) to service_role;

notify pgrst, 'reload schema';
commit;
