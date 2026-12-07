-- EatinOut National Offers Engine: automation foundations (Phase A)
--
-- Additive only. Creates six new national_* tables, adds four nullable/defaulted metadata columns to
-- national_offers, and adds service-role-only helper functions. No existing column, constraint, policy,
-- grant, row or function is altered or removed. Review, then run once in the Supabase SQL editor.
-- Companion files: supabase/scripts/20261207120000_national_automation_rollback.sql
--                  supabase/scripts/20261207120000_national_automation_verify.sql
--
-- Verified prerequisites (live schema check, 7 Dec 2026):
--   national_brands.id text, national_offers.id text, user ids text, national_offer_claims.id uuid.
--   All national_* tables have RLS enabled, no policies, no anon/authenticated grants.
--   None of the six tables below exists yet.
--
-- Access model: every new table has RLS enabled, no policies, and privileges revoked from public, anon and
-- authenticated. Only service_role (server routes) can read or write them. Functions follow the same rule.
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
  daily_firecrawl_credit_limit integer not null default 100 check (daily_firecrawl_credit_limit between 0 and 100000),
  monthly_firecrawl_credit_limit integer not null default 2000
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
create table if not exists public.national_source_scans (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.national_scan_runs (id),
  source_id uuid not null references public.national_offer_sources (id),
  attempt integer not null default 1 check (attempt between 1 and 6),
  status text not null default 'pending'
    check (status in ('pending', 'unchanged', 'changed', 'failed', 'skipped')),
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

-- 5. Offer candidates -----------------------------------------------------------------------------
-- offer_key: sha256 of the normalised offer identity (brand + normalised title/deal).
-- content_hash: sha256 of the normalised extracted fields. Together they stop the same discovery
-- being proposed again once it is pending, approved or rejected; a genuinely changed version
-- (new content_hash) can still be proposed.
create table if not exists public.national_offer_candidates (
  id uuid primary key default gen_random_uuid(),
  brand_id text not null references public.national_brands (id),
  source_id uuid not null references public.national_offer_sources (id),
  source_scan_id uuid references public.national_source_scans (id),
  offer_key text not null check (offer_key ~ '^[a-f0-9]{64}$'),
  content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
  candidate_kind text not null check (candidate_kind in ('new', 'changed', 'possibly_expired')),
  matched_offer_id text references public.national_offers (id),
  extracted jsonb not null default '{}'::jsonb
    check (jsonb_typeof(extracted) = 'object' and octet_length(extracted::text) <= 16384),
  evidence jsonb not null default '{}'::jsonb
    check (jsonb_typeof(evidence) = 'object' and octet_length(evidence::text) <= 16384),
  review_status text not null default 'pending'
    check (review_status in ('pending', 'approved', 'rejected', 'superseded')),
  reviewed_by text,
  reviewed_at timestamptz,
  review_note text check (review_note is null or length(review_note) <= 1000),
  approval_key uuid,
  resulting_offer_id text references public.national_offers (id),
  created_at timestamptz not null default now(),
  constraint national_offer_candidates_approval_key_key unique (approval_key),
  constraint national_offer_candidates_review_consistency check (
    (review_status in ('pending', 'superseded'))
    or (reviewed_by is not null and reviewed_at is not null)
  ),
  constraint national_offer_candidates_approved_complete check (
    review_status <> 'approved' or (approval_key is not null and resulting_offer_id is not null)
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

-- 6. API usage ledger -----------------------------------------------------------------------------
-- A row is reserved (estimate) before an external call, then committed (actual) or released.
-- Reserved rows count against the budget at their estimate until settled.
create table if not exists public.national_api_usage (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('firecrawl', 'openai')),
  idempotency_key text not null check (length(idempotency_key) between 8 and 200),
  status text not null default 'reserved' check (status in ('reserved', 'committed', 'released')),
  scan_run_id uuid references public.national_scan_runs (id),
  source_scan_id uuid references public.national_source_scans (id),
  estimated_cost_pence integer not null check (estimated_cost_pence between 0 and 10000),
  estimated_units integer not null check (estimated_units between 0 and 10000000),
  actual_cost_pence integer check (actual_cost_pence is null or actual_cost_pence between 0 and 10000),
  actual_units integer check (actual_units is null or actual_units between 0 and 10000000),
  usage_day date not null default ((now() at time zone 'utc')::date),
  usage_month date not null default (date_trunc('month', now() at time zone 'utc')::date),
  reserved_at timestamptz not null default now(),
  settled_at timestamptz,
  constraint national_api_usage_idempotency_key_key unique (idempotency_key),
  constraint national_api_usage_settled_consistency check (
    (status = 'reserved' and settled_at is null)
    or (status = 'released' and settled_at is not null)
    or (status = 'committed' and settled_at is not null and actual_cost_pence is not null and actual_units is not null)
  )
);

create index if not exists national_api_usage_month_idx
  on public.national_api_usage (usage_month, provider, status);
create index if not exists national_api_usage_day_idx
  on public.national_api_usage (usage_day, provider, status);

-- 7. Automation metadata on national_offers -------------------------------------------------------
-- Existing rows become origin = 'manual' (constant default, no table rewrite). Manual offers can never
-- carry automation links, and origin can never change after insert, so automation code paths cannot
-- convert or claim a manually created offer.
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

alter table public.national_offers
  drop constraint if exists national_offers_source_id_fkey;
alter table public.national_offers
  add constraint national_offers_source_id_fkey
  foreign key (source_id) references public.national_offer_sources (id);

create unique index if not exists national_offers_brand_offer_key_idx
  on public.national_offers (brand_id, offer_key)
  where offer_key is not null;
create index if not exists national_offers_source_idx
  on public.national_offers (source_id)
  where source_id is not null;

create or replace function public.national_offers_guard_origin()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.origin is distinct from old.origin then
    raise exception 'national_offers.origin cannot be changed after creation'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists national_offers_origin_immutable on public.national_offers;
create trigger national_offers_origin_immutable
  before update of origin on public.national_offers
  for each row execute function public.national_offers_guard_origin();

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

  -- Serialises run starts and budget reservations against settings changes.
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

-- Extends the run lease and leases up to min(p_limit, max_sources_per_run) due, verified, active sources.
-- SKIP LOCKED prevents two workers from leasing the same source. Returns nothing if the caller no longer
-- owns a live lease on the run.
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
  v_cap integer;
begin
  if p_lease_seconds is null or p_lease_seconds not between 30 and 900 then
    raise exception 'p_lease_seconds must be between 30 and 900';
  end if;

  select max_sources_per_run into v_cap from public.national_automation_settings;
  if v_cap is null then
    return;
  end if;

  update public.national_scan_runs r
  set lease_expires_at = now() + make_interval(secs => p_lease_seconds), heartbeat_at = now()
  where r.id = p_run_id and r.status = 'running' and r.lease_owner = p_lease_owner and r.lease_expires_at > now();
  if not found then
    return;
  end if;

  return query
  with due as (
    select s.id
    from public.national_offer_sources s
    where s.status = 'active'
      and s.permission_verified
      and s.terms_verified
      and (s.next_scan_at is null or s.next_scan_at <= now())
      and (s.lease_expires_at is null or s.lease_expires_at < now())
    order by s.next_scan_at nulls first, s.id
    limit least(greatest(coalesce(p_limit, 0), 0), v_cap)
    for update skip locked
  )
  update public.national_offer_sources s
  set lease_run_id = p_run_id, lease_expires_at = now() + make_interval(secs => p_lease_seconds)
  from due
  where s.id = due.id
  returning s.id;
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

-- 9. Budget reservation ---------------------------------------------------------------------------
-- Reserves an estimate before any external API call. The settings row lock serialises reservations, so
-- concurrent callers cannot both pass the same remaining budget. Reusing an idempotency key returns the
-- original reservation instead of reserving twice.
create or replace function public.national_reserve_api_budget(
  p_provider text,
  p_idempotency_key text,
  p_estimated_cost_pence integer,
  p_estimated_units integer,
  p_scan_run_id uuid,
  p_source_scan_id uuid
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
  v_spend bigint;
  v_month_units bigint;
  v_day_units bigint;
  v_id uuid;
begin
  if p_provider not in ('firecrawl', 'openai') then
    raise exception 'invalid provider';
  end if;
  if p_estimated_cost_pence is null or p_estimated_cost_pence < 0
     or p_estimated_units is null or p_estimated_units < 0 then
    raise exception 'estimates must be non-negative';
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
    if v_day_units + p_estimated_units > v_settings.daily_firecrawl_credit_limit then
      return query select 'daily_credit_limit'::text, null::uuid;
      return;
    end if;
    if v_month_units + p_estimated_units > v_settings.monthly_firecrawl_credit_limit then
      return query select 'monthly_credit_limit'::text, null::uuid;
      return;
    end if;
  else
    if p_estimated_units > v_settings.max_input_tokens_per_extraction + v_settings.max_output_tokens_per_extraction then
      return query select 'request_token_limit'::text, null::uuid;
      return;
    end if;
    if v_month_units + p_estimated_units > v_settings.monthly_ai_token_limit then
      return query select 'monthly_token_limit'::text, null::uuid;
      return;
    end if;
  end if;

  insert into public.national_api_usage
    (provider, idempotency_key, status, scan_run_id, source_scan_id, estimated_cost_pence, estimated_units, usage_day, usage_month)
  values
    (p_provider, p_idempotency_key, 'reserved', p_scan_run_id, p_source_scan_id, p_estimated_cost_pence, p_estimated_units, v_day, v_month)
  returning id into v_id;

  return query select 'reserved'::text, v_id;
end;
$$;

-- Settles a reservation exactly once: 'committed' records actual cost/units, 'released' frees it.
create or replace function public.national_settle_api_usage(
  p_usage_id uuid,
  p_outcome text,
  p_actual_cost_pence integer,
  p_actual_units integer
)
returns text
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if p_outcome not in ('committed', 'released') then
    raise exception 'invalid outcome';
  end if;
  if p_outcome = 'committed' and (p_actual_cost_pence is null or p_actual_units is null) then
    raise exception 'committed usage needs actual cost and units';
  end if;

  update public.national_api_usage u
  set status = p_outcome,
      actual_cost_pence = case when p_outcome = 'committed' then p_actual_cost_pence end,
      actual_units = case when p_outcome = 'committed' then p_actual_units end,
      settled_at = now()
  where u.id = p_usage_id and u.status = 'reserved';

  if not found then
    return 'not_reserved';
  end if;
  return 'ok';
end;
$$;

-- 10. Idempotent candidate review -----------------------------------------------------------------
-- Locks the candidate, applies the decision only while it is pending, and treats a repeat of the same
-- approval_key as success (a retried request) rather than a second approval.
create or replace function public.national_review_candidate(
  p_candidate_id uuid,
  p_decision text,
  p_admin_id text,
  p_approval_key uuid,
  p_resulting_offer_id text,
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
  if p_decision not in ('approved', 'rejected') then
    raise exception 'invalid decision';
  end if;
  if p_admin_id is null or length(btrim(p_admin_id)) = 0 then
    raise exception 'p_admin_id is required';
  end if;
  if p_approval_key is null then
    raise exception 'p_approval_key is required';
  end if;
  if p_decision = 'approved' and p_resulting_offer_id is null then
    raise exception 'approved candidates need a resulting offer';
  end if;

  select c.review_status, c.approval_key into v_status, v_key
  from public.national_offer_candidates c
  where c.id = p_candidate_id
  for update;

  if not found then
    return 'not_found';
  end if;
  if v_status <> 'pending' then
    if v_key = p_approval_key then
      return 'already_applied';
    end if;
    return 'already_reviewed';
  end if;

  update public.national_offer_candidates c
  set review_status = p_decision,
      reviewed_by = p_admin_id,
      reviewed_at = now(),
      approval_key = p_approval_key,
      resulting_offer_id = case when p_decision = 'approved' then p_resulting_offer_id end,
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

revoke all on table
  public.national_automation_settings,
  public.national_offer_sources,
  public.national_scan_runs,
  public.national_source_scans,
  public.national_offer_candidates,
  public.national_api_usage
from public, anon, authenticated;

grant select, update on table public.national_automation_settings to service_role;
grant select, insert, update on table
  public.national_offer_sources,
  public.national_scan_runs,
  public.national_source_scans,
  public.national_offer_candidates,
  public.national_api_usage
to service_role;

revoke all on function public.national_offers_guard_origin() from public, anon, authenticated;
revoke all on function public.national_start_scan_run(text, text, text, integer) from public, anon, authenticated;
revoke all on function public.national_lease_due_sources(uuid, text, integer, integer) from public, anon, authenticated;
revoke all on function public.national_finish_scan_run(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.national_reserve_api_budget(text, text, integer, integer, uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.national_settle_api_usage(uuid, text, integer, integer) from public, anon, authenticated;
revoke all on function public.national_review_candidate(uuid, text, text, uuid, text, text)
  from public, anon, authenticated;

grant execute on function public.national_start_scan_run(text, text, text, integer) to service_role;
grant execute on function public.national_lease_due_sources(uuid, text, integer, integer) to service_role;
grant execute on function public.national_finish_scan_run(uuid, text, text, text) to service_role;
grant execute on function public.national_reserve_api_budget(text, text, integer, integer, uuid, uuid) to service_role;
grant execute on function public.national_settle_api_usage(uuid, text, integer, integer) to service_role;
grant execute on function public.national_review_candidate(uuid, text, text, uuid, text, text) to service_role;

commit;
