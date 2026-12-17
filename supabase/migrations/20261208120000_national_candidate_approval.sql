-- EatinOut National Offers Engine: discovery recording and atomic candidate approval (Phase C+D)
--
-- Additive only. Requires 20261207120000_national_automation_foundations.sql (already applied). Does not
-- alter or drop anything that migration created: it adds nullable/defaulted columns, one extra trigger and
-- three service-role-only functions. Review, then run once in the Supabase SQL editor.
-- Companion files: supabase/scripts/20261208120000_national_candidate_approval_rollback.sql
--                  supabase/scripts/20261208120000_national_candidate_approval_verify.sql
--
-- What it adds
--   1. Extraction tracking, separate from scrape tracking. A page whose scrape succeeded but whose AI
--      extraction failed keeps last_extracted_content_hash unchanged, so it stays eligible for extraction
--      on the next scan even though the page itself has not changed.
--   2. national_lease_source        leases one named source for a manual single-source scan.
--   3. national_record_source_extraction
--                                   stores a source's scan result and its candidates in one transaction, only
--                                   while the caller holds the run and source leases, and only if the source
--                                   still has the URL, host, brand and verification the worker started with.
--   4. national_approve_candidate   approves a pending candidate in one transaction (see section 4).
--
-- Unchanged guarantees: nothing here publishes, pauses, expires or deletes an offer; manual offers are never
-- modified (enforced by the existing origin trigger, which this migration activates for every approval write);
-- existing affiliate destinations are only replaced on explicit administrator request.

begin;
SET LOCAL lock_timeout = '5s';

-- 1. Extraction tracking --------------------------------------------------------------------------
alter table public.national_offer_sources
  add column if not exists last_extracted_content_hash text,
  add column if not exists last_extraction_at timestamptz,
  add column if not exists last_extraction_status text;

alter table public.national_offer_sources
  drop constraint if exists national_offer_sources_extracted_hash_format;
alter table public.national_offer_sources
  add constraint national_offer_sources_extracted_hash_format
  check (last_extracted_content_hash is null or last_extracted_content_hash ~ '^[a-f0-9]{64}$');

alter table public.national_offer_sources
  drop constraint if exists national_offer_sources_extraction_status_check;
alter table public.national_offer_sources
  add constraint national_offer_sources_extraction_status_check
  check (last_extraction_status is null or last_extraction_status in ('succeeded', 'failed'));

alter table public.national_source_scans
  add column if not exists extraction_status text,
  add column if not exists candidates_new integer not null default 0,
  add column if not exists candidates_changed integer not null default 0,
  add column if not exists candidates_duplicate integer not null default 0,
  add column if not exists estimated_cost_pence integer not null default 0;

alter table public.national_source_scans
  drop constraint if exists national_source_scans_extraction_status_check;
alter table public.national_source_scans
  add constraint national_source_scans_extraction_status_check
  check (extraction_status is null or extraction_status in ('not_needed', 'succeeded', 'failed', 'skipped'));

alter table public.national_source_scans
  drop constraint if exists national_source_scans_candidate_counts_check;
alter table public.national_source_scans
  add constraint national_source_scans_candidate_counts_check
  check (candidates_new >= 0 and candidates_changed >= 0 and candidates_duplicate >= 0 and estimated_cost_pence >= 0);

-- Changing what a source points at also forgets what was extracted from it. Fires after the foundations
-- trigger (alphabetical order) and only clears extraction state.
create or replace function public.national_offer_sources_reset_extraction()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.url is distinct from old.url
     or new.allowed_host is distinct from old.allowed_host
     or new.brand_id is distinct from old.brand_id
     or new.source_type is distinct from old.source_type then
    new.last_extracted_content_hash := null;
    new.last_extraction_at := null;
    new.last_extraction_status := null;
  end if;
  return new;
end;
$$;

drop trigger if exists national_offer_sources_target_change_extraction on public.national_offer_sources;
create trigger national_offer_sources_target_change_extraction
  before update on public.national_offer_sources
  for each row execute function public.national_offer_sources_reset_extraction();

-- 2. Single-source lease --------------------------------------------------------------------------
-- Leases one active, verified source for a manual run, whether or not it is due. Respects the run cap,
-- the manual scanning switch and any live lease another run holds. Also extends the run lease.
create or replace function public.national_lease_source(
  p_run_id uuid,
  p_lease_owner text,
  p_source_id uuid,
  p_lease_seconds integer
)
returns text
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_settings public.national_automation_settings%rowtype;
  v_run public.national_scan_runs%rowtype;
  v_source public.national_offer_sources%rowtype;
begin
  if p_lease_seconds is null or p_lease_seconds not between 30 and 900 then
    raise exception 'p_lease_seconds must be between 30 and 900';
  end if;

  select * into v_settings from public.national_automation_settings for share;
  if not found then
    return 'not_configured';
  end if;

  select * into v_run from public.national_scan_runs r
  where r.id = p_run_id and r.status = 'running' and r.lease_owner = p_lease_owner and r.lease_expires_at > now()
  for update;
  if not found then
    return 'lease_lost';
  end if;
  if v_run.trigger_type <> 'manual' or not v_settings.manual_scanning_enabled then
    return 'disabled';
  end if;
  if v_run.sources_leased >= v_settings.max_sources_per_run then
    return 'run_cap_reached';
  end if;

  select * into v_source from public.national_offer_sources s where s.id = p_source_id for update skip locked;
  if not found then
    return 'source_busy_or_missing';
  end if;
  if not (v_source.status = 'active' and v_source.permission_verified and v_source.terms_verified
          and v_source.verified_at is not null) then
    return 'source_not_eligible';
  end if;
  if v_source.lease_expires_at is not null and v_source.lease_expires_at >= now() then
    return 'source_busy_or_missing';
  end if;

  update public.national_offer_sources s
  set lease_run_id = p_run_id, lease_expires_at = now() + make_interval(secs => p_lease_seconds)
  where s.id = p_source_id;

  update public.national_scan_runs r
  set sources_leased = r.sources_leased + 1,
      sources_total = r.sources_total + 1,
      lease_expires_at = now() + make_interval(secs => p_lease_seconds),
      heartbeat_at = now()
  where r.id = p_run_id;

  return 'leased';
end;
$$;

-- 3. Recording a scan and its candidates -----------------------------------------------------------
-- p_expected: {"url", "allowed_host", "brand_id", "verified_at"} as read when the worker started the source.
-- If any of those changed, or the source is no longer active and verified, the result is discarded
-- ('source_changed'): no candidate is stored and no fingerprint is advanced.
--
-- p_candidates: array (max 25) of {"offer_key", "content_hash", "matched_offer_id" (optional, manual offer
-- the application believes is the same offer), "extracted" (object), "evidence" (object)}.
--   * A (brand, offer_key, content_hash) already pending, approved or rejected is a duplicate and skipped.
--   * If an automation offer already has this offer_key, the candidate is 'changed' and points at it.
--   * Otherwise it is 'new'; a matched manual offer is kept only as a comparison hint and is never written.
--   * A pending candidate for the same offer_key with a different content_hash becomes 'superseded'.
-- An empty candidate list is recorded as such and never treated as evidence that offers expired.
create or replace function public.national_record_source_extraction(
  p_run_id uuid,
  p_lease_owner text,
  p_source_id uuid,
  p_expected jsonb,
  p_scan_status text,
  p_http_status integer,
  p_error_code text,
  p_error_message text,
  p_content_hash text,
  p_evidence_excerpt text,
  p_extraction_status text,
  p_candidates jsonb
)
returns table (result text, source_scan_id uuid, candidates_new integer, candidates_changed integer,
               candidates_duplicate integer)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_settings public.national_automation_settings%rowtype;
  v_source public.national_offer_sources%rowtype;
  v_attempt integer;
  v_credits bigint;
  v_input bigint;
  v_output bigint;
  v_cost bigint;
  v_scan_id uuid;
  v_candidate jsonb;
  v_key text;
  v_hash text;
  v_kind text;
  v_matched text;
  v_new integer := 0;
  v_changed integer := 0;
  v_duplicate integer := 0;
  v_failed boolean;
  v_failures integer;
begin
  if p_scan_status not in ('unchanged', 'changed', 'failed') then
    raise exception 'invalid scan status';
  end if;
  if p_extraction_status not in ('not_needed', 'succeeded', 'failed', 'skipped') then
    raise exception 'invalid extraction status';
  end if;
  if p_candidates is null or jsonb_typeof(p_candidates) <> 'array' or jsonb_array_length(p_candidates) > 25 then
    raise exception 'p_candidates must be an array of at most 25 items';
  end if;
  if jsonb_array_length(p_candidates) > 0 and p_extraction_status <> 'succeeded' then
    raise exception 'candidates can only be recorded for a successful extraction';
  end if;
  if p_expected is null or jsonb_typeof(p_expected) <> 'object' then
    raise exception 'p_expected is required';
  end if;
  if p_evidence_excerpt is not null and length(p_evidence_excerpt) > 20000 then
    raise exception 'evidence excerpt exceeds 20000 characters';
  end if;

  select * into v_settings from public.national_automation_settings for share;

  perform 1 from public.national_scan_runs r
  where r.id = p_run_id and r.status = 'running' and r.lease_owner = p_lease_owner and r.lease_expires_at > now()
  for update;
  if not found then
    return query select 'lease_lost'::text, null::uuid, 0, 0, 0;
    return;
  end if;

  select * into v_source from public.national_offer_sources s
  where s.id = p_source_id and s.lease_run_id = p_run_id and s.lease_expires_at > now()
  for update;
  if not found then
    return query select 'lease_lost'::text, null::uuid, 0, 0, 0;
    return;
  end if;

  select coalesce(max(x.attempt), 0) + 1 into v_attempt
  from public.national_source_scans x where x.run_id = p_run_id and x.source_id = p_source_id;
  if v_attempt > 6 then
    raise exception 'too many attempts for this source in one run';
  end if;

  -- Usage is taken from the ledger, never from the caller. Unknown outcomes count at their estimate.
  select
    coalesce(sum(u.actual_units) filter (where u.provider = 'firecrawl' and u.status = 'committed'), 0),
    coalesce(sum(u.actual_input_tokens) filter (where u.provider = 'openai' and u.status = 'committed'), 0),
    coalesce(sum(u.actual_output_tokens) filter (where u.provider = 'openai' and u.status = 'committed'), 0),
    coalesce(sum(case u.status when 'committed' then u.actual_cost_pence
                               when 'reserved' then u.estimated_cost_pence else 0 end), 0)
  into v_credits, v_input, v_output, v_cost
  from public.national_api_usage u
  where u.scan_run_id = p_run_id and u.source_id = p_source_id;

  if v_source.url is distinct from (p_expected ->> 'url')
     or v_source.allowed_host is distinct from (p_expected ->> 'allowed_host')
     or v_source.brand_id is distinct from (p_expected ->> 'brand_id')
     or v_source.verified_at is distinct from nullif(p_expected ->> 'verified_at', '')::timestamptz
     or v_source.status <> 'active' or not v_source.permission_verified or not v_source.terms_verified then
    insert into public.national_source_scans
      (run_id, source_id, attempt, status, error_code, error_message, extraction_status,
       firecrawl_credits, ai_input_tokens, ai_output_tokens, estimated_cost_pence, finished_at)
    values
      (p_run_id, p_source_id, v_attempt, 'skipped', 'source_changed',
       'The source changed during the scan; results were discarded.', 'skipped',
       v_credits, v_input, v_output, v_cost, now())
    returning id into v_scan_id;

    update public.national_offer_sources s
    set lease_run_id = null, lease_expires_at = null
    where s.id = p_source_id;

    update public.national_scan_runs r
    set sources_done = r.sources_done + 1, heartbeat_at = now()
    where r.id = p_run_id;

    return query select 'source_changed'::text, v_scan_id, 0, 0, 0;
    return;
  end if;

  insert into public.national_source_scans
    (run_id, source_id, attempt, status, http_status, error_code, error_message, content_hash, evidence_excerpt,
     extraction_status, firecrawl_credits, ai_input_tokens, ai_output_tokens, estimated_cost_pence, finished_at)
  values
    (p_run_id, p_source_id, v_attempt, p_scan_status, p_http_status, p_error_code, left(p_error_message, 500),
     case when p_scan_status = 'failed' then null else p_content_hash end,
     case when p_scan_status = 'failed' then null else p_evidence_excerpt end,
     p_extraction_status, v_credits, v_input, v_output, v_cost, now())
  returning id into v_scan_id;

  for v_candidate in select value from jsonb_array_elements(p_candidates) loop
    v_key := v_candidate ->> 'offer_key';
    v_hash := v_candidate ->> 'content_hash';
    if v_key is null or v_key !~ '^[a-f0-9]{64}$' or v_hash is null or v_hash !~ '^[a-f0-9]{64}$' then
      raise exception 'candidate offer_key and content_hash must be sha256 hex';
    end if;

    if exists (
      select 1 from public.national_offer_candidates c
      where c.brand_id = v_source.brand_id and c.offer_key = v_key and c.content_hash = v_hash
        and c.review_status in ('pending', 'approved', 'rejected')
    ) then
      v_duplicate := v_duplicate + 1;
      continue;
    end if;

    select o.id into v_matched from public.national_offers o
    where o.brand_id = v_source.brand_id and o.offer_key = v_key and o.origin = 'automation';
    if found then
      v_kind := 'changed';
    else
      v_kind := 'new';
      v_matched := null;
      if nullif(v_candidate ->> 'matched_offer_id', '') is not null then
        select o.id into v_matched from public.national_offers o
        where o.id = v_candidate ->> 'matched_offer_id' and o.brand_id = v_source.brand_id and o.origin = 'manual';
      end if;
    end if;

    update public.national_offer_candidates c
    set review_status = 'superseded'
    where c.brand_id = v_source.brand_id and c.offer_key = v_key and c.review_status = 'pending';

    insert into public.national_offer_candidates
      (brand_id, source_id, source_scan_id, offer_key, content_hash, candidate_kind, matched_offer_id,
       extracted, evidence)
    values
      (v_source.brand_id, p_source_id, v_scan_id, v_key, v_hash, v_kind, v_matched,
       coalesce(v_candidate -> 'extracted', '{}'::jsonb), coalesce(v_candidate -> 'evidence', '{}'::jsonb));

    if v_kind = 'new' then v_new := v_new + 1; else v_changed := v_changed + 1; end if;
  end loop;

  update public.national_source_scans x
  set candidates_new = v_new, candidates_changed = v_changed, candidates_duplicate = v_duplicate
  where x.id = v_scan_id;

  v_failed := p_scan_status = 'failed' or p_extraction_status = 'failed';
  v_failures := case when v_failed then v_source.consecutive_failures + 1 else 0 end;

  update public.national_offer_sources s
  set last_scan_at = now(),
      last_success_at = case when p_scan_status = 'failed' then s.last_success_at else now() end,
      consecutive_failures = v_failures,
      last_error_code = case when v_failed then coalesce(p_error_code, 'extraction_failed') else null end,
      last_content_hash = case when p_scan_status <> 'failed' and p_content_hash is not null
                               then p_content_hash else s.last_content_hash end,
      last_extracted_content_hash = case when p_extraction_status = 'succeeded' then p_content_hash
                                         else s.last_extracted_content_hash end,
      last_extraction_at = case when p_extraction_status in ('succeeded', 'failed') then now()
                                else s.last_extraction_at end,
      last_extraction_status = case when p_extraction_status in ('succeeded', 'failed') then p_extraction_status
                                    else s.last_extraction_status end,
      discovered_offer_count = case when p_extraction_status = 'succeeded' then jsonb_array_length(p_candidates)
                                    else s.discovered_offer_count end,
      -- A failure inside the retry allowance is due again in an hour; otherwise the normal frequency applies.
      next_scan_at = case when v_failed and v_failures <= coalesce(v_settings.max_retries, 0)
                          then now() + interval '1 hour'
                          else now() + make_interval(hours => s.scan_frequency_hours) end,
      lease_run_id = null,
      lease_expires_at = null
  where s.id = p_source_id;

  update public.national_scan_runs r
  set sources_done = r.sources_done + 1,
      sources_failed = r.sources_failed + case when v_failed then 1 else 0 end,
      heartbeat_at = now()
  where r.id = p_run_id;

  return query select 'ok'::text, v_scan_id, v_new, v_changed, v_duplicate;
end;
$$;

-- 4. Atomic approval ------------------------------------------------------------------------------
-- One transaction. Any failure after the first write raises, so the whole approval rolls back.
--   * Retrying with the same review_key returns the original result ('already_applied') without writing.
--   * Locks the candidate; only 'pending' with the expected content_hash can be approved ('stale' otherwise).
--   * Validates brand (exists, not archived), source (same brand) and target offer relationships.
--   * Creates a new automation draft, or updates the automation offer with the same offer_key only while
--     it is still a draft. Published, paused or archived offers are never changed here ('offer_not_draft').
--   * Manual offers are never written: the session declares itself automation, so the origin trigger
--     rejects any write to a manual offer even if a check here were bypassed.
--   * Saves redemption details. A different existing destination URL, voucher code or tracking reference
--     is only replaced when p_replace_destination is true ('destination_protected' otherwise).
--   * The offer image can only be an image already used by an offer of the same brand. Website images are
--     never accepted.
--   * Never publishes. Publication goes through the existing publication route and readiness checks.
-- p_offer: {title, deal_label, description, terms, starts_at, ends_at, redemption_method, offer_image_url}
-- p_destination: null, or {destination_url, voucher_code, tracking_reference}
create or replace function public.national_approve_candidate(
  p_candidate_id uuid,
  p_admin_id text,
  p_review_key uuid,
  p_expected_content_hash text,
  p_offer jsonb,
  p_destination jsonb,
  p_replace_destination boolean,
  p_note text
)
returns table (result text, offer_id text, offer_created boolean)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_candidate public.national_offer_candidates%rowtype;
  v_prior record;
  v_brand_status text;
  v_title text := btrim(coalesce(p_offer ->> 'title', ''));
  v_deal text := nullif(btrim(coalesce(p_offer ->> 'deal_label', '')), '');
  v_description text := nullif(btrim(coalesce(p_offer ->> 'description', '')), '');
  v_terms text := nullif(btrim(coalesce(p_offer ->> 'terms', '')), '');
  v_method text := p_offer ->> 'redemption_method';
  v_image text := nullif(btrim(coalesce(p_offer ->> 'offer_image_url', '')), '');
  v_starts timestamptz;
  v_ends timestamptz;
  v_target record;
  v_offer_id text;
  v_created boolean := false;
  v_dest_url text;
  v_dest_code text;
  v_dest_tracking text;
  v_existing_dest record;
  v_dest_exists boolean := false;
  v_has_dest boolean := false;
  v_offer_values jsonb;
begin
  if p_admin_id is null or length(btrim(p_admin_id)) = 0 then
    raise exception 'p_admin_id is required';
  end if;
  if p_review_key is null then
    raise exception 'p_review_key is required';
  end if;
  if p_offer is null or jsonb_typeof(p_offer) <> 'object' then
    raise exception 'p_offer must be an object';
  end if;
  if p_note is not null and length(p_note) > 1000 then
    return query select 'invalid_note'::text, null::text, false;
    return;
  end if;

  -- Every write below is made as automation, so the existing origin trigger protects manual offers.
  perform set_config('national.automation_actor', 'on', true);

  -- Idempotent retry: the same review_key returns the original outcome.
  select c.id, c.review_status, c.resulting_offer_id into v_prior
  from public.national_offer_candidates c where c.review_key = p_review_key;
  if found then
    if v_prior.id = p_candidate_id and v_prior.review_status = 'approved' then
      return query select 'already_applied'::text, v_prior.resulting_offer_id, false;
    else
      return query select 'review_key_conflict'::text, null::text, false;
    end if;
    return;
  end if;

  select * into v_candidate from public.national_offer_candidates c where c.id = p_candidate_id for update;
  if not found then
    return query select 'not_found'::text, null::text, false;
    return;
  end if;
  if v_candidate.review_status = 'superseded' then
    return query select 'superseded'::text, null::text, false;
    return;
  end if;
  if v_candidate.review_status <> 'pending' then
    return query select 'already_reviewed'::text, v_candidate.resulting_offer_id, false;
    return;
  end if;
  if p_expected_content_hash is distinct from v_candidate.content_hash then
    return query select 'stale'::text, null::text, false;
    return;
  end if;

  select b.status into v_brand_status from public.national_brands b where b.id = v_candidate.brand_id for share;
  if not found or v_brand_status = 'archived' then
    return query select 'brand_unavailable'::text, null::text, false;
    return;
  end if;

  perform 1 from public.national_offer_sources s
  where s.id = v_candidate.source_id and s.brand_id = v_candidate.brand_id;
  if not found then
    return query select 'source_mismatch'::text, null::text, false;
    return;
  end if;

  -- Same field rules as the existing offer editor.
  if v_title = '' or length(v_title) > 160 or v_title !~* '[a-z0-9]' then
    return query select 'invalid_title'::text, null::text, false;
    return;
  end if;
  if v_deal is not null and length(v_deal) > 40 then
    return query select 'invalid_deal_label'::text, null::text, false;
    return;
  end if;
  if v_description is not null and length(v_description) > 2000 then
    return query select 'invalid_description'::text, null::text, false;
    return;
  end if;
  if v_terms is not null and length(v_terms) > 5000 then
    return query select 'invalid_terms'::text, null::text, false;
    return;
  end if;
  if v_method is null or v_method not in ('link', 'code', 'link_and_code') then
    return query select 'invalid_redemption_method'::text, null::text, false;
    return;
  end if;
  begin
    v_starts := nullif(p_offer ->> 'starts_at', '')::timestamptz;
    v_ends := nullif(p_offer ->> 'ends_at', '')::timestamptz;
  exception when others then
    return query select 'invalid_dates'::text, null::text, false;
    return;
  end;
  if v_starts is null or (v_ends is not null and v_ends <= v_starts) then
    return query select 'invalid_dates'::text, null::text, false;
    return;
  end if;

  if v_image is not null then
    perform 1 from public.national_offers o
    where o.brand_id = v_candidate.brand_id and o.offer_image_url = v_image;
    if not found then
      return query select 'image_not_approved'::text, null::text, false;
      return;
    end if;
  end if;

  if p_destination is not null and jsonb_typeof(p_destination) = 'object' then
    v_dest_url := nullif(btrim(coalesce(p_destination ->> 'destination_url', '')), '');
    v_dest_code := nullif(btrim(coalesce(p_destination ->> 'voucher_code', '')), '');
    v_dest_tracking := nullif(btrim(coalesce(p_destination ->> 'tracking_reference', '')), '');
    if v_dest_url is not null and (length(v_dest_url) > 2048 or v_dest_url !~ '^https://[^\s/@]+\.[^\s/@]+(/\S*)?$') then
      return query select 'invalid_destination'::text, null::text, false;
      return;
    end if;
    if v_dest_code is not null and (length(v_dest_code) > 100 or v_dest_code ~ '[[:cntrl:]]') then
      return query select 'invalid_destination'::text, null::text, false;
      return;
    end if;
    if v_dest_tracking is not null and (length(v_dest_tracking) > 200 or v_dest_tracking ~ '[[:cntrl:]]') then
      return query select 'invalid_destination'::text, null::text, false;
      return;
    end if;
    v_has_dest := v_dest_url is not null or v_dest_code is not null or v_dest_tracking is not null;
  end if;

  select o.id, o.origin, o.publication_status into v_target
  from public.national_offers o
  where o.brand_id = v_candidate.brand_id and o.offer_key = v_candidate.offer_key
  for update;
  if found then
    if v_target.origin is distinct from 'automation' then
      return query select 'manual_offer_protected'::text, null::text, false;
      return;
    end if;
    if coalesce(v_target.publication_status, 'draft') <> 'draft' then
      return query select 'offer_not_draft'::text, v_target.id::text, false;
      return;
    end if;
    v_offer_id := v_target.id::text;
  end if;

  if v_has_dest and v_offer_id is not null then
    select d.destination_url, d.voucher_code, d.tracking_reference into v_existing_dest
    from public.national_offer_destinations d where d.offer_id = v_offer_id for update;
    v_dest_exists := found;
    if v_dest_exists and not coalesce(p_replace_destination, false) and (
         (v_dest_url is not null and v_existing_dest.destination_url is not null
            and v_existing_dest.destination_url <> v_dest_url)
      or (v_dest_code is not null and v_existing_dest.voucher_code is not null
            and v_existing_dest.voucher_code <> v_dest_code)
      or (v_dest_tracking is not null and v_existing_dest.tracking_reference is not null
            and v_existing_dest.tracking_reference <> v_dest_tracking)) then
      return query select 'destination_protected'::text, v_offer_id, false;
      return;
    end if;
  end if;

  -- Writes start here. Any error from this point rolls back the whole approval.
  v_offer_values := jsonb_build_object(
    'brand_id', v_candidate.brand_id, 'title', v_title, 'deal_label', v_deal, 'description', v_description,
    'terms', v_terms, 'starts_at', v_starts, 'ends_at', v_ends, 'redemption_method', v_method,
    'offer_image_url', v_image, 'publication_status', 'draft', 'origin', 'automation',
    'source_id', v_candidate.source_id, 'offer_key', v_candidate.offer_key, 'last_verified_at', now(),
    'created_by', p_admin_id, 'updated_by', p_admin_id, 'updated_at', now());

  if v_offer_id is null then
    insert into public.national_offers
      (brand_id, title, deal_label, description, terms, starts_at, ends_at, redemption_method, offer_image_url,
       publication_status, origin, source_id, offer_key, last_verified_at, created_by, updated_by)
    select r.brand_id, r.title, r.deal_label, r.description, r.terms, r.starts_at, r.ends_at, r.redemption_method,
           r.offer_image_url, r.publication_status, r.origin, r.source_id, r.offer_key, r.last_verified_at,
           r.created_by, r.updated_by
    from jsonb_populate_record(null::public.national_offers, v_offer_values) r
    returning id::text into v_offer_id;
    v_created := true;
  else
    update public.national_offers o
    set title = r.title, deal_label = r.deal_label, description = r.description, terms = r.terms,
        starts_at = r.starts_at, ends_at = r.ends_at, redemption_method = r.redemption_method,
        offer_image_url = coalesce(r.offer_image_url, o.offer_image_url), source_id = r.source_id,
        last_verified_at = r.last_verified_at, updated_by = r.updated_by, updated_at = r.updated_at
    from jsonb_populate_record(null::public.national_offers, v_offer_values) r
    where o.id::text = v_offer_id and o.origin = 'automation' and coalesce(o.publication_status, 'draft') = 'draft';
    if not found then
      raise exception 'automation draft changed during approval';
    end if;
  end if;

  if v_has_dest then
    if not v_dest_exists then
      select d.destination_url, d.voucher_code, d.tracking_reference into v_existing_dest
      from public.national_offer_destinations d where d.offer_id = v_offer_id for update;
      v_dest_exists := found;
    end if;
    if not v_dest_exists then
      insert into public.national_offer_destinations
        (offer_id, destination_url, voucher_code, tracking_reference, created_by, updated_by)
      select r.offer_id, r.destination_url, r.voucher_code, r.tracking_reference, r.created_by, r.updated_by
      from jsonb_populate_record(null::public.national_offer_destinations, jsonb_build_object(
        'offer_id', v_offer_id, 'destination_url', v_dest_url, 'voucher_code', v_dest_code,
        'tracking_reference', v_dest_tracking, 'created_by', p_admin_id, 'updated_by', p_admin_id)) r;
    else
      update public.national_offer_destinations d
      set destination_url = coalesce(r.destination_url, d.destination_url),
          voucher_code = coalesce(r.voucher_code, d.voucher_code),
          tracking_reference = coalesce(r.tracking_reference, d.tracking_reference),
          updated_by = r.updated_by, updated_at = now()
      from jsonb_populate_record(null::public.national_offer_destinations, jsonb_build_object(
        'destination_url', v_dest_url, 'voucher_code', v_dest_code, 'tracking_reference', v_dest_tracking,
        'updated_by', p_admin_id)) r
      where d.offer_id = v_offer_id;
    end if;
  end if;

  update public.national_offer_candidates c
  set review_status = 'approved',
      reviewed_by = p_admin_id,
      reviewed_at = now(),
      review_key = p_review_key,
      review_note = p_note,
      resulting_offer_id = v_offer_id
  where c.id = p_candidate_id;

  -- Destination values are never written to the audit log; only their presence.
  insert into public.national_admin_audit_logs
    (actor_user_id, action, entity_type, entity_id, changed_fields, before_summary, after_summary)
  select r.actor_user_id, r.action, r.entity_type, r.entity_id, r.changed_fields, r.before_summary, r.after_summary
  from jsonb_populate_record(null::public.national_admin_audit_logs, jsonb_build_object(
    'actor_user_id', p_admin_id,
    'action', 'candidate.approved',
    'entity_type', 'national_offer_candidate',
    'entity_id', p_candidate_id::text,
    'changed_fields', to_jsonb(array['review_status', 'resulting_offer_id']),
    'before_summary', jsonb_build_object('review_status', 'pending', 'candidate_kind', v_candidate.candidate_kind,
                                         'content_hash', v_candidate.content_hash),
    'after_summary', jsonb_build_object(
      'review_status', 'approved', 'brand_id', v_candidate.brand_id, 'offer_id', v_offer_id,
      'offer_created', v_created, 'publication_status', 'draft', 'title', v_title, 'deal_label', v_deal,
      'starts_at', v_starts, 'ends_at', v_ends, 'redemption_method', v_method,
      'has_destination_url', v_dest_url is not null, 'has_voucher_code', v_dest_code is not null,
      'destination_replaced', coalesce(p_replace_destination, false) and v_dest_exists)
  )) r;

  return query select 'approved'::text, v_offer_id, v_created;
end;
$$;

-- 5. Access control -------------------------------------------------------------------------------
revoke all on function public.national_offer_sources_reset_extraction()
  from public, anon, authenticated, service_role;
revoke all on function public.national_lease_source(uuid, text, uuid, integer)
  from public, anon, authenticated, service_role;
revoke all on function public.national_record_source_extraction(uuid, text, uuid, jsonb, text, integer, text, text, text, text, text, jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.national_approve_candidate(uuid, text, uuid, text, jsonb, jsonb, boolean, text)
  from public, anon, authenticated, service_role;

grant execute on function public.national_lease_source(uuid, text, uuid, integer) to service_role;
grant execute on function public.national_record_source_extraction(uuid, text, uuid, jsonb, text, integer, text, text, text, text, text, jsonb)
  to service_role;
grant execute on function public.national_approve_candidate(uuid, text, uuid, text, jsonb, jsonb, boolean, text)
  to service_role;

commit;
