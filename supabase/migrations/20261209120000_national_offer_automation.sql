-- National offer automation: automatic publication, maintenance and expiry of automation-owned offers.
--
-- Additive only. Requires 20261207120000_national_automation_foundations.sql and
-- 20261208120000_national_candidate_approval.sql. Neither is modified.
--
--   * national_automation_images: images the automation has stored itself (generated EatinOut artwork, or a
--     source image whose reuse an administrator authorised). Deduplicated by content hash per brand. Only these,
--     or images an administrator already saved on an offer of the same brand, can be attached automatically.
--   * national_offer_sources.image_reuse_authorised: off by default. Third-party images are only downloaded when
--     an administrator has confirmed reuse rights for that source; otherwise original artwork is generated.
--   * national_offer_candidates.automation_*: why a candidate was not applied automatically (the exception shown
--     in the Approval Queue).
--   * national_automation_apply_offer: the automation equivalent of national_approve_candidate. It runs as the
--     system actor 'system:national-automation' (never as an administrator), enforces source verification, the
--     offer editor field rules and the publication readiness rules, never touches manual offers, never replaces
--     an existing affiliate destination, and is all-or-nothing.
--   * national_automation_mark_verified: records the last successful verification of automation offers.
--   * national_automation_expire_offers: unpublishes automation offers whose confirmed expiry has passed, only
--     while auto_expiry_enabled is on.

begin;
SET LOCAL lock_timeout = '5s';

-- Preflight: system writes use NULL for foreign keys to human users.
-- Abort the entire transaction if the live schema differs from the audited schema.
do $$
begin
  if (select count(*) from information_schema.columns c
      where c.table_schema = 'public' and c.is_nullable = 'YES'
        and (c.table_name, c.column_name) in (
          ('national_offers', 'created_by'), ('national_offers', 'updated_by'),
          ('national_offer_destinations', 'created_by'), ('national_offer_destinations', 'updated_by'),
          ('national_admin_audit_logs', 'actor_user_id'))) <> 5 then
    raise exception 'Automation migration stopped: expected five nullable human actor columns';
  end if;
  if not exists (select 1 from public.national_automation_settings) then
    raise exception 'Automation migration stopped: foundations settings missing';
  end if;
  if exists (select 1 from public.national_automation_settings
             where auto_publication_enabled or auto_expiry_enabled or scheduled_scanning_enabled) then
    raise exception 'Automation migration stopped: disable automatic publication, expiry and scheduled scanning first';
  end if;
end;
$$;

-- 1. Columns --------------------------------------------------------------------------------------
alter table public.national_offer_sources
  add column if not exists image_reuse_authorised boolean not null default false;

alter table public.national_offer_candidates
  add column if not exists automation_status text,
  add column if not exists automation_reasons jsonb not null default '[]'::jsonb,
  add column if not exists automation_checked_at timestamptz;

alter table public.national_offer_candidates
  drop constraint if exists national_offer_candidates_automation_status_check;
alter table public.national_offer_candidates
  add constraint national_offer_candidates_automation_status_check
  check (automation_status is null or automation_status in ('exception', 'applied'));

alter table public.national_offer_candidates
  drop constraint if exists national_offer_candidates_automation_reasons_check;
alter table public.national_offer_candidates
  add constraint national_offer_candidates_automation_reasons_check
  check (jsonb_typeof(automation_reasons) = 'array' and octet_length(automation_reasons::text) <= 4096);

-- 2. Automation images ----------------------------------------------------------------------------
create table if not exists public.national_automation_images (
  id uuid primary key default gen_random_uuid(),
  brand_id text not null references public.national_brands (id),
  kind text not null check (kind in ('generated_artwork', 'authorised_source')),
  content_sha256 text not null check (content_sha256 ~ '^[a-f0-9]{64}$'),
  storage_path text not null check (length(storage_path) between 1 and 500),
  public_url text not null check (length(public_url) between 12 and 2048 and public_url ~ '^https://'),
  source_url text check (source_url is null or (length(source_url) <= 2048 and source_url ~ '^https://')),
  width integer not null check (width between 1 and 4096),
  height integer not null check (height between 1 and 4096),
  bytes integer not null check (bytes between 1 and 4194304),
  created_at timestamptz not null default now(),
  constraint national_automation_images_brand_hash_key unique (brand_id, content_sha256),
  constraint national_automation_images_public_url_key unique (public_url)
);

alter table public.national_automation_images enable row level security;

-- Registers a stored image, or returns the existing row for the same content.
create or replace function public.national_automation_register_image(
  p_brand_id text,
  p_kind text,
  p_content_sha256 text,
  p_storage_path text,
  p_public_url text,
  p_source_url text,
  p_width integer,
  p_height integer,
  p_bytes integer
)
returns table (image_id uuid, public_url text, created boolean)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_row public.national_automation_images%rowtype;
begin
  select * into v_row from public.national_automation_images i
  where i.brand_id = p_brand_id and i.content_sha256 = p_content_sha256;
  if found then
    return query select v_row.id, v_row.public_url, false;
    return;
  end if;
  insert into public.national_automation_images
    (brand_id, kind, content_sha256, storage_path, public_url, source_url, width, height, bytes)
  values (p_brand_id, p_kind, p_content_sha256, p_storage_path, p_public_url, p_source_url, p_width, p_height, p_bytes)
  on conflict (brand_id, content_sha256) do nothing
  returning * into v_row;
  if not found then
    select * into v_row from public.national_automation_images i
    where i.brand_id = p_brand_id and i.content_sha256 = p_content_sha256;
    return query select v_row.id, v_row.public_url, false;
    return;
  end if;
  return query select v_row.id, v_row.public_url, true;
end;
$$;

-- 3. Apply an offer automatically ------------------------------------------------------------------
-- Results:
--   created / published / updated / republished / unchanged   the offer was written (or verified)
--   exception                                                  readiness failed; the candidate keeps pending
--                                                              review with the reasons recorded
--   run_not_active, source_not_verified, brand_unavailable, stale, not_pending, manual_offer_protected,
--   offer_archived, invalid_*                                  nothing was written
create or replace function public.national_automation_apply_offer(
  p_run_id uuid,
  p_lease_owner text,
  p_source_id uuid,
  p_candidate_id uuid,
  p_expected_content_hash text,
  p_offer_key text,
  p_offer jsonb,
  p_destination jsonb,
  p_publish boolean
)
returns table (result text, offer_id text, offer_created boolean, published boolean, reasons jsonb)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  c_actor constant text := 'system:national-automation';
  v_settings record;
  v_trigger_type text;
  v_source record;
  v_brand record;
  v_candidate public.national_offer_candidates%rowtype;
  v_target record;
  v_existing_url text;
  v_existing_code text;
  v_dest_exists boolean := false;
  v_title text := btrim(coalesce(p_offer ->> 'title', ''));
  v_deal text := nullif(btrim(coalesce(p_offer ->> 'deal_label', '')), '');
  v_description text := nullif(btrim(coalesce(p_offer ->> 'description', '')), '');
  v_terms text := nullif(btrim(coalesce(p_offer ->> 'terms', '')), '');
  v_method text := p_offer ->> 'redemption_method';
  v_image text := nullif(btrim(coalesce(p_offer ->> 'offer_image_url', '')), '');
  v_start_confirmed boolean := coalesce((p_offer ->> 'promotion_start_confirmed')::boolean, false);
  v_dest_url text := nullif(btrim(coalesce(p_destination ->> 'destination_url', '')), '');
  v_dest_code text := nullif(btrim(coalesce(p_destination ->> 'voucher_code', '')), '');
  v_effective_url text;
  v_effective_code text;
  v_starts timestamptz;
  v_ends timestamptz;
  v_publish boolean;
  v_reasons text[] := array[]::text[];
  v_status text;
  v_offer_id text;
  v_created boolean := false;
  v_changed text[] := array[]::text[];
  v_action text;
begin
  if p_offer is null or jsonb_typeof(p_offer) <> 'object' then
    raise exception 'p_offer must be an object';
  end if;
  if p_offer_key is null or p_offer_key !~ '^[a-f0-9]{64}$' then
    raise exception 'p_offer_key must be sha256 hex';
  end if;

  perform set_config('national.automation_actor', 'on', true);

  -- Lock settings before the run and source, matching the foundations lock order.
  select s.auto_publication_enabled, s.manual_scanning_enabled, s.scheduled_scanning_enabled,
         s.ai_extraction_enabled into v_settings
  from public.national_automation_settings s
  where s.id = '00000000-0000-0000-0000-000000000001'::uuid for share;
  if not found then
    return query select 'run_not_active'::text, null::text, false, false, '[]'::jsonb;
    return;
  end if;

  select r.trigger_type into v_trigger_type from public.national_scan_runs r
  where r.id = p_run_id and r.lease_owner = p_lease_owner and r.status = 'running'
    and r.lease_expires_at > clock_timestamp() for update;
  if not found then
    return query select 'run_not_active'::text, null::text, false, false, '[]'::jsonb;
    return;
  end if;

  v_publish := coalesce(p_publish, false) and v_settings.auto_publication_enabled
    and v_settings.ai_extraction_enabled
    and ((v_trigger_type = 'manual' and v_settings.manual_scanning_enabled)
      or (v_trigger_type = 'scheduled' and v_settings.scheduled_scanning_enabled));

  select s.id, s.brand_id, s.status, s.permission_verified, s.terms_verified, s.verified_at into v_source
  from public.national_offer_sources s where s.id = p_source_id for share;
  if not found or v_source.status <> 'active' or not v_source.permission_verified or not v_source.terms_verified
     or v_source.verified_at is null then
    return query select 'source_not_verified'::text, null::text, false, false, '[]'::jsonb;
    return;
  end if;

  select b.id, b.status, b.logo_url into v_brand from public.national_brands b where b.id = v_source.brand_id for share;
  if not found or v_brand.status = 'archived' then
    return query select 'brand_unavailable'::text, null::text, false, false, '[]'::jsonb;
    return;
  end if;

  if p_candidate_id is not null then
    select * into v_candidate from public.national_offer_candidates c where c.id = p_candidate_id for update;
    if not found or v_candidate.brand_id <> v_source.brand_id or v_candidate.source_id <> p_source_id
       or v_candidate.offer_key <> p_offer_key then
      return query select 'not_found'::text, null::text, false, false, '[]'::jsonb;
      return;
    end if;
    if v_candidate.review_status <> 'pending' then
      return query select 'not_pending'::text, v_candidate.resulting_offer_id, false, false, '[]'::jsonb;
      return;
    end if;
    if p_expected_content_hash is distinct from v_candidate.content_hash then
      return query select 'stale'::text, null::text, false, false, '[]'::jsonb;
      return;
    end if;
  end if;

  -- Offer editor field rules (identical to national_approve_candidate).
  if v_title = '' or length(v_title) > 160 or v_title !~* '[a-z0-9]' then
    return query select 'invalid_title'::text, null::text, false, false, '[]'::jsonb;
    return;
  end if;
  if v_deal is not null and length(v_deal) > 40 then
    return query select 'invalid_deal_label'::text, null::text, false, false, '[]'::jsonb;
    return;
  end if;
  if v_description is not null and length(v_description) > 2000 then
    return query select 'invalid_description'::text, null::text, false, false, '[]'::jsonb;
    return;
  end if;
  if v_terms is not null and length(v_terms) > 5000 then
    return query select 'invalid_terms'::text, null::text, false, false, '[]'::jsonb;
    return;
  end if;
  if v_method is not null and v_method not in ('link', 'code', 'link_and_code') then
    return query select 'invalid_redemption_method'::text, null::text, false, false, '[]'::jsonb;
    return;
  end if;
  begin
    v_starts := nullif(p_offer ->> 'starts_at', '')::timestamptz;
    v_ends := nullif(p_offer ->> 'ends_at', '')::timestamptz;
  exception when others then
    return query select 'invalid_dates'::text, null::text, false, false, '[]'::jsonb;
    return;
  end;
  if v_dest_url is not null and (length(v_dest_url) > 2048 or v_dest_url !~ '^https://[^\s/@]+\.[^\s/@]+(/\S*)?$') then
    return query select 'invalid_destination'::text, null::text, false, false, '[]'::jsonb;
    return;
  end if;
  if v_dest_code is not null and (length(v_dest_code) > 100 or v_dest_code ~ '[[:cntrl:]]') then
    return query select 'invalid_destination'::text, null::text, false, false, '[]'::jsonb;
    return;
  end if;
  if v_image is not null then
    perform 1 from public.national_automation_images i where i.brand_id = v_source.brand_id and i.public_url = v_image;
    if not found then
      perform 1 from public.national_offers o where o.brand_id = v_source.brand_id and o.offer_image_url = v_image;
      if not found then
        return query select 'image_not_approved'::text, null::text, false, false, '[]'::jsonb;
        return;
      end if;
    end if;
  end if;

  select o.id, o.origin, o.publication_status, o.title, o.deal_label, o.description, o.terms, o.starts_at, o.ends_at,
         o.redemption_method, o.offer_image_url
  into v_target
  from public.national_offers o
  where o.brand_id = v_source.brand_id and o.offer_key = p_offer_key
  for update;
  if found then
    if v_target.origin is distinct from 'automation' then
      return query select 'manual_offer_protected'::text, null::text, false, false, '[]'::jsonb;
      return;
    end if;
    if v_target.publication_status = 'archived' then
      return query select 'offer_archived'::text, v_target.id::text, false, false, '[]'::jsonb;
      return;
    end if;
    v_offer_id := v_target.id::text;
    -- Until pause provenance is tracked reliably, all paused offers require human review.
    if v_target.publication_status = 'paused' then
      v_reasons := array_append(v_reasons, 'offer_paused_requires_review');
    end if;
    -- A live offer keeps its original catalogue availability date when the promotion start is unconfirmed.
    if not v_start_confirmed and v_target.starts_at is not null then
      v_starts := v_target.starts_at;
    end if;
    select d.destination_url, d.voucher_code into v_existing_url, v_existing_code
    from public.national_offer_destinations d where d.offer_id = v_offer_id for update;
    v_dest_exists := found;
  end if;

  -- Existing affiliate destinations always win: automation only fills values that are missing.
  v_effective_url := case when v_dest_exists then coalesce(nullif(btrim(coalesce(v_existing_url, '')), ''), v_dest_url) else v_dest_url end;
  v_effective_code := case when v_dest_exists then coalesce(nullif(btrim(coalesce(v_existing_code, '')), ''), v_dest_code) else v_dest_code end;
  if v_image is null and v_target.offer_image_url is not null then
    v_image := v_target.offer_image_url;
  end if;

  -- Publication readiness (identical to the offer editor's publish checks).
  if v_brand.status is distinct from 'active' then v_reasons := array_append(v_reasons, 'brand_not_active'); end if;
  if nullif(btrim(coalesce(v_brand.logo_url, '')), '') is null then v_reasons := array_append(v_reasons, 'brand_logo_missing'); end if;
  if v_deal is null then v_reasons := array_append(v_reasons, 'deal_label_missing'); end if;
  if v_description is null then v_reasons := array_append(v_reasons, 'description_missing'); end if;
  if v_terms is null then v_reasons := array_append(v_reasons, 'terms_missing'); end if;
  if v_image is null then v_reasons := array_append(v_reasons, 'image_missing'); end if;
  if v_starts is null then
    v_reasons := array_append(v_reasons, 'start_date_missing');
  elsif v_ends is not null and v_ends <= v_starts then
    v_reasons := array_append(v_reasons, 'expiry_before_start');
  end if;
  if v_ends is not null and v_ends <= now() then v_reasons := array_append(v_reasons, 'expired'); end if;
  if v_method is null then
    v_reasons := array_append(v_reasons, 'redemption_method_missing');
  else
    if v_method in ('link', 'link_and_code') and v_effective_url is null then v_reasons := array_append(v_reasons, 'destination_url_missing'); end if;
    if v_method in ('code', 'link_and_code') and v_effective_code is null then v_reasons := array_append(v_reasons, 'voucher_code_missing'); end if;
  end if;
  if not v_publish then v_reasons := array_append(v_reasons, 'auto_publication_disabled'); end if;

  if cardinality(v_reasons) > 0 then
    -- Nothing about the offer changes. A live offer stays live; the candidate becomes an exception.
    if p_candidate_id is not null then
      update public.national_offer_candidates c
      set automation_status = 'exception', automation_reasons = to_jsonb(v_reasons), automation_checked_at = now()
      where c.id = p_candidate_id;
    end if;
    return query select 'exception'::text, v_offer_id, false, false, to_jsonb(v_reasons);
    return;
  end if;

  -- Writes start here. Any error from this point rolls back everything.
  if v_offer_id is null then
    insert into public.national_offers
      (brand_id, title, deal_label, description, terms, starts_at, ends_at, redemption_method, offer_image_url,
       publication_status, origin, source_id, offer_key, last_verified_at, created_by, updated_by)
    values
      (v_source.brand_id, v_title, v_deal, v_description, v_terms, v_starts, v_ends, v_method, v_image,
       'published', 'automation', p_source_id, p_offer_key, now(), NULL, NULL)
    returning id::text into v_offer_id;
    v_created := true;
    v_action := 'automation.offer_published';
    v_changed := array['title', 'deal_label', 'description', 'terms', 'starts_at', 'ends_at', 'redemption_method',
                       'offer_image_url', 'publication_status'];
  else
    if v_target.title is distinct from v_title then v_changed := array_append(v_changed, 'title'); end if;
    if v_target.deal_label is distinct from v_deal then v_changed := array_append(v_changed, 'deal_label'); end if;
    if v_target.description is distinct from v_description then v_changed := array_append(v_changed, 'description'); end if;
    if v_target.terms is distinct from v_terms then v_changed := array_append(v_changed, 'terms'); end if;
    if v_target.starts_at is distinct from v_starts then v_changed := array_append(v_changed, 'starts_at'); end if;
    if v_target.ends_at is distinct from v_ends then v_changed := array_append(v_changed, 'ends_at'); end if;
    if v_target.redemption_method is distinct from v_method then v_changed := array_append(v_changed, 'redemption_method'); end if;
    if v_target.offer_image_url is distinct from v_image then v_changed := array_append(v_changed, 'offer_image_url'); end if;
    v_status := coalesce(v_target.publication_status, 'draft');
    if v_status <> 'published' then v_changed := array_append(v_changed, 'publication_status'); end if;
    v_action := case
      when v_status = 'paused' then 'automation.offer_republished'
      when v_status <> 'published' then 'automation.offer_published'
      when cardinality(v_changed) > 0 then 'automation.offer_updated'
      else null end;

    update public.national_offers o
    set title = v_title, deal_label = v_deal, description = v_description, terms = v_terms, starts_at = v_starts,
        ends_at = v_ends, redemption_method = v_method, offer_image_url = v_image, publication_status = 'published',
        source_id = p_source_id, last_verified_at = now(),
        updated_by = case when v_action is null then o.updated_by else NULL end,
        updated_at = case when v_action is null then o.updated_at else now() end
    where o.id::text = v_offer_id and o.origin = 'automation';
    if not found then
      raise exception 'automation offer changed during apply';
    end if;
  end if;

  if not v_dest_exists then
    if v_dest_url is not null or v_dest_code is not null then
      insert into public.national_offer_destinations (offer_id, destination_url, voucher_code, created_by, updated_by)
      values (v_offer_id, v_dest_url, v_dest_code, NULL, NULL);
    end if;
  elsif (v_existing_url is null and v_dest_url is not null)
     or (v_existing_code is null and v_dest_code is not null) then
    update public.national_offer_destinations d
    set destination_url = coalesce(d.destination_url, v_dest_url),
        voucher_code = coalesce(d.voucher_code, v_dest_code),
        updated_by = NULL, updated_at = now()
    where d.offer_id = v_offer_id;
  end if;

  if p_candidate_id is not null then
    update public.national_offer_candidates c
    set review_status = 'approved', reviewed_by = c_actor, reviewed_at = now(), review_key = gen_random_uuid(),
        review_note = 'Applied automatically', resulting_offer_id = v_offer_id,
        automation_status = 'applied', automation_reasons = '[]'::jsonb, automation_checked_at = now()
    where c.id = p_candidate_id;
  end if;

  if v_action is not null then
    insert into public.national_admin_audit_logs
      (actor_user_id, action, entity_type, entity_id, changed_fields, before_summary, after_summary)
    values (
      NULL, v_action, 'national_offer', v_offer_id, v_changed,
      case when v_created then null else jsonb_build_object(
        'publication_status', v_target.publication_status, 'deal_label', v_target.deal_label,
        'ends_at', v_target.ends_at) end,
      jsonb_build_object(
        'actor_type', 'system', 'system_actor', c_actor,
        'brand_id', v_source.brand_id, 'source_id', p_source_id, 'candidate_id', p_candidate_id,
        'scan_run_id', p_run_id, 'publication_status', 'published', 'title', v_title, 'deal_label', v_deal,
        'starts_at', v_starts, 'ends_at', v_ends, 'promotion_start_confirmed', v_start_confirmed,
        'redemption_method', v_method, 'has_destination_url', v_effective_url is not null,
        'has_voucher_code', v_effective_code is not null, 'offer_created', v_created));
  end if;

  return query select
    (case when v_created then 'created' when v_action is null then 'unchanged'
          when v_action = 'automation.offer_republished' then 'republished'
          when v_action = 'automation.offer_published' then 'published' else 'updated' end)::text,
    v_offer_id, v_created, true, '[]'::jsonb;
end;
$$;

-- 4. Verification timestamps ----------------------------------------------------------------------
create or replace function public.national_automation_mark_verified(p_source_id uuid, p_offer_keys text[])
returns integer
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  perform set_config('national.automation_actor', 'on', true);
  update public.national_offers o
  set last_verified_at = now()
  where o.source_id = p_source_id and o.origin = 'automation' and o.offer_key = any (coalesce(p_offer_keys, array[]::text[]));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- 5. Confirmed expiry -----------------------------------------------------------------------------
-- Only offers with a stored expiry that has passed are affected. Offers that merely disappeared from a page are
-- never touched here.
create or replace function public.national_automation_expire_offers(p_limit integer)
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
    select o.id::text as id, o.brand_id, o.ends_at from public.national_offers o
    where o.origin = 'automation' and o.publication_status = 'published' and o.ends_at is not null and o.ends_at <= now()
    order by o.ends_at
    limit greatest(1, least(coalesce(p_limit, 100), 500))
    for update skip locked
  loop
    update public.national_offers o
    set publication_status = 'paused', updated_by = NULL, updated_at = now()
    where o.id::text = v_row.id and o.origin = 'automation' and o.publication_status = 'published';
    insert into public.national_admin_audit_logs
      (actor_user_id, action, entity_type, entity_id, changed_fields, before_summary, after_summary)
    values (NULL, 'automation.offer_expired', 'national_offer', v_row.id,
            array['publication_status'], jsonb_build_object('publication_status', 'published'),
            jsonb_build_object('actor_type', 'system', 'system_actor', 'system:national-automation',
                               'publication_status', 'paused', 'brand_id', v_row.brand_id, 'ends_at', v_row.ends_at));
    offer_id := v_row.id;
    return next;
  end loop;
end;
$$;

-- 6. Access control -------------------------------------------------------------------------------
revoke all on table public.national_automation_images from public, anon, authenticated, service_role;
grant select, insert on table public.national_automation_images to service_role;

revoke all on function public.national_automation_register_image(text, text, text, text, text, text, integer, integer, integer)
  from public, anon, authenticated, service_role;
revoke all on function public.national_automation_apply_offer(uuid, text, uuid, uuid, text, text, jsonb, jsonb, boolean)
  from public, anon, authenticated, service_role;
revoke all on function public.national_automation_mark_verified(uuid, text[]) from public, anon, authenticated, service_role;
revoke all on function public.national_automation_expire_offers(integer) from public, anon, authenticated, service_role;

grant execute on function public.national_automation_register_image(text, text, text, text, text, text, integer, integer, integer)
  to service_role;
grant execute on function public.national_automation_apply_offer(uuid, text, uuid, uuid, text, text, jsonb, jsonb, boolean)
  to service_role;
grant execute on function public.national_automation_mark_verified(uuid, text[]) to service_role;
grant execute on function public.national_automation_expire_offers(integer) to service_role;

notify pgrst, 'reload schema';
commit;
