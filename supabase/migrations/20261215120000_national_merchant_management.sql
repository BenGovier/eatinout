-- Stage 1: national merchant management.
-- REVIEW DRAFT. Not executed against any database. Apply only after review.
-- Rollback: supabase/scripts/20261215120000_national_merchant_management_rollback.sql
-- Verify (SELECT only): supabase/scripts/20261215120000_national_merchant_management_verify.sql
--
--   1. Mandatory expiry. A published offer always has either a confirmed expiry (ends_at) or an internal review
--      deadline (review_due_at, now + 7 days). A trigger sets the deadline on every publication path, so manual
--      publication, approval and automatic publication all follow the same rule. Existing published offers without
--      an expiry receive a deadline 7 days after this migration.
--   2. national_approve_and_publish_candidate: approval and publication in one transaction. When publication is
--      refused nothing is saved and the candidate stays pending.
--   3. national_confirm_offer_review: one-click renewal of the review deadline (another 7 days, no limit). An offer
--      that was hidden only because its review deadline passed is shown again.
--   4. national_enforce_offer_deadlines: hides published offers (both origins) once their expiry or review deadline
--      passes. Never resumes anything.
--   5. national_admin_tasks: alerts that cannot be derived from current state (renewal needs review). One open task
--      per (kind, subject).
--   6. national_try_renew_offer: renews an automation offer from a fresh candidate only when the promotion is
--      unchanged and the confirmed expiry is later. Anything else becomes a review task. Manual offers are never
--      matched by candidates and are never renewed automatically.
--   7. national_sources_due_prescan: sources whose live offers expire or reach review within 48 hours.
--   8. Merchant archive stops scanning and hides offers; national_brand_deletion_blockers + national_delete_brand
--      allow permanent deletion only without claims, tracking events or historical publication.
--   9. Tracking: event_type CHECK extended with the five merchant events; attribution rules for the new events.
--  10. national_source_scans.visual_summary: size-capped record of what image reading did.

begin;
set local lock_timeout = '5s';

do $$
begin
  if to_regprocedure('public.national_approve_candidate(uuid, text, uuid, text, jsonb, jsonb, boolean, text)') is null then
    raise exception 'Stage 1 migration stopped: apply 20261211120000_national_approval_optional_dates.sql first';
  end if;
  if to_regclass('public.national_automation_images') is null then
    raise exception 'Stage 1 migration stopped: apply 20261209120000_national_offer_automation.sql first';
  end if;
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'national_offer_events' and column_name = 'brand_id') then
    raise exception 'Stage 1 migration stopped: apply 20261213120000_national_merchant_pages.sql first';
  end if;
end;
$$;

-- 1. Mandatory expiry ----------------------------------------------------------------------------------------
alter table public.national_offers
  add column if not exists review_due_at timestamptz,
  add column if not exists expiry_source text;

alter table public.national_offers drop constraint if exists national_offers_expiry_source_check;
alter table public.national_offers
  add constraint national_offers_expiry_source_check
  check (expiry_source is null or expiry_source in ('confirmed', 'review_deadline'));

-- Lifecycle may now hide offers of either origin for expiry or a missed review. Withdrawal and the 72-hour
-- verification rule remain automation-only.
alter table public.national_offers drop constraint if exists national_offers_lifecycle_paused_reason_check;
alter table public.national_offers
  add constraint national_offers_lifecycle_paused_reason_check
  check (lifecycle_paused_reason is null
         or (origin = 'automation' and lifecycle_paused_reason in ('withdrawn', 'unverified'))
         or lifecycle_paused_reason in ('expired', 'review_overdue'));

create index if not exists national_offers_published_deadline_idx
  on public.national_offers ((coalesce(ends_at, review_due_at)))
  where publication_status = 'published';

-- Existing published offers. Confirmed expiries are labelled; offers without one get a 7-day review deadline.
update public.national_offers o
set expiry_source = 'confirmed'
where o.ends_at is not null and o.expiry_source is null;

update public.national_offers o
set review_due_at = now() + interval '7 days', expiry_source = 'review_deadline'
where o.publication_status = 'published' and o.ends_at is null and o.review_due_at is null;

create or replace function public.national_offers_enforce_expiry()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_becoming_published boolean := new.publication_status = 'published'
    and (tg_op = 'INSERT' or old.publication_status is distinct from 'published');
begin
  if new.ends_at is not null then
    new.expiry_source := 'confirmed';
  elsif new.publication_status = 'published' or new.review_due_at is not null then
    new.expiry_source := 'review_deadline';
  else
    new.expiry_source := null;
  end if;

  if v_becoming_published then
    if new.ends_at is not null and new.ends_at <= now() then
      raise exception 'offer_expired: the expiry date has already passed' using errcode = 'check_violation';
    end if;
    -- An undated offer is first published only by an administrator: either the offer editor (no automation flag)
    -- or approve-and-publish (admin approval flag). Automatic publication can never publish one for the first time.
    if new.ends_at is null
       and coalesce(current_setting('national.automation_actor', true), '') = 'on'
       and coalesce(current_setting('national.admin_approval', true), '') <> 'on'
       and (tg_op = 'INSERT' or not exists (
             select 1 from public.national_admin_audit_logs l
             where l.entity_type = 'national_offer' and l.entity_id = new.id::text
               and l.action in ('offer.published', 'automation.offer_published', 'automation.offer_republished'))) then
      raise exception 'undated_requires_approval: an offer without an expiry needs administrator approval before it is first published'
        using errcode = 'check_violation';
    end if;
    if new.ends_at is null and (new.review_due_at is null or new.review_due_at <= now()) then
      new.review_due_at := now() + interval '7 days';
    end if;
  elsif new.publication_status = 'published' and new.ends_at is null and new.review_due_at is null then
    -- A live offer whose expiry was removed still needs a deadline.
    new.review_due_at := now() + interval '7 days';
  end if;
  return new;
end;
$$;

drop trigger if exists national_offers_enforce_expiry on public.national_offers;
create trigger national_offers_enforce_expiry
  before insert or update of publication_status, ends_at, review_due_at on public.national_offers
  for each row execute function public.national_offers_enforce_expiry();

-- Republishing clears any lifecycle pause reason, for both origins.
create or replace function public.national_offers_clear_lifecycle_reason()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.publication_status = 'published' and old.publication_status <> 'published' then
    new.lifecycle_paused_reason := null;
    if old.origin = 'automation' then
      new.lifecycle_missing_checks := 0;
    end if;
  end if;
  return new;
end;
$$;

-- 2. Publication readiness (same rules as the publication route) ------------------------------------------------
create or replace function public.national_offer_publication_problems(p_offer_id text)
returns jsonb
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  v_offer public.national_offers%rowtype;
  v_brand record;
  v_dest record;
  v_problems jsonb := '[]'::jsonb;
  v_needs_url boolean;
  v_needs_code boolean;
begin
  select * into v_offer from public.national_offers o where o.id::text = p_offer_id;
  if not found then
    return jsonb_build_array(jsonb_build_object('key', 'offer', 'reason', 'Offer not found.'));
  end if;
  select b.status, b.logo_url into v_brand from public.national_brands b where b.id = v_offer.brand_id;
  if coalesce(v_brand.status, '') <> 'active' then
    v_problems := v_problems || jsonb_build_object('key', 'brand_active', 'reason', 'Activate the merchant before publishing its offers.');
  end if;
  if coalesce(btrim(v_brand.logo_url), '') = '' then
    v_problems := v_problems || jsonb_build_object('key', 'brand_logo', 'reason', 'Upload and save a merchant logo.');
  end if;
  if coalesce(btrim(v_offer.title), '') = '' then
    v_problems := v_problems || jsonb_build_object('key', 'title', 'field', 'offer.title', 'reason', 'Add an offer title.');
  end if;
  if coalesce(btrim(v_offer.deal_label), '') = '' then
    v_problems := v_problems || jsonb_build_object('key', 'deal_label', 'field', 'offer.deal_label', 'reason', 'Add a deal label, for example "20% off".');
  end if;
  if coalesce(btrim(v_offer.description), '') = '' then
    v_problems := v_problems || jsonb_build_object('key', 'description', 'field', 'offer.description', 'reason', 'Add a description.');
  end if;
  if coalesce(btrim(v_offer.terms), '') = '' then
    v_problems := v_problems || jsonb_build_object('key', 'terms', 'field', 'offer.terms', 'reason', 'Add terms and conditions.');
  end if;
  if v_offer.starts_at is null then
    v_problems := v_problems || jsonb_build_object('key', 'dates', 'field', 'offer.starts_at', 'reason', 'Set a valid start date.');
  elsif v_offer.ends_at is not null and v_offer.ends_at <= v_offer.starts_at then
    v_problems := v_problems || jsonb_build_object('key', 'dates', 'field', 'offer.ends_at', 'reason', 'The expiry must be later than the start date.');
  elsif v_offer.ends_at is not null and v_offer.ends_at <= now() then
    v_problems := v_problems || jsonb_build_object('key', 'dates', 'field', 'offer.ends_at', 'reason', 'The expiry date has already passed.');
  end if;
  v_needs_url := v_offer.redemption_method in ('link', 'link_and_code');
  v_needs_code := v_offer.redemption_method in ('code', 'link_and_code');
  if not (v_needs_url or v_needs_code) then
    v_problems := v_problems || jsonb_build_object('key', 'redemption', 'field', 'offer.redemption_method', 'reason', 'Choose a redemption method.');
  else
    select d.destination_url, d.voucher_code into v_dest from public.national_offer_destinations d where d.offer_id::text = p_offer_id;
    if v_needs_url and coalesce(btrim(v_dest.destination_url), '') = '' then
      v_problems := v_problems || jsonb_build_object('key', 'redemption', 'field', 'destination.destination_url', 'reason', 'Add the redemption link.');
    end if;
    if v_needs_code and coalesce(btrim(v_dest.voucher_code), '') = '' then
      v_problems := v_problems || jsonb_build_object('key', 'redemption', 'field', 'destination.voucher_code', 'reason', 'Add the voucher code.');
    end if;
  end if;
  if v_offer.publication_status = 'archived' then
    v_problems := v_problems || jsonb_build_object('key', 'not_archived', 'reason', 'Archived offers cannot be published.');
  end if;
  return v_problems;
end;
$$;

-- 3. Atomic approve and publish -----------------------------------------------------------------------------------
create or replace function public.national_approve_and_publish_candidate(
  p_candidate_id uuid,
  p_admin_id text,
  p_review_key uuid,
  p_expected_content_hash text,
  p_offer jsonb,
  p_destination jsonb,
  p_replace_destination boolean,
  p_note text
)
returns table (result text, offer_id text, offer_created boolean, problems jsonb)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_approval record;
  v_problems jsonb;
  v_status text;
  v_detail text;
begin
  begin
    select a.result, a.offer_id, a.offer_created into v_approval
    from public.national_approve_candidate(p_candidate_id, p_admin_id, p_review_key, p_expected_content_hash,
                                           p_offer, p_destination, p_replace_destination, p_note) a;

    if v_approval.result = 'already_applied' then
      select o.publication_status into v_status from public.national_offers o where o.id::text = v_approval.offer_id;
      if v_status = 'published' then
        return query select 'already_applied'::text, v_approval.offer_id, false, '[]'::jsonb;
        return;
      end if;
    elsif v_approval.result is distinct from 'approved' then
      return query select coalesce(v_approval.result, 'failed'), v_approval.offer_id, false, '[]'::jsonb;
      return;
    end if;

    v_problems := public.national_offer_publication_problems(v_approval.offer_id);
    if jsonb_array_length(v_problems) > 0 then
      -- Undo the approval: the candidate stays pending and no draft is kept.
      raise exception using errcode = 'EO422', message = 'not_ready', detail = v_problems::text;
    end if;

    perform set_config('national.automation_actor', 'on', true);
    perform set_config('national.admin_approval', 'on', true);
    update public.national_offers o
    set publication_status = 'published', updated_by = p_admin_id, updated_at = now()
    where o.id::text = v_approval.offer_id and o.origin = 'automation'
      and coalesce(o.publication_status, 'draft') = 'draft';
    perform set_config('national.admin_approval', 'off', true);
    if not found then
      raise exception using errcode = 'EO409', message = 'offer_not_draft';
    end if;

    update public.national_admin_tasks t
    set status = 'resolved', resolved_at = now(), resolved_by = p_admin_id, updated_at = now()
    where t.offer_id = v_approval.offer_id and t.status = 'open' and t.kind = 'renewal_review';

    insert into public.national_admin_audit_logs
      (actor_user_id, action, entity_type, entity_id, changed_fields, before_summary, after_summary)
    values (p_admin_id, 'offer.published', 'national_offer', v_approval.offer_id, array['publication_status'],
            jsonb_build_object('publication_status', 'draft'),
            jsonb_build_object('publication_status', 'published', 'via', 'approve_and_publish',
                               'candidate_id', p_candidate_id));
  exception
    when sqlstate 'EO422' then
      get stacked diagnostics v_detail = pg_exception_detail;
      begin
        v_problems := coalesce(nullif(v_detail, ''), '[]')::jsonb;
      exception when others then
        v_problems := '[]'::jsonb;
      end;
      return query select 'not_ready'::text, null::text, false, v_problems;
      return;
    when sqlstate 'EO409' then
      return query select 'offer_not_draft'::text, null::text, false, '[]'::jsonb;
      return;
  end;

  return query select 'published'::text, v_approval.offer_id, v_approval.offer_created, '[]'::jsonb;
end;
$$;

-- 4. One-click review renewal -------------------------------------------------------------------------------------
create or replace function public.national_confirm_offer_review(p_offer_id text, p_admin_id text)
returns table (result text, review_due_at timestamptz, publication_status text)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_offer public.national_offers%rowtype;
  v_due timestamptz := now() + interval '7 days';
  v_status text;
  v_brand_status text;
begin
  if p_admin_id is null or length(btrim(p_admin_id)) = 0 then
    raise exception 'p_admin_id is required';
  end if;
  select * into v_offer from public.national_offers o where o.id::text = p_offer_id for update;
  if not found then
    return query select 'not_found'::text, null::timestamptz, null::text;
    return;
  end if;
  if v_offer.ends_at is not null then
    return query select 'has_confirmed_expiry'::text, v_offer.review_due_at, v_offer.publication_status;
    return;
  end if;
  if v_offer.publication_status = 'archived' then
    return query select 'archived'::text, v_offer.review_due_at, v_offer.publication_status;
    return;
  end if;
  -- Never touch offers of an archived, draft or otherwise inactive merchant.
  select b.status into v_brand_status from public.national_brands b where b.id = v_offer.brand_id for share;
  if coalesce(v_brand_status, '') <> 'active' then
    return query select 'merchant_inactive'::text, v_offer.review_due_at, v_offer.publication_status;
    return;
  end if;

  v_status := v_offer.publication_status;
  if v_offer.publication_status = 'paused' and v_offer.lifecycle_paused_reason = 'review_overdue' then
    -- Restoring visibility: the offer must still meet every publication requirement.
    if jsonb_array_length(public.national_offer_publication_problems(p_offer_id)) > 0 then
      return query select 'not_ready'::text, v_offer.review_due_at, v_offer.publication_status;
      return;
    end if;
    v_status := 'published';
  end if;

  update public.national_offers o
  set review_due_at = v_due, publication_status = v_status, updated_by = p_admin_id, updated_at = now()
  where o.id::text = p_offer_id;

  update public.national_admin_tasks t
  set status = 'resolved', resolved_at = now(), resolved_by = p_admin_id, updated_at = now()
  where t.offer_id = p_offer_id and t.status = 'open' and t.kind = 'renewal_review';

  insert into public.national_admin_audit_logs
    (actor_user_id, action, entity_type, entity_id, changed_fields, before_summary, after_summary)
  values (p_admin_id, 'offer.review_confirmed', 'national_offer', p_offer_id, array['review_due_at', 'publication_status'],
          jsonb_build_object('review_due_at', v_offer.review_due_at, 'publication_status', v_offer.publication_status),
          jsonb_build_object('review_due_at', v_due, 'publication_status', v_status));

  return query select 'renewed'::text, v_due, v_status;
end;
$$;

-- 5. Deadline enforcement ------------------------------------------------------------------------------------------
-- Runs as the service role without the automation flag, so it may hide manual offers too. Never resumes offers.
create or replace function public.national_enforce_offer_deadlines(p_limit integer)
returns table (offer_id text, reason text)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_row record;
begin
  for v_row in
    select o.id::text as id, o.brand_id,
           case when o.ends_at is not null then 'expired' else 'review_overdue' end as reason,
           o.ends_at, o.review_due_at
    from public.national_offers o
    where o.publication_status = 'published'
      and ((o.ends_at is not null and o.ends_at <= now())
           or (o.ends_at is null and o.review_due_at is not null and o.review_due_at <= now()))
    order by coalesce(o.ends_at, o.review_due_at)
    limit greatest(1, least(coalesce(p_limit, 200), 1000))
    for update skip locked
  loop
    update public.national_offers o
    set publication_status = 'paused', lifecycle_paused_reason = v_row.reason, updated_by = null, updated_at = now()
    where o.id::text = v_row.id and o.publication_status = 'published';

    insert into public.national_admin_audit_logs
      (actor_user_id, action, entity_type, entity_id, changed_fields, before_summary, after_summary)
    values (null, 'lifecycle.offer_hidden', 'national_offer', v_row.id, array['publication_status', 'lifecycle_paused_reason'],
            jsonb_build_object('publication_status', 'published'),
            jsonb_build_object('actor_type', 'system', 'system_actor', 'system:national-lifecycle',
                               'publication_status', 'paused', 'reason', v_row.reason, 'brand_id', v_row.brand_id,
                               'ends_at', v_row.ends_at, 'review_due_at', v_row.review_due_at));
    offer_id := v_row.id;
    reason := v_row.reason;
    return next;
  end loop;
end;
$$;

-- 6. Admin tasks -------------------------------------------------------------------------------------------------
create table if not exists public.national_admin_tasks (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('renewal_review')),
  brand_id text not null references public.national_brands (id) on delete cascade,
  offer_id text,
  candidate_id uuid,
  status text not null default 'open' check (status in ('open', 'resolved')),
  detail jsonb not null default '{}'::jsonb
    check (jsonb_typeof(detail) = 'object' and pg_column_size(detail) <= 4096),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by text,
  constraint national_admin_tasks_subject_check check (offer_id is not null or candidate_id is not null)
);

create unique index if not exists national_admin_tasks_open_subject_idx
  on public.national_admin_tasks (kind, coalesce(offer_id, candidate_id::text))
  where status = 'open';
create index if not exists national_admin_tasks_brand_open_idx
  on public.national_admin_tasks (brand_id) where status = 'open';

alter table public.national_admin_tasks enable row level security;
revoke all on table public.national_admin_tasks from public, anon, authenticated;
grant select, insert, update, delete on table public.national_admin_tasks to service_role;

-- 7. Automatic renewal from a fresh candidate -----------------------------------------------------------------------
create or replace function public.national_try_renew_offer(p_candidate_id uuid)
returns table (result text, offer_id text)
language plpgsql
set search_path = public, pg_temp
as $$
-- The OUT column offer_id would otherwise clash with national_admin_tasks.offer_id in the ON CONFLICT target.
#variable_conflict use_column
declare
  v_candidate public.national_offer_candidates%rowtype;
  v_offer public.national_offers%rowtype;
  v_new_end timestamptz;
  v_same boolean;
  v_brand_status text;
  v_fresh boolean;
  v_dest record;
  v_reason text;
  v_problems jsonb := '[]'::jsonb;
  v_ext jsonb;
begin
  select * into v_candidate from public.national_offer_candidates c where c.id = p_candidate_id for update;
  if not found or v_candidate.review_status <> 'pending' then
    return query select 'not_pending'::text, null::text;
    return;
  end if;
  v_ext := coalesce(v_candidate.extracted, '{}'::jsonb);

  -- The merchant must be active; archived or draft merchants are never renewed.
  select b.status into v_brand_status from public.national_brands b where b.id = v_candidate.brand_id for share;
  if coalesce(v_brand_status, '') <> 'active' then
    return query select 'merchant_inactive'::text, null::text;
    return;
  end if;

  -- The candidate must come from a successful scan of an active source within the last 48 hours.
  select exists (
    select 1
    from public.national_source_scans x
    join public.national_offer_sources s on s.id = x.source_id
    where x.id = v_candidate.source_scan_id
      and x.source_id = v_candidate.source_id
      and x.status in ('changed', 'unchanged')
      and x.started_at >= now() - interval '48 hours'
      and s.status = 'active' and s.brand_id = v_candidate.brand_id)
  into v_fresh;
  if not v_fresh then
    return query select 'stale_candidate'::text, null::text;
    return;
  end if;

  select * into v_offer from public.national_offers o
  where o.brand_id = v_candidate.brand_id and o.offer_key = v_candidate.offer_key and o.origin = 'automation'
  for update;
  if not found or v_offer.publication_status not in ('published', 'paused') then
    return query select 'no_live_match'::text, null::text;
    return;
  end if;
  if v_offer.publication_status = 'paused' and coalesce(v_offer.lifecycle_paused_reason, '') not in ('expired', 'review_overdue') then
    return query select 'paused_by_admin'::text, v_offer.id::text;
    return;
  end if;

  -- Valid expiry evidence: a stated ISO date, not open-ended, no conflicting dates, and readable terms.
  if coalesce(v_ext ->> 'ends_on', '') ~ '^\d{4}-\d{2}-\d{2}$'
     and coalesce(v_ext ->> 'open_ended', 'false') <> 'true'
     and coalesce(v_ext ->> 'date_conflict', 'false') <> 'true'
     and coalesce(v_ext ->> 'terms_status', 'read') not in ('unavailable', 'unmatched') then
    begin
      v_new_end := ((v_ext ->> 'ends_on')::date + time '23:59:59') at time zone 'Europe/London';
    exception when others then
      v_new_end := null;
    end;
  end if;

  v_same := lower(btrim(coalesce(v_ext ->> 'title', ''))) = lower(btrim(coalesce(v_offer.title, '')))
        and lower(btrim(coalesce(v_ext ->> 'deal_label', ''))) = lower(btrim(coalesce(v_offer.deal_label, '')))
        and lower(regexp_replace(btrim(coalesce(v_ext ->> 'terms', '')), '\s+', ' ', 'g'))
            = lower(regexp_replace(btrim(coalesce(v_offer.terms, '')), '\s+', ' ', 'g'));

  -- Redemption must not have materially changed. Affiliate (tracked) destinations intentionally differ from the
  -- page link, so the URL is compared only for untracked destinations.
  select d.destination_url, d.voucher_code, d.tracking_reference into v_dest
  from public.national_offer_destinations d where d.offer_id = v_offer.id::text;
  if coalesce(v_ext ->> 'redemption_method', '') is distinct from coalesce(v_offer.redemption_method, '') then
    v_reason := 'redemption_changed';
  elsif v_offer.redemption_method in ('code', 'link_and_code')
        and upper(btrim(coalesce(v_ext ->> 'voucher_code', ''))) is distinct from upper(btrim(coalesce(v_dest.voucher_code, ''))) then
    v_reason := 'redemption_changed';
  elsif nullif(btrim(coalesce(v_ext ->> 'redemption_url', '')), '') is not null
        and nullif(btrim(coalesce(v_dest.tracking_reference, '')), '') is null
        and nullif(btrim(coalesce(v_dest.destination_url, '')), '') is not null
        and rtrim(lower(btrim(v_ext ->> 'redemption_url')), '/') <> rtrim(lower(btrim(v_dest.destination_url)), '/') then
    v_reason := 'redemption_changed';
  elsif not v_same then
    v_reason := 'promotion_changed';
  elsif v_new_end is null then
    v_reason := 'expiry_unverified';
  elsif v_new_end <= now() or (v_offer.ends_at is not null and v_new_end <= v_offer.ends_at) then
    v_reason := 'no_later_expiry';
  end if;

  if v_reason is null then
    begin
      perform set_config('national.automation_actor', 'on', true);
      update public.national_offers o
      set ends_at = v_new_end, last_verified_at = now(),
          publication_status = 'published', updated_by = null, updated_at = now()
      where o.id = v_offer.id;
      -- Every publication requirement must still hold; otherwise undo and send it to review.
      v_problems := public.national_offer_publication_problems(v_offer.id::text);
      if jsonb_array_length(v_problems) > 0 then
        raise exception using errcode = 'EO422', message = 'renewal_not_publishable';
      end if;
    exception when sqlstate 'EO422' or check_violation then
      v_reason := 'publication_requirements';
    end;
  end if;

  if v_reason is null then
    update public.national_admin_tasks t
    set status = 'resolved', resolved_at = now(), resolved_by = 'system:national-renewal', updated_at = now()
    where t.offer_id = v_offer.id::text and t.status = 'open' and t.kind = 'renewal_review';

    update public.national_offer_candidates c
    set review_status = 'approved', reviewed_by = 'system:national-renewal', reviewed_at = now(),
        review_key = gen_random_uuid(), review_note = 'Renewed automatically: unchanged promotion with a later expiry',
        resulting_offer_id = v_offer.id
    where c.id = p_candidate_id;

    insert into public.national_admin_audit_logs
      (actor_user_id, action, entity_type, entity_id, changed_fields, before_summary, after_summary)
    values (null, 'lifecycle.offer_renewed', 'national_offer', v_offer.id::text, array['ends_at'],
            jsonb_build_object('ends_at', v_offer.ends_at, 'review_due_at', v_offer.review_due_at,
                               'publication_status', v_offer.publication_status),
            jsonb_build_object('actor_type', 'system', 'system_actor', 'system:national-renewal',
                               'ends_at', v_new_end, 'candidate_id', p_candidate_id));
    return query select 'renewed'::text, v_offer.id::text;
    return;
  end if;

  insert into public.national_admin_tasks (kind, brand_id, offer_id, candidate_id, detail)
  values ('renewal_review', v_offer.brand_id, v_offer.id::text, p_candidate_id,
          jsonb_build_object('reason', v_reason, 'problems', v_problems))
  on conflict (kind, (coalesce(offer_id, candidate_id::text))) where status = 'open'
  do update set candidate_id = excluded.candidate_id, detail = excluded.detail, updated_at = now();
  return query select 'needs_review'::text, v_offer.id::text;
end;
$$;

-- 8. Pre-expiry scanning --------------------------------------------------------------------------------------------
create or replace function public.national_sources_due_prescan(p_limit integer)
returns table (source_id uuid)
language sql
stable
set search_path = public, pg_temp
as $$
  select s.id
  from public.national_offer_sources s
  join public.national_brands b on b.id = s.brand_id and b.status = 'active'
  where s.status = 'active'
    and (s.last_scan_at is null or s.last_scan_at < now() - interval '12 hours')
    and exists (
      select 1 from public.national_offers o
      where (o.source_id = s.id
             -- Manual offers have no source; they use the merchant's active official page.
             or (o.source_id is null and o.brand_id = s.brand_id and s.source_type = 'official_page'))
        and o.publication_status = 'published'
        and coalesce(o.ends_at, o.review_due_at) <= now() + interval '48 hours')
  order by s.last_scan_at nulls first
  limit greatest(1, least(coalesce(p_limit, 20), 100));
$$;

-- 9. Merchant archive and safe deletion -----------------------------------------------------------------------------
create or replace function public.national_brands_on_archive()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.status = 'archived' and old.status is distinct from 'archived' then
    update public.national_offer_sources s
    set status = 'paused', next_scan_at = null, updated_at = now()
    where s.brand_id = new.id and s.status <> 'paused';
    update public.national_offers o
    set publication_status = 'paused', updated_at = now()
    where o.brand_id = new.id and o.publication_status = 'published';
  end if;
  return new;
end;
$$;

drop trigger if exists national_brands_on_archive on public.national_brands;
create trigger national_brands_on_archive
  after update of status on public.national_brands
  for each row execute function public.national_brands_on_archive();

create or replace function public.national_brand_deletion_blockers(p_brand_id text)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'claims', (select count(*) from public.national_offer_claims c
               join public.national_offers o on o.id::text = c.offer_id::text
               where o.brand_id = p_brand_id),
    'events', (select count(*) from public.national_offer_events e
               where e.brand_id = p_brand_id
                  or e.offer_id::text in (select o.id::text from public.national_offers o where o.brand_id = p_brand_id)),
    'published_offers', (select count(*) from public.national_offers o
                         where o.brand_id = p_brand_id
                           and (coalesce(o.publication_status, 'draft') <> 'draft'
                                or exists (select 1 from public.national_admin_audit_logs l
                                           where l.entity_type = 'national_offer' and l.entity_id = o.id::text
                                             and l.action in ('offer.published', 'automation.offer_published')))));
$$;

create or replace function public.national_delete_brand(p_brand_id text, p_admin_id text, p_confirm_name text)
returns table (result text, blockers jsonb)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_brand record;
  v_blockers jsonb;
begin
  if p_admin_id is null or length(btrim(p_admin_id)) = 0 then
    raise exception 'p_admin_id is required';
  end if;
  select b.id, b.name, b.slug into v_brand from public.national_brands b where b.id = p_brand_id for update;
  if not found then
    return query select 'not_found'::text, null::jsonb;
    return;
  end if;
  if btrim(coalesce(p_confirm_name, '')) <> btrim(coalesce(v_brand.name, '')) then
    return query select 'confirmation_mismatch'::text, null::jsonb;
    return;
  end if;
  v_blockers := public.national_brand_deletion_blockers(p_brand_id);
  if (v_blockers ->> 'claims')::int > 0 or (v_blockers ->> 'events')::int > 0
     or (v_blockers ->> 'published_offers')::int > 0 then
    return query select 'has_history'::text, v_blockers;
    return;
  end if;

  delete from public.national_admin_tasks t where t.brand_id = p_brand_id;
  delete from public.national_offer_destinations d
  where d.offer_id::text in (select o.id::text from public.national_offers o where o.brand_id = p_brand_id);
  delete from public.national_offer_candidates c where c.brand_id = p_brand_id;
  if to_regclass('public.national_offer_image_observations') is not null then
    execute 'delete from public.national_offer_image_observations where brand_id = $1' using p_brand_id;
  end if;
  update public.national_brands b set main_image_automation_image_id = null where b.id = p_brand_id;
  delete from public.national_offers o where o.brand_id = p_brand_id;
  delete from public.national_automation_images i where i.brand_id = p_brand_id;
  delete from public.national_source_scans s
  where s.source_id in (select x.id from public.national_offer_sources x where x.brand_id = p_brand_id);
  delete from public.national_offer_sources s where s.brand_id = p_brand_id;
  delete from public.national_brands b where b.id = p_brand_id;

  insert into public.national_admin_audit_logs
    (actor_user_id, action, entity_type, entity_id, changed_fields, before_summary, after_summary)
  values (p_admin_id, 'brand.deleted', 'national_brand', p_brand_id, array['id'],
          jsonb_build_object('name', v_brand.name, 'slug', v_brand.slug), jsonb_build_object('deleted', true));
  return query select 'deleted'::text, v_blockers;
end;
$$;

-- 10. Tracking ------------------------------------------------------------------------------------------------------
alter table public.national_offer_events drop constraint if exists national_offer_events_event_type_check;
alter table public.national_offer_events
  add constraint national_offer_events_event_type_check
  check (event_type = any (array['free_signup', 'deal_click', 'trial_started', 'paid_conversion',
                                 'merchant_view', 'offer_click', 'registration_started', 'registration_completed',
                                 'offer_claim']));

alter table public.national_offer_events drop constraint if exists national_offer_events_attribution_check;
alter table public.national_offer_events
  add constraint national_offer_events_attribution_check
  check (case event_type
           when 'merchant_view' then brand_id is not null
           when 'offer_click' then brand_id is not null and offer_id is not null
           when 'offer_claim' then brand_id is not null and offer_id is not null
           else true
         end);

-- De-duplication: repeat views, clicks and claims share a deterministic event_key (computed by the app), so a
-- concurrent duplicate is rejected instead of counted twice. Existing keys are random UUIDs, so this cannot conflict;
-- if any duplicate keys exist anyway, the migration stops here rather than silently dropping rows.
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'national_offer_events' and column_name = 'event_key') then
    if exists (select event_key from public.national_offer_events
               where event_key is not null group by event_key having count(*) > 1) then
      raise exception 'national_offer_events has duplicate event_key values; resolve them before applying this migration';
    end if;
    execute 'create unique index if not exists national_offer_events_event_key_key
               on public.national_offer_events (event_key) where event_key is not null';
  end if;
end;
$$;

-- 11. Scan feedback --------------------------------------------------------------------------------------------------
alter table public.national_source_scans
  add column if not exists visual_summary jsonb;
alter table public.national_source_scans drop constraint if exists national_source_scans_visual_summary_check;
alter table public.national_source_scans
  add constraint national_source_scans_visual_summary_check
  check (visual_summary is null or (jsonb_typeof(visual_summary) = 'object' and pg_column_size(visual_summary) <= 4096));

-- Grants ---------------------------------------------------------------------------------------------------------------
revoke all on function public.national_offers_enforce_expiry() from public, anon, authenticated, service_role;
revoke all on function public.national_brands_on_archive() from public, anon, authenticated, service_role;
revoke all on function public.national_offer_publication_problems(text) from public, anon, authenticated, service_role;
revoke all on function public.national_approve_and_publish_candidate(uuid, text, uuid, text, jsonb, jsonb, boolean, text)
  from public, anon, authenticated, service_role;
revoke all on function public.national_confirm_offer_review(text, text) from public, anon, authenticated, service_role;
revoke all on function public.national_enforce_offer_deadlines(integer) from public, anon, authenticated, service_role;
revoke all on function public.national_try_renew_offer(uuid) from public, anon, authenticated, service_role;
revoke all on function public.national_sources_due_prescan(integer) from public, anon, authenticated, service_role;
revoke all on function public.national_brand_deletion_blockers(text) from public, anon, authenticated, service_role;
revoke all on function public.national_delete_brand(text, text, text) from public, anon, authenticated, service_role;

grant execute on function public.national_offer_publication_problems(text) to service_role;
grant execute on function public.national_approve_and_publish_candidate(uuid, text, uuid, text, jsonb, jsonb, boolean, text)
  to service_role;
grant execute on function public.national_confirm_offer_review(text, text) to service_role;
grant execute on function public.national_enforce_offer_deadlines(integer) to service_role;
grant execute on function public.national_try_renew_offer(uuid) to service_role;
grant execute on function public.national_sources_due_prescan(integer) to service_role;
grant execute on function public.national_brand_deletion_blockers(text) to service_role;
grant execute on function public.national_delete_brand(text, text, text) to service_role;

notify pgrst, 'reload schema';
commit;
