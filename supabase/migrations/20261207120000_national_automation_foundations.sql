-- EatinOut National Offers Engine: automation foundations (Phase A)
--
-- Additive only. Creates six new national_* tables, adds four nullable/defaulted metadata columns, one
-- unique (id, brand_id) key and one guard trigger to national_offers, and adds service-role-only helper
-- functions. No existing column, constraint, policy, grant, row or function is altered or removed.
-- Review, then run once in the Supabase SQL editor.
-- Companion files: supabase/scripts/20261207120000_national_automation_rollback.sql
--                  supabase/scripts/20261207120000_national_automation_verify.sql
--
-- Verified prerequisites (live schema check, 7 Dec 2026):
--   national_brands.id text, national_offers.id text, user ids text, national_offer_claims.id uuid.
--   All national_* tables have RLS enabled, no policies, no anon/authenticated grants.
--   None of the six tables below exists yet.
--
-- Access model: every new table has RLS enabled and no policies. All privileges, including any granted by
-- Supabase default privileges, are revoked from public, anon, authenticated and service_role; service_role
-- then receives only SELECT/INSERT/UPDATE (SELECT/UPDATE on settings). No role keeps DELETE or TRUNCATE.
--
-- External request protocol (the application must follow it for every Firecrawl or OpenAI call):
--   1. national_reserve_api_budget  reserves the conservative maximum cost and units. Only result
--                                   'reserved' permits step 2; 'already_reserved' never does.
--   2. national_authorize_api_dispatch  rechecks the scanning switch, AI switch, run lease, source lease,
--                                   source status, permission and terms, then marks the reservation
--                                   dispatched exactly once. Only 'authorized' permits the request.
--   3. national_settle_api_usage    records the actual cost truthfully ('committed'), or releases a
--                                   reservation that was never dispatched. A dispatched request whose
--                                   billing outcome is unknown stays reserved and keeps counting.
--   4. national_record_source_scan  stores the result only while the caller still holds the run lease and
--                                   the source lease, so an expired or superseded worker cannot commit.
-- The application also requires the NATIONAL_AUTOMATION_ENABLED environment master switch before step 1.
-- These limits govern what this application sends. They cannot guarantee provider-side charges: provider
-- billing, pricing changes and requests made outside this application are outside its control, so provider
-- dashboards and provider-side spend limits remain the final safeguard.
--
-- Candidate approval: deferred to Phase C+D. This migration only records rejections. Approval must be one
-- transaction that locks and validates the pending candidate, creates or updates the eligible draft offer
-- through the existing readiness checks, saves the approved destination, updates the review status and
-- inserts the audit record, returning the original result on repeat. It is not implemented here.
--
-- Source evidence: bounded text excerpts (max 20,000 characters) live in national_source_scans, a
-- service-role-only table. No raw snapshot is ever written to the public storage bucket.

begin;
SET LOCAL lock_timeout = '5s';

-- 1. Automation settings (singleton) -------------------------------------------------------------
-- Every switch defaults to off. Budget is stored in pence (5000 = GBP 50).
create table if not exists public.national_automation_settings (
  id uuid primary key default '00000000-0000-0000-0000-000000000001'::uuid
    check (id = '00000000-0000-0000-0000-000000000001'::uuid),
  manual_scanning_enabled boolean not null default false,
  scheduled_scanning_enabled boolean not null default false,
  ai_extraction_enabled boolean not null default false,
  auto_publication_enabled boolean not null default false,
  auto_expiry_enabled boolean not null default false,
  daily_summary_enabled boolean not null default false,
  monthly_budget_pence integer not null default 5000 check (monthly_budget_pence between 0 and 100000),
  daily_firecrawl_credit_limit integer not null default 150 check (daily_firecrawl_credit_limit between 0 and 100000),
  monthly_firecrawl_credit_limit integer not null default 4500
    check (monthly_firecrawl_credit_limit between 0 and 1000000),
  max_sources_per_run integer not null default 10 check (max_sources_per_run between 1 and 100),
  max_retries integer not null default 2 check (max_retries between 0 and 5),
  max_input_tokens_per_extraction integer not null default 12000
    check (max_input_tokens_per_extraction between 500 and 200000),
  max_output_tokens_per_extraction integer not null default 1500
    check (max_output_tokens_per_extraction between 100 and 32000),
  monthly_ai_token_limit integer not null default 2000000 check (monthly_ai_token_limit between 0 and 100000000),
  version integer not null default 1 check (version >= 1),
  updated_by text,
  updated_at timestamptz not null default now(),
  constraint national_automation_settings_daily_within_monthly
    check (daily_firecrawl_credit_limit <= monthly_firecrawl_credit_limit)
);

insert into public.national_automation_settings (id)
values ('00000000-0000-0000-0000-000000000001'::uuid)
on conflict (id) do nothing;

-- 2. Offer sources --------------------------------------------------------------------------------
-- A source can only become active after an administrator records both permission and terms checks.
create table if not exists public.national_offer_sources (
  id uuid primary key default gen_random_uuid(),
  brand_id text not null references public.national_brands (id),
  source_type text not null default 'official_page'
    check (source_type in ('official_page', 'affiliate_feed')),
  url text not null check (length(url) between 12 and 2048 and url ~ '^https://'),
  allowed_host text not null check (length(allowed_host) between 3 and 253 and allowed_host ~ '^[a-z0-9.-]+$'),
  label text check (label is null or length(label) <= 120),
  status text not null default 'pending_verification'
    check (status in ('pending_verification', 'active', 'paused')),
  permission_verified boolean not null default false,
  terms_verified boolean not null default false,
  verification_note text check (verification_note is null or length(verification_note) <= 1000),
  verified_by text,
  verified_at timestamptz,
  scan_frequency_hours integer not null default 24 check (scan_frequency_hours between 6 and 720),
  next_scan_at timestamptz,
  last_scan_at timestamptz,
  last_success_at timestamptz,
  consecutive_failures integer not null default 0 check (consecutive_failures >= 0),
  last_error_code text check (last_error_code is null or length(last_error_code) <= 100),
  last_content_hash text check (last_content_hash is null or last_content_hash ~ '^[a-f0-9]{64}$'),
  discovered_offer_count integer check (discovered_offer_count is null or discovered_offer_count >= 0),
  lease_run_id uuid,
  lease_expires_at timestamptz,
  created_by text not null,
  updated_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint national_offer_sources_brand_url_key unique (brand_id, url),
  constraint national_offer_sources_id_brand_key unique (id, brand_id),
  constraint national_offer_sources_active_requires_verification check (
    status <> 'active'
    or (permission_verified and terms_verified and verified_by is not null and verified_at is not null)
  ),
  constraint national_offer_sources_lease_pair check ((lease_run_id is null) = (lease_expires_at is null))
);

create index if not exists national_offer_sources_due_idx
  on public.national_offer_sources (next_scan_at nulls first)
  where status = 'active';
create index if not exists national_offer_sources_brand_idx on public.national_offer_sources (brand_id);

-- Changing what a source points at (URL, host, brand or type) voids its verification, deactivates it and
-- clears its fingerprint, even if the same statement tries to keep the old verification.
create or replace function public.national_offer_sources_guard_verification()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.url is distinct from old.url
     or new.allowed_host is distinct from old.allowed_host
     or new.brand_id is distinct from old.brand_id
     or new.source_type is distinct from old.source_type then
    new.permission_verified := false;
    new.terms_verified := false;
    new.verified_by := null;
    new.verified_at := null;
    new.verification_note := null;
    if new.status = 'active' then
      new.status := 'pending_verification';
    end if;
    new.last_content_hash := null;
    new.next_scan_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists national_offer_sources_target_change on public.national_offer_sources;
create trigger national_offer_sources_target_change
  before update on public.national_offer_sources
  for each row execute function public.national_offer_sources_guard_verification();

-- 3. Scan runs ------------------------------------------------------------------------------------
create table if not exists public.national_scan_runs (
  id uuid primary key default gen_random_uuid(),
  trigger_type text not null check (trigger_type in ('manual', 'scheduled')),
  status text not null default 'running'
    check (status in ('running', 'completed', 'failed', 'cancelled')),
  requested_by text,
  lease_owner text not null check (length(lease_owner) between 1 and 200),
  lease_expires_at timestamptz,
  heartbeat_at timestamptz,
  sources_leased integer not null default 0 check (sources_leased between 0 and 100),
  sources_total integer not null default 0 check (sources_total >= 0),
  sources_done integer not null default 0 check (sources_done >= 0),
  sources_failed integer not null default 0 check (sources_failed >= 0),
  error_code text check (error_code is null or length(error_code) <= 100),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  constraint national_scan_runs_finished_consistency
    check ((status = 'running') = (finished_at is null))
);

-- Concurrency protection: at most one running scan run at any moment.
create unique index if not exists national_scan_runs_single_running_idx
  on public.national_scan_runs ((true))
  where status = 'running';
create index if not exists national_scan_runs_created_idx on public.national_scan_runs (created_at desc);

alter table public.national_offer_sources
  drop constraint if exists national_offer_sources_lease_run_fkey;
alter table public.national_offer_sources
  add constraint national_offer_sources_lease_run_fkey
  foreign key (lease_run_id) references public.national_scan_runs (id) on delete set null;

-- 4. Per-source scans (history, fingerprints, bounded evidence) -----------------------------------
-- Rows are written only by national_record_source_scan, after the external requests have finished.
create table if not exists public.national_source_scans (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.national_scan_runs (id),
  source_id uuid not null references public.national_offer_sources (id),
  attempt integer not null default 1 check (attempt between 1 and 6),
  status text not null check (status in ('unchanged', 'changed', 'failed', 'skipped')),
  http_status integer check (http_status is null or http_status between 100 and 599),
  error_code text check (error_code is null or length(error_code) <= 100),
  error_message text check (error_message is null or length(error_message) <= 500),
  content_hash text check (content_hash is null or content_hash ~ '^[a-f0-9]{64}$'),
  evidence_excerpt text check (evidence_excerpt is null or length(evidence_excerpt) <= 20000),
  firecrawl_credits integer not null default 0 check (firecrawl_credits >= 0),
  ai_input_tokens integer not null default 0 check (ai_input_tokens >= 0),
  ai_output_tokens integer not null default 0 check (ai_output_tokens >= 0),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint national_source_scans_run_source_attempt_key unique (run_id, source_id, attempt)
);

create index if not exists national_source_scans_source_idx
  on public.national_source_scans (source_id, started_at desc);

-- 5. Automation metadata on national_offers -------------------------------------------------------
-- Existing rows become origin = 'manual' (constant default, no table rewrite). Manual offers can never
-- carry automation links, and origin can never change after insert.
alter table public.national_offers
  add column if not exists origin text not null default 'manual',
  add column if not exists source_id uuid,
  add column if not exists offer_key text,
  add column if not exists last_verified_at timestamptz;

alter table public.national_offers
  drop constraint if exists national_offers_origin_check;
alter table public.national_offers
  add constraint national_offers_origin_check check (origin in ('manual', 'automation'));

alter table public.national_offers
  drop constraint if exists national_offers_manual_has_no_automation_links;
alter table public.national_offers
  add constraint national_offers_manual_has_no_automation_links
  check (origin = 'automation' or (source_id is null and offer_key is null and last_verified_at is null));

alter table public.national_offers
  drop constraint if exists national_offers_offer_key_format;
alter table public.national_offers
  add constraint national_offers_offer_key_format
  check (offer_key is null or offer_key ~ '^[a-f0-9]{64}$');

-- (id, brand_id) is already unique because id is the primary key; the explicit key lets candidates and
-- sources prove that an offer belongs to the same brand.
-- Added only when absent: composite foreign keys depend on it, so it must never be dropped on a re-run.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.national_offers'::regclass and conname = 'national_offers_id_brand_key'
  ) then
    alter table public.national_offers
      add constraint national_offers_id_brand_key unique (id, brand_id);
  end if;
end $$;

-- An automation offer's source must belong to the offer's brand.
alter table public.national_offers
  drop constraint if exists national_offers_source_id_fkey;
alter table public.national_offers
  add constraint national_offers_source_id_fkey
  foreign key (source_id, brand_id) references public.national_offer_sources (id, brand_id);

create unique index if not exists national_offers_brand_offer_key_idx
  on public.national_offers (brand_id, offer_key)
  where offer_key is not null;
create index if not exists national_offers_source_idx
  on public.national_offers (source_id)
  where source_id is not null;

-- Origin is immutable for everyone. In addition, any database session that declares itself automation
-- (set_config('national.automation_actor', 'on', true), which every automation function that writes offers
-- must do) can only insert, update or delete offers whose origin is 'automation'. Administrator edits never
-- set the flag and are unaffected. Automation writes made through the API must also use
-- lib/national/automation/manual-protection.ts, which constrains every update to origin = 'automation'.
create or replace function public.national_offers_guard_origin()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_automation boolean := coalesce(current_setting('national.automation_actor', true), '') = 'on';
begin
  if tg_op = 'UPDATE' and new.origin is distinct from old.origin then
    raise exception 'national_offers.origin cannot be changed after creation'
      using errcode = 'check_violation';
  end if;
  if v_automation and tg_op in ('UPDATE', 'DELETE') and old.origin <> 'automation' then
    raise exception 'manually created offers cannot be modified by automation'
      using errcode = 'insufficient_privilege';
  end if;
  if v_automation and tg_op = 'INSERT' and new.origin <> 'automation' then
    raise exception 'automation can only create offers with origin automation'
      using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists national_offers_origin_immutable on public.national_offers;
create trigger national_offers_origin_immutable
  before insert or update or delete on public.national_offers
  for each row execute function public.national_offers_guard_origin();

-- 6. Offer candidates -----------------------------------------------------------------------------
-- offer_key: sha256 of the normalised offer identity (brand + normalised title/deal).
-- content_hash: sha256 of the normalised extracted fields. Together they stop the same discovery
-- being proposed again once it is pending, approved or rejected; a genuinely changed version
-- (new content_hash) can still be proposed.
-- Composite keys guarantee that the source, matched offer and resulting offer all belong to the
-- candidate's brand.
create table if not exists public.national_offer_candidates (
  id uuid primary key default gen_random_uuid(),
  brand_id text not null references public.national_brands (id),
  source_id uuid not null,
  source_scan_id uuid references public.national_source_scans (id),
  offer_key text not null check (offer_key ~ '^[a-f0-9]{64}$'),
  content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
  candidate_kind text not null check (candidate_kind in ('new', 'changed', 'possibly_expired')),
  matched_offer_id text,
  extracted jsonb not null default '{}'::jsonb
    check (jsonb_typeof(extracted) = 'object' and octet_length(extracted::text) <= 16384),
  evidence jsonb not null default '{}'::jsonb
    check (jsonb_typeof(evidence) = 'object' and octet_length(evidence::text) <= 16384),
  review_status text not null default 'pending'
    check (review_status in ('pending', 'approved', 'rejected', 'superseded')),
  reviewed_by text,
  reviewed_at timestamptz,
  review_note text check (review_note is null or length(review_note) <= 1000),
  review_key uuid,
  resulting_offer_id text,
  created_at timestamptz not null default now(),
  constraint national_offer_candidates_review_key_key unique (review_key),
  constraint national_offer_candidates_source_fkey
    foreign key (source_id, brand_id) references public.national_offer_sources (id, brand_id),
  constraint national_offer_candidates_matched_offer_fkey
    foreign key (matched_offer_id, brand_id) references public.national_offers (id, brand_id),
  constraint national_offer_candidates_resulting_offer_fkey
    foreign key (resulting_offer_id, brand_id) references public.national_offers (id, brand_id),
  constraint national_offer_candidates_review_consistency check (
    (review_status in ('pending', 'superseded'))
    or (reviewed_by is not null and reviewed_at is not null and review_key is not null)
  ),
  constraint national_offer_candidates_approved_complete check (
    review_status <> 'approved' or resulting_offer_id is not null
  )
);

create unique index if not exists national_offer_candidates_one_pending_idx
  on public.national_offer_candidates (brand_id, offer_key)
  where review_status = 'pending';
create unique index if not exists national_offer_candidates_no_repeat_idx
  on public.national_offer_candidates (brand_id, offer_key, content_hash)
  where review_status in ('pending', 'approved', 'rejected');
create index if not exists national_offer_candidates_queue_idx
  on public.national_offer_candidates (review_status, created_at desc);

-- 7. API usage ledger -----------------------------------------------------------------------------
-- Reserved rows count at their estimate until settled. Committed rows count at their actual values, even
-- when those exceed the estimate (exceeded_reservation flags the discrepancy). Released rows were never
-- dispatched and count as zero.
create table if not exists public.national_api_usage (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('firecrawl', 'openai')),
  idempotency_key text not null check (length(idempotency_key) between 8 and 200),
  status text not null default 'reserved' check (status in ('reserved', 'committed', 'released')),
  scan_run_id uuid not null references public.national_scan_runs (id),
  source_id uuid not null references public.national_offer_sources (id),
  estimated_cost_pence integer not null check (estimated_cost_pence between 1 and 10000),
  estimated_units integer not null check (estimated_units between 1 and 10000000),
  estimated_input_tokens integer check (estimated_input_tokens is null or estimated_input_tokens >= 0),
  estimated_output_tokens integer check (estimated_output_tokens is null or estimated_output_tokens >= 1),
  actual_cost_pence integer check (actual_cost_pence is null or actual_cost_pence >= 0),
  actual_units integer check (actual_units is null or actual_units >= 0),
  actual_input_tokens integer check (actual_input_tokens is null or actual_input_tokens >= 0),
  actual_output_tokens integer check (actual_output_tokens is null or actual_output_tokens >= 0),
  exceeded_reservation boolean not null default false,
  usage_day date not null default ((now() at time zone 'utc')::date),
  usage_month date not null default (date_trunc('month', now() at time zone 'utc')::date),
  reserved_at timestamptz not null default now(),
  dispatched_at timestamptz,
  settled_at timestamptz,
  constraint national_api_usage_idempotency_key_key unique (idempotency_key),
  constraint national_api_usage_token_split check (
    (provider = 'openai'
      and estimated_input_tokens is not null and estimated_output_tokens is not null
      and estimated_units = estimated_input_tokens + estimated_output_tokens)
    or (provider = 'firecrawl' and estimated_input_tokens is null and estimated_output_tokens is null
      and actual_input_tokens is null and actual_output_tokens is null)
  ),
  constraint national_api_usage_settled_consistency check (
    (status = 'reserved' and settled_at is null)
    or (status = 'released' and settled_at is not null and dispatched_at is null)
    or (status = 'committed' and settled_at is not null and dispatched_at is not null
        and actual_cost_pence is not null and actual_units is not null)
  )
);

create index if not exists national_api_usage_month_idx
  on public.national_api_usage (usage_month, provider, status);
create index if not exists national_api_usage_day_idx
  on public.national_api_usage (usage_day, provider, status);
create index if not exists national_api_usage_run_source_idx
  on public.national_api_usage (scan_run_id, source_id);

-- 8. Job leasing ----------------------------------------------------------------------------------
-- Starts a scan run if the matching switch is on and no other run holds a live lease. An abandoned run
-- (lease expired) is marked failed first, so a crashed worker never blocks scanning permanently.
create or replace function public.national_start_scan_run(
  p_trigger text,
  p_requested_by text,
  p_lease_owner text,
  p_lease_seconds integer
)
returns table (result text, scan_run_id uuid)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_settings public.national_automation_settings%rowtype;
  v_run_id uuid;
begin
  if p_trigger not in ('manual', 'scheduled') then
    raise exception 'invalid trigger';
  end if;
  if p_lease_owner is null or length(btrim(p_lease_owner)) = 0 then
    raise exception 'p_lease_owner is required';
  end if;
  if p_lease_seconds is null or p_lease_seconds not between 30 and 900 then
    raise exception 'p_lease_seconds must be between 30 and 900';
  end if;

  select * into v_settings from public.national_automation_settings for update;
  if not found then
    return query select 'not_configured'::text, null::uuid;
    return;
  end if;
  if (p_trigger = 'manual' and not v_settings.manual_scanning_enabled)
     or (p_trigger = 'scheduled' and not v_settings.scheduled_scanning_enabled) then
    return query select 'disabled'::text, null::uuid;
    return;
  end if;

  update public.national_scan_runs r
  set status = 'failed', error_code = 'lease_expired', finished_at = now(), lease_expires_at = null
  where r.status = 'running' and r.lease_expires_at < now();

  update public.national_offer_sources s
  set lease_run_id = null, lease_expires_at = null
  where s.lease_expires_at < now();

  select r.id into v_run_id from public.national_scan_runs r where r.status = 'running' limit 1;
  if found then
    return query select 'already_running'::text, v_run_id;
    return;
  end if;

  insert into public.national_scan_runs (trigger_type, status, requested_by, lease_owner, lease_expires_at, heartbeat_at)
  values (p_trigger, 'running', p_requested_by, p_lease_owner,
          now() + make_interval(secs => p_lease_seconds), now())
  returning id into v_run_id;

  return query select 'started'::text, v_run_id;
end;
$$;

-- Extends the run lease and leases due, verified, active sources. Returns nothing when the caller no longer
-- owns a live lease, or when the run's scanning switch has been turned off. max_sources_per_run is a cap on
-- the whole run: sources_leased accumulates across every call. SKIP LOCKED stops two workers leasing the
-- same source.
create or replace function public.national_lease_due_sources(
  p_run_id uuid,
  p_lease_owner text,
  p_limit integer,
  p_lease_seconds integer
)
returns table (leased_source_id uuid)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_settings public.national_automation_settings%rowtype;
  v_run public.national_scan_runs%rowtype;
  v_remaining integer;
  v_count integer;
begin
  if p_lease_seconds is null or p_lease_seconds not between 30 and 900 then
    raise exception 'p_lease_seconds must be between 30 and 900';
  end if;

  -- FOR SHARE waits for any in-flight settings change, so a switch turned off is always observed here.
  select * into v_settings from public.national_automation_settings for share;
  if not found then
    return;
  end if;

  select * into v_run from public.national_scan_runs r
  where r.id = p_run_id and r.status = 'running' and r.lease_owner = p_lease_owner and r.lease_expires_at > now()
  for update;
  if not found then
    return;
  end if;

  if (v_run.trigger_type = 'manual' and not v_settings.manual_scanning_enabled)
     or (v_run.trigger_type = 'scheduled' and not v_settings.scheduled_scanning_enabled) then
    return;
  end if;

  update public.national_scan_runs r
  set lease_expires_at = now() + make_interval(secs => p_lease_seconds), heartbeat_at = now()
  where r.id = p_run_id;

  v_remaining := least(greatest(coalesce(p_limit, 0), 0), v_settings.max_sources_per_run - v_run.sources_leased);
  if v_remaining <= 0 then
    return;
  end if;

  return query
  with due as (
    select s.id
    from public.national_offer_sources s
    where s.status = 'active'
      and s.permission_verified
      and s.terms_verified
      and s.verified_at is not null
      and (s.next_scan_at is null or s.next_scan_at <= now())
      and (s.lease_expires_at is null or s.lease_expires_at < now())
    order by s.next_scan_at nulls first, s.id
    limit v_remaining
    for update skip locked
  )
  update public.national_offer_sources s
  set lease_run_id = p_run_id, lease_expires_at = now() + make_interval(secs => p_lease_seconds)
  from due
  where s.id = due.id
  returning s.id;

  get diagnostics v_count = row_count;
  if v_count > 0 then
    update public.national_scan_runs r
    set sources_leased = r.sources_leased + v_count, sources_total = r.sources_total + v_count
    where r.id = p_run_id;
  end if;
end;
$$;

-- Ends a run owned by the caller and releases every source lease it still holds.
create or replace function public.national_finish_scan_run(
  p_run_id uuid,
  p_lease_owner text,
  p_status text,
  p_error_code text
)
returns boolean
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if p_status not in ('completed', 'failed', 'cancelled') then
    raise exception 'invalid final status';
  end if;

  update public.national_scan_runs r
  set status = p_status, error_code = p_error_code, finished_at = now(), lease_expires_at = null
  where r.id = p_run_id and r.status = 'running' and r.lease_owner = p_lease_owner;
  if not found then
    return false;
  end if;

  update public.national_offer_sources s
  set lease_run_id = null, lease_expires_at = null
  where s.lease_run_id = p_run_id;

  return true;
end;
$$;

-- Stores one source's scan result. Refuses ('lease_lost') unless the caller still owns the live run lease
-- and the run still holds a live lease on the source, so an expired or superseded worker cannot write.
-- Usage totals are copied from the committed ledger rows, not from the caller.
create or replace function public.national_record_source_scan(
  p_run_id uuid,
  p_lease_owner text,
  p_source_id uuid,
  p_status text,
  p_http_status integer,
  p_error_code text,
  p_error_message text,
  p_content_hash text,
  p_evidence_excerpt text,
  p_discovered_offer_count integer
)
returns table (result text, source_scan_id uuid)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_source public.national_offer_sources%rowtype;
  v_attempt integer;
  v_credits bigint;
  v_input bigint;
  v_output bigint;
  v_id uuid;
begin
  if p_status not in ('unchanged', 'changed', 'failed', 'skipped') then
    raise exception 'invalid scan status';
  end if;

  perform 1 from public.national_scan_runs r
  where r.id = p_run_id and r.status = 'running' and r.lease_owner = p_lease_owner and r.lease_expires_at > now()
  for update;
  if not found then
    return query select 'lease_lost'::text, null::uuid;
    return;
  end if;

  select * into v_source from public.national_offer_sources s
  where s.id = p_source_id and s.lease_run_id = p_run_id and s.lease_expires_at > now()
  for update;
  if not found then
    return query select 'lease_lost'::text, null::uuid;
    return;
  end if;

  select coalesce(max(x.attempt), 0) + 1 into v_attempt
  from public.national_source_scans x where x.run_id = p_run_id and x.source_id = p_source_id;

  select
    coalesce(sum(u.actual_units) filter (where u.provider = 'firecrawl'), 0),
    coalesce(sum(u.actual_input_tokens) filter (where u.provider = 'openai'), 0),
    coalesce(sum(u.actual_output_tokens) filter (where u.provider = 'openai'), 0)
  into v_credits, v_input, v_output
  from public.national_api_usage u
  where u.scan_run_id = p_run_id and u.source_id = p_source_id and u.status = 'committed';

  insert into public.national_source_scans
    (run_id, source_id, attempt, status, http_status, error_code, error_message, content_hash, evidence_excerpt,
     firecrawl_credits, ai_input_tokens, ai_output_tokens, finished_at)
  values
    (p_run_id, p_source_id, v_attempt, p_status, p_http_status, p_error_code, p_error_message,
     case when p_status = 'failed' then null else p_content_hash end, p_evidence_excerpt,
     v_credits, v_input, v_output, now())
  returning id into v_id;

  update public.national_offer_sources s
  set last_scan_at = now(),
      last_success_at = case when p_status = 'failed' then s.last_success_at else now() end,
      consecutive_failures = case when p_status = 'failed' then s.consecutive_failures + 1 else 0 end,
      last_error_code = case when p_status = 'failed' then p_error_code else null end,
      last_content_hash = case when p_status in ('unchanged', 'changed') and p_content_hash is not null
                               then p_content_hash else s.last_content_hash end,
      discovered_offer_count = coalesce(p_discovered_offer_count, s.discovered_offer_count),
      next_scan_at = now() + make_interval(hours => s.scan_frequency_hours),
      lease_run_id = null,
      lease_expires_at = null
  where s.id = p_source_id;

  update public.national_scan_runs r
  set sources_done = r.sources_done + 1,
      sources_failed = r.sources_failed + case when p_status = 'failed' then 1 else 0 end,
      heartbeat_at = now()
  where r.id = p_run_id;

  return query select 'ok'::text, v_id;
end;
$$;

-- 9. Budget reservation, dispatch and settlement --------------------------------------------------
-- Every function here takes the settings row lock, so reservations, settlements and settings changes are
-- serialised and concurrent callers cannot both pass the same remaining budget.
--
-- Reserves the conservative maximum of one external request. For OpenAI the input and output token
-- estimates are checked separately against their per-request limits; the output estimate must equal the
-- max_tokens the request is sent with. Only 'reserved' permits dispatch: a repeated idempotency key returns
-- 'already_reserved' with the original id and never authorises a second request.
create or replace function public.national_reserve_api_budget(
  p_provider text,
  p_idempotency_key text,
  p_estimated_cost_pence integer,
  p_estimated_units integer,
  p_estimated_input_tokens integer,
  p_estimated_output_tokens integer,
  p_scan_run_id uuid,
  p_source_id uuid
)
returns table (result text, usage_id uuid)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_settings public.national_automation_settings%rowtype;
  v_existing uuid;
  v_month date := date_trunc('month', now() at time zone 'utc')::date;
  v_day date := (now() at time zone 'utc')::date;
  v_units integer;
  v_spend bigint;
  v_month_units bigint;
  v_day_units bigint;
  v_id uuid;
begin
  if p_provider not in ('firecrawl', 'openai') then
    raise exception 'invalid provider';
  end if;
  if p_scan_run_id is null or p_source_id is null then
    raise exception 'reservations need a scan run and a source';
  end if;
  if p_estimated_cost_pence is null or p_estimated_cost_pence < 1 then
    raise exception 'estimated cost must be at least 1 penny';
  end if;
  if p_provider = 'openai' then
    if p_estimated_input_tokens is null or p_estimated_input_tokens < 0
       or p_estimated_output_tokens is null or p_estimated_output_tokens < 1 then
      raise exception 'openai reservations need input and output token estimates';
    end if;
    v_units := p_estimated_input_tokens + p_estimated_output_tokens;
  else
    if p_estimated_input_tokens is not null or p_estimated_output_tokens is not null then
      raise exception 'token estimates apply to openai only';
    end if;
    if p_estimated_units is null or p_estimated_units < 1 then
      raise exception 'estimated credits must be at least 1';
    end if;
    v_units := p_estimated_units;
  end if;

  select * into v_settings from public.national_automation_settings for update;
  if not found then
    return query select 'not_configured'::text, null::uuid;
    return;
  end if;

  select u.id into v_existing from public.national_api_usage u where u.idempotency_key = p_idempotency_key;
  if found then
    return query select 'already_reserved'::text, v_existing;
    return;
  end if;

  select coalesce(sum(case u.status when 'committed' then u.actual_cost_pence
                                    when 'reserved' then u.estimated_cost_pence else 0 end), 0)
  into v_spend
  from public.national_api_usage u
  where u.usage_month = v_month;

  if v_spend + p_estimated_cost_pence > v_settings.monthly_budget_pence then
    return query select 'budget_exceeded'::text, null::uuid;
    return;
  end if;

  select
    coalesce(sum(case u.status when 'committed' then u.actual_units
                               when 'reserved' then u.estimated_units else 0 end), 0),
    coalesce(sum(case when u.usage_day = v_day then
                   case u.status when 'committed' then u.actual_units
                                 when 'reserved' then u.estimated_units else 0 end
                 else 0 end), 0)
  into v_month_units, v_day_units
  from public.national_api_usage u
  where u.usage_month = v_month and u.provider = p_provider;

  if p_provider = 'firecrawl' then
    if v_day_units + v_units > v_settings.daily_firecrawl_credit_limit then
      return query select 'daily_credit_limit'::text, null::uuid;
      return;
    end if;
    if v_month_units + v_units > v_settings.monthly_firecrawl_credit_limit then
      return query select 'monthly_credit_limit'::text, null::uuid;
      return;
    end if;
  else
    if p_estimated_input_tokens > v_settings.max_input_tokens_per_extraction then
      return query select 'input_token_limit'::text, null::uuid;
      return;
    end if;
    if p_estimated_output_tokens > v_settings.max_output_tokens_per_extraction then
      return query select 'output_token_limit'::text, null::uuid;
      return;
    end if;
    if v_month_units + v_units > v_settings.monthly_ai_token_limit then
      return query select 'monthly_token_limit'::text, null::uuid;
      return;
    end if;
  end if;

  insert into public.national_api_usage
    (provider, idempotency_key, status, scan_run_id, source_id, estimated_cost_pence, estimated_units,
     estimated_input_tokens, estimated_output_tokens, usage_day, usage_month)
  values
    (p_provider, p_idempotency_key, 'reserved', p_scan_run_id, p_source_id, p_estimated_cost_pence, v_units,
     case when p_provider = 'openai' then p_estimated_input_tokens end,
     case when p_provider = 'openai' then p_estimated_output_tokens end, v_day, v_month)
  returning id into v_id;

  return query select 'reserved'::text, v_id;
end;
$$;

-- Immediately before the external request: rechecks every switch, lease and source condition, then marks
-- the reservation dispatched exactly once. Turning a switch off stops all later dispatches; a request
-- already authorised may still complete and be settled.
create or replace function public.national_authorize_api_dispatch(
  p_usage_id uuid,
  p_lease_owner text
)
returns text
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_settings public.national_automation_settings%rowtype;
  v_usage public.national_api_usage%rowtype;
  v_run public.national_scan_runs%rowtype;
begin
  select * into v_settings from public.national_automation_settings for share;
  if not found then
    return 'not_configured';
  end if;

  select * into v_usage from public.national_api_usage u where u.id = p_usage_id for update;
  if not found then
    return 'not_found';
  end if;
  if v_usage.status <> 'reserved' then
    return 'not_reserved';
  end if;
  if v_usage.dispatched_at is not null then
    return 'already_dispatched';
  end if;

  select * into v_run from public.national_scan_runs r
  where r.id = v_usage.scan_run_id and r.status = 'running' and r.lease_owner = p_lease_owner
    and r.lease_expires_at > now();
  if not found then
    return 'lease_lost';
  end if;

  if (v_run.trigger_type = 'manual' and not v_settings.manual_scanning_enabled)
     or (v_run.trigger_type = 'scheduled' and not v_settings.scheduled_scanning_enabled) then
    return 'scanning_disabled';
  end if;
  if v_usage.provider = 'openai' and not v_settings.ai_extraction_enabled then
    return 'ai_disabled';
  end if;

  perform 1 from public.national_offer_sources s
  where s.id = v_usage.source_id
    and s.status = 'active' and s.permission_verified and s.terms_verified and s.verified_at is not null
    and s.lease_run_id = v_usage.scan_run_id and s.lease_expires_at > now();
  if not found then
    return 'source_not_eligible';
  end if;

  update public.national_api_usage u set dispatched_at = now() where u.id = p_usage_id;
  return 'authorized';
end;
$$;

-- Settles a reservation exactly once.
--   'committed': records the actual cost and units as reported, even above the estimate, and flags any
--                excess. Later reservations count the actual values, so an overrun that reaches a limit
--                blocks further requests.
--   'released':  only for a reservation that was never dispatched. A dispatched request whose billing
--                outcome is unknown must stay reserved (still counted at its estimate) until the actual
--                charge is known and committed.
create or replace function public.national_settle_api_usage(
  p_usage_id uuid,
  p_outcome text,
  p_actual_cost_pence integer,
  p_actual_units integer,
  p_actual_input_tokens integer,
  p_actual_output_tokens integer
)
returns text
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_usage public.national_api_usage%rowtype;
  v_units integer;
  v_exceeded boolean;
begin
  if p_outcome not in ('committed', 'released') then
    raise exception 'invalid outcome';
  end if;

  perform 1 from public.national_automation_settings for update;

  select * into v_usage from public.national_api_usage u where u.id = p_usage_id for update;
  if not found or v_usage.status <> 'reserved' then
    return 'not_reserved';
  end if;

  if p_outcome = 'released' then
    if v_usage.dispatched_at is not null then
      return 'dispatched_needs_actual';
    end if;
    update public.national_api_usage u set status = 'released', settled_at = now() where u.id = p_usage_id;
    return 'ok';
  end if;

  if v_usage.dispatched_at is null then
    return 'not_dispatched';
  end if;
  if p_actual_cost_pence is null or p_actual_cost_pence < 0 then
    raise exception 'committed usage needs a non-negative actual cost';
  end if;
  if v_usage.provider = 'openai' then
    if p_actual_input_tokens is null or p_actual_input_tokens < 0
       or p_actual_output_tokens is null or p_actual_output_tokens < 0 then
      raise exception 'committed openai usage needs actual input and output tokens';
    end if;
    v_units := p_actual_input_tokens + p_actual_output_tokens;
  else
    if p_actual_units is null or p_actual_units < 0 then
      raise exception 'committed firecrawl usage needs actual credits';
    end if;
    v_units := p_actual_units;
  end if;

  v_exceeded := p_actual_cost_pence > v_usage.estimated_cost_pence
    or v_units > v_usage.estimated_units
    or (v_usage.provider = 'openai' and (p_actual_input_tokens > v_usage.estimated_input_tokens
                                         or p_actual_output_tokens > v_usage.estimated_output_tokens));

  update public.national_api_usage u
  set status = 'committed',
      actual_cost_pence = p_actual_cost_pence,
      actual_units = v_units,
      actual_input_tokens = case when v_usage.provider = 'openai' then p_actual_input_tokens end,
      actual_output_tokens = case when v_usage.provider = 'openai' then p_actual_output_tokens end,
      exceeded_reservation = v_exceeded,
      settled_at = now()
  where u.id = p_usage_id;

  if v_exceeded then
    return 'ok_exceeded_reservation';
  end if;
  return 'ok';
end;
$$;

-- 10. Idempotent candidate rejection --------------------------------------------------------------
-- Rejection only. Approval is deferred to Phase C+D (see header). Locks the candidate, rejects it only
-- while pending, and treats a repeat of the same review_key as success rather than a second review.
create or replace function public.national_reject_candidate(
  p_candidate_id uuid,
  p_admin_id text,
  p_review_key uuid,
  p_note text
)
returns text
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_status text;
  v_key uuid;
begin
  if p_admin_id is null or length(btrim(p_admin_id)) = 0 then
    raise exception 'p_admin_id is required';
  end if;
  if p_review_key is null then
    raise exception 'p_review_key is required';
  end if;

  select c.review_status, c.review_key into v_status, v_key
  from public.national_offer_candidates c
  where c.id = p_candidate_id
  for update;

  if not found then
    return 'not_found';
  end if;
  if v_status <> 'pending' then
    if v_key = p_review_key then
      return 'already_applied';
    end if;
    return 'already_reviewed';
  end if;

  update public.national_offer_candidates c
  set review_status = 'rejected',
      reviewed_by = p_admin_id,
      reviewed_at = now(),
      review_key = p_review_key,
      review_note = p_note
  where c.id = p_candidate_id;

  return 'ok';
end;
$$;

-- 11. Access control ------------------------------------------------------------------------------
alter table public.national_automation_settings enable row level security;
alter table public.national_offer_sources enable row level security;
alter table public.national_scan_runs enable row level security;
alter table public.national_source_scans enable row level security;
alter table public.national_offer_candidates enable row level security;
alter table public.national_api_usage enable row level security;

-- Clears every privilege, including Supabase default privileges, before granting only what is intended.
revoke all on table
  public.national_automation_settings,
  public.national_offer_sources,
  public.national_scan_runs,
  public.national_source_scans,
  public.national_offer_candidates,
  public.national_api_usage
from public, anon, authenticated, service_role;

grant select, update on table public.national_automation_settings to service_role;
grant select, insert, update on table
  public.national_offer_sources,
  public.national_scan_runs,
  public.national_source_scans,
  public.national_offer_candidates,
  public.national_api_usage
to service_role;

-- Trigger functions are callable by nobody; triggers still fire.
revoke all on function public.national_offers_guard_origin() from public, anon, authenticated, service_role;
revoke all on function public.national_offer_sources_guard_verification()
  from public, anon, authenticated, service_role;

revoke all on function public.national_start_scan_run(text, text, text, integer)
  from public, anon, authenticated, service_role;
revoke all on function public.national_lease_due_sources(uuid, text, integer, integer)
  from public, anon, authenticated, service_role;
revoke all on function public.national_finish_scan_run(uuid, text, text, text)
  from public, anon, authenticated, service_role;
revoke all on function public.national_record_source_scan(uuid, text, uuid, text, integer, text, text, text, text, integer)
  from public, anon, authenticated, service_role;
revoke all on function public.national_reserve_api_budget(text, text, integer, integer, integer, integer, uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.national_authorize_api_dispatch(uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function public.national_settle_api_usage(uuid, text, integer, integer, integer, integer)
  from public, anon, authenticated, service_role;
revoke all on function public.national_reject_candidate(uuid, text, uuid, text)
  from public, anon, authenticated, service_role;

grant execute on function public.national_start_scan_run(text, text, text, integer) to service_role;
grant execute on function public.national_lease_due_sources(uuid, text, integer, integer) to service_role;
grant execute on function public.national_finish_scan_run(uuid, text, text, text) to service_role;
grant execute on function public.national_record_source_scan(uuid, text, uuid, text, integer, text, text, text, text, integer)
  to service_role;
grant execute on function public.national_reserve_api_budget(text, text, integer, integer, integer, integer, uuid, uuid)
  to service_role;
grant execute on function public.national_authorize_api_dispatch(uuid, text) to service_role;
grant execute on function public.national_settle_api_usage(uuid, text, integer, integer, integer, integer) to service_role;
grant execute on function public.national_reject_candidate(uuid, text, uuid, text) to service_role;

commit;
