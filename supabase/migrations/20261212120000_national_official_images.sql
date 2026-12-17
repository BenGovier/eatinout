-- National offers: official promotional images.
--
-- For review. Not applied automatically. Requires 20261209120000_national_offer_automation.sql.
-- Rollback: supabase/scripts/20261212120000_national_official_images_rollback.sql
--
-- 1. national_offer_sources.image_hosts: exact, administrator-verified image CDN hostnames per source.
-- 2. national_automation_images.small_public_url: the lightweight mobile variant of an authorised image.
-- 3. national_offer_image_observations: provenance for every official image matched to a promotion (original URL,
--    page, discovery method, heading, content hash, first/last seen). Recorded whether or not reuse is authorised;
--    recording is not republication.
-- 4. One authorisation rule, national_automation_official_image_allowed, used by every path that attaches or shows
--    an official image: the source currently authorises reuse, the image belongs to the source's brand, it is the
--    stored copy of the current (not superseded) observation for that promotion, and that observation's URL is on
--    an approved host of the source.
-- 5. Functions used by the scan to record observations, attach a stored copy, and refresh the image of an
--    automation offer. Manual offers and images an administrator chose are never replaced.
-- 6. Withdrawing reuse permission or an approved host immediately removes the affected official images from
--    automation offers (trigger on national_offer_sources).
-- 7. national_automation_register_image: unchanged apart from the optional mobile variant.
-- 8. national_automation_apply_offer: identical to 20261209120000 except that a missing image no longer blocks
--    publication and an offered or existing official image is shown only while rule 4 holds.
--
-- Additive only. Existing offer images, generated artwork and candidate suggestions are not changed by installing
-- this migration. Retiring generated artwork is a separate, later migration.
-- Every function is SECURITY INVOKER and runs with the service_role table privileges granted below.

begin;

-- 1. Verified image hosts --------------------------------------------------------------------------
alter table public.national_offer_sources
  add column if not exists image_hosts text[] not null default '{}'::text[];
alter table public.national_offer_sources drop constraint if exists national_offer_sources_image_hosts_check;
alter table public.national_offer_sources
  add constraint national_offer_sources_image_hosts_check
  check (
    cardinality(image_hosts) <= 5
    and array_position(image_hosts, null) is null
    and array_to_string(image_hosts, ',') ~ '^([a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(,|$))*$'
  );

-- 2. Mobile variant --------------------------------------------------------------------------------
alter table public.national_automation_images
  add column if not exists small_public_url text
  check (small_public_url is null or (length(small_public_url) between 12 and 2048 and small_public_url ~ '^https://'));

-- 3. Provenance --------------------------------------------------------------------------------------
create table if not exists public.national_offer_image_observations (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.national_offer_sources (id),
  brand_id text not null references public.national_brands (id),
  offer_key text not null check (offer_key ~ '^[a-f0-9]{64}$'),
  image_url text not null check (length(image_url) between 12 and 2048 and image_url ~ '^https://'),
  image_url_sha256 text not null check (image_url_sha256 ~ '^[a-f0-9]{64}$'),
  page_url text not null check (length(page_url) between 12 and 2048 and page_url ~ '^https://'),
  method text not null check (method in ('card', 'hero', 'og_image')),
  basis text not null check (basis in ('card_heading_and_link', 'card_heading', 'card_link',
                                       'single_promotion_hero', 'single_promotion_og_image')),
  alt_text text check (alt_text is null or length(alt_text) <= 300),
  heading text check (heading is null or length(heading) <= 200),
  content_sha256 text check (content_sha256 is null or content_sha256 ~ '^[a-f0-9]{64}$'),
  image_id uuid references public.national_automation_images (id),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  content_changed_at timestamptz,
  superseded_at timestamptz,
  constraint national_offer_image_observations_key unique (source_id, offer_key, image_url_sha256)
);
create index if not exists national_offer_image_observations_current_idx
  on public.national_offer_image_observations (source_id, offer_key) where superseded_at is null;
alter table public.national_offer_image_observations enable row level security;

-- 4. Authorisation rule ----------------------------------------------------------------------------------
create or replace function public.national_image_url_host(p_url text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select lower(substring(p_url from '^https://([^/:?#@[:space:]]+)'))
$$;

create or replace function public.national_automation_official_image_allowed(
  p_source_id uuid,
  p_offer_key text,
  p_image_id uuid
)
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.national_offer_sources s
    join public.national_automation_images i
      on i.id = p_image_id and i.brand_id = s.brand_id and i.kind = 'authorised_source'
    join public.national_offer_image_observations o
      on o.source_id = s.id and o.brand_id = s.brand_id and o.offer_key = p_offer_key
     and o.image_id = i.id and o.superseded_at is null
    where s.id = p_source_id
      and s.image_reuse_authorised is true
      and public.national_image_url_host(o.image_url) = any (s.image_hosts)
  )
$$;

-- 5a. Record that an image was seen for a promotion. The newest observation is current; earlier ones for the same
--     promotion are superseded, so a replaced URL is a detected artwork change.
create or replace function public.national_automation_observe_image(
  p_source_id uuid,
  p_offer_key text,
  p_image_url text,
  p_image_url_sha256 text,
  p_page_url text,
  p_method text,
  p_basis text,
  p_alt_text text,
  p_heading text
)
returns table (observation_id uuid, url_changed boolean, content_sha256 text, image_id uuid)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_brand_id text;
  v_previous text;
  v_row public.national_offer_image_observations%rowtype;
begin
  select s.brand_id into v_brand_id from public.national_offer_sources s where s.id = p_source_id;
  if not found then
    raise exception 'unknown source' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('national_image_observation:' || p_source_id::text || ':' || p_offer_key, 0));

  select o.image_url_sha256 into v_previous from public.national_offer_image_observations o
  where o.source_id = p_source_id and o.offer_key = p_offer_key and o.superseded_at is null
  order by o.last_seen_at desc limit 1;

  insert into public.national_offer_image_observations as o
    (source_id, brand_id, offer_key, image_url, image_url_sha256, page_url, method, basis, alt_text, heading)
  values (p_source_id, v_brand_id, p_offer_key, p_image_url, p_image_url_sha256, p_page_url, p_method, p_basis,
          nullif(left(btrim(coalesce(p_alt_text, '')), 300), ''), nullif(left(btrim(coalesce(p_heading, '')), 200), ''))
  on conflict (source_id, offer_key, image_url_sha256) do update
    set last_seen_at = now(), superseded_at = null, page_url = excluded.page_url, method = excluded.method,
        basis = excluded.basis, alt_text = excluded.alt_text, heading = excluded.heading
  returning * into v_row;

  update public.national_offer_image_observations o set superseded_at = now()
  where o.source_id = p_source_id and o.offer_key = p_offer_key and o.superseded_at is null and o.id <> v_row.id;

  return query select v_row.id, v_previous is distinct from p_image_url_sha256, v_row.content_sha256, v_row.image_id;
end;
$$;

-- 5b. Attach the stored copy of an observed image. Returns whether the artwork content changed at the same URL.
--     Only the current observation of a promotion can be attached, and only while the source authorises reuse
--     and lists the observed URL's host.
create or replace function public.national_automation_attach_observed_image(
  p_observation_id uuid,
  p_content_sha256 text,
  p_image_id uuid
)
returns boolean
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_obs public.national_offer_image_observations%rowtype;
begin
  select * into v_obs from public.national_offer_image_observations o where o.id = p_observation_id for update;
  if not found then
    raise exception 'unknown observation' using errcode = '22023';
  end if;
  if v_obs.superseded_at is not null then
    raise exception 'observation is no longer current' using errcode = '22023';
  end if;
  perform 1 from public.national_offer_sources s
  where s.id = v_obs.source_id and s.brand_id = v_obs.brand_id and s.image_reuse_authorised is true
    and public.national_image_url_host(v_obs.image_url) = any (s.image_hosts);
  if not found then
    raise exception 'image reuse is not authorised for this source and host' using errcode = '42501';
  end if;
  perform 1 from public.national_automation_images i
  where i.id = p_image_id and i.brand_id = v_obs.brand_id and i.kind = 'authorised_source' and i.content_sha256 = p_content_sha256;
  if not found then
    raise exception 'image does not belong to this brand' using errcode = '22023';
  end if;
  update public.national_offer_image_observations o
  set content_sha256 = p_content_sha256, image_id = p_image_id,
      content_changed_at = case when v_obs.content_sha256 is not null and v_obs.content_sha256 <> p_content_sha256
                                then now() else o.content_changed_at end
  where o.id = p_observation_id;
  return v_obs.content_sha256 is not null and v_obs.content_sha256 <> p_content_sha256;
end;
$$;

-- 5c. Refresh the image of an automation offer from the source it was published from.
--   updated / unchanged          the offer now shows the image
--   reuse_not_authorised         the source no longer permits reuse
--   image_not_authorised         not the current, approved-host official image of this promotion and brand
--   no_offer / offer_archived    nothing to refresh
--   manual_offer_protected       manual offers are never changed by automation
--   other_source                 the offer belongs to a different source
--   custom_image_protected       the offer shows an image an administrator chose; it is never replaced
-- Generated artwork and earlier official images registered for the brand are automation images and may be replaced.
create or replace function public.national_automation_set_offer_image(
  p_source_id uuid,
  p_offer_key text,
  p_image_id uuid
)
returns text
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_source record;
  v_image record;
  v_offer record;
begin
  -- Makes national_offers_guard_origin refuse any change to a manual offer.
  perform set_config('national.automation_actor', 'on', true);

  select s.id, s.brand_id, s.image_reuse_authorised into v_source from public.national_offer_sources s where s.id = p_source_id;
  if not found or v_source.image_reuse_authorised is not true then
    return 'reuse_not_authorised';
  end if;
  if not public.national_automation_official_image_allowed(p_source_id, p_offer_key, p_image_id) then
    return 'image_not_authorised';
  end if;
  select i.id, i.public_url into v_image from public.national_automation_images i
  where i.id = p_image_id and i.brand_id = v_source.brand_id and i.kind = 'authorised_source';
  if not found then
    return 'image_not_authorised';
  end if;
  select o.id, o.origin, o.source_id, o.publication_status, o.offer_image_url into v_offer
  from public.national_offers o
  where o.brand_id = v_source.brand_id and o.offer_key = p_offer_key
  for update;
  if not found then return 'no_offer'; end if;
  if v_offer.origin is distinct from 'automation' then return 'manual_offer_protected'; end if;
  if v_offer.source_id is distinct from p_source_id then return 'other_source'; end if;
  if v_offer.publication_status = 'archived' then return 'offer_archived'; end if;
  if v_offer.offer_image_url is not distinct from v_image.public_url then return 'unchanged'; end if;
  if v_offer.offer_image_url is not null then
    perform 1 from public.national_automation_images i
    where i.brand_id = v_source.brand_id and i.public_url = v_offer.offer_image_url;
    if not found then return 'custom_image_protected'; end if;
  end if;

  update public.national_offers o set offer_image_url = v_image.public_url, updated_at = now() where o.id = v_offer.id;
  insert into public.national_admin_audit_logs
    (actor_user_id, action, entity_type, entity_id, changed_fields, before_summary, after_summary)
  values (
    null, 'automation.offer_image_refreshed', 'national_offer', v_offer.id::text, array['offer_image_url'],
    jsonb_build_object('had_image', v_offer.offer_image_url is not null),
    jsonb_build_object('actor_type', 'system', 'system_actor', 'national_automation', 'brand_id', v_source.brand_id,
                       'source_id', p_source_id, 'image_id', p_image_id, 'publication_status', v_offer.publication_status));
  return 'updated';
end;
$$;

-- 7. Registration: unchanged except for the optional mobile variant -----------------------------------
drop function if exists public.national_automation_register_image(text, text, text, text, text, text, integer, integer, integer);
create or replace function public.national_automation_register_image(
  p_brand_id text,
  p_kind text,
  p_content_sha256 text,
  p_storage_path text,
  p_public_url text,
  p_source_url text,
  p_width integer,
  p_height integer,
  p_bytes integer,
  p_small_public_url text default null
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
    (brand_id, kind, content_sha256, storage_path, public_url, source_url, width, height, bytes, small_public_url)
  values (p_brand_id, p_kind, p_content_sha256, p_storage_path, p_public_url, p_source_url, p_width, p_height, p_bytes,
          p_small_public_url)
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

-- 8. Automatic publication: an image is optional --------------------------------------------------
-- Same body as 20261209120000 (settings/run/source/brand lock order, lease check, candidate pending and stale-hash
-- checks, field rules, manual and archived protection, paused-offers-require-review, unconfirmed-start
-- preservation, destination precedence, readiness checks, audit). Only the image handling differs:
--   * 'image_missing' is no longer a readiness reason.
--   * An offered official image is used only while national_automation_official_image_allowed holds. Generated
--     artwork registered for the brand is accepted as before. An image that is not allowed is dropped and publication
--     continues without it (previously the whole offer was refused with 'image_not_approved').
--   * An existing image an administrator chose is kept. Existing generated artwork is kept unless a valid official
--     image replaces it. An existing official image is kept only while it is still allowed.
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
  v_image_id uuid;
  v_current_image record;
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
    select i.id, i.kind into v_current_image from public.national_automation_images i
    where i.brand_id = v_source.brand_id and i.public_url = v_image;
    if found then
      if v_current_image.kind = 'authorised_source'
         and not public.national_automation_official_image_allowed(p_source_id, p_offer_key, v_current_image.id) then
        v_image := null;
      end if;
    else
      -- As before: an unregistered image is accepted only when another offer of this brand already shows it.
      perform 1 from public.national_offers o where o.brand_id = v_source.brand_id and o.offer_image_url = v_image;
      if not found then
        v_image := null;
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
  if v_target.offer_image_url is not null then
    select i.id, i.kind into v_current_image from public.national_automation_images i
    where i.brand_id = v_source.brand_id and i.public_url = v_target.offer_image_url;
    if not found then
      v_image := v_target.offer_image_url;
    elsif v_current_image.kind = 'authorised_source' then
      if v_image is null
         and public.national_automation_official_image_allowed(p_source_id, p_offer_key, v_current_image.id) then
        v_image := v_target.offer_image_url;
      end if;
    elsif v_image is null then
      v_image := v_target.offer_image_url;
    end if;
  end if;

  -- Publication readiness (identical to the offer editor's publish checks).
  if v_brand.status is distinct from 'active' then v_reasons := array_append(v_reasons, 'brand_not_active'); end if;
  if nullif(btrim(coalesce(v_brand.logo_url, '')), '') is null then v_reasons := array_append(v_reasons, 'brand_logo_missing'); end if;
  if v_deal is null then v_reasons := array_append(v_reasons, 'deal_label_missing'); end if;
  if v_description is null then v_reasons := array_append(v_reasons, 'description_missing'); end if;
  if v_terms is null then v_reasons := array_append(v_reasons, 'terms_missing'); end if;
  -- An image is optional: offers without authorised artwork are shown with a plain card.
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

-- 6. Withdrawn permission removes official images --------------------------------------------------
-- When an administrator withdraws reuse permission or an approved host, every automation offer of that source that
-- shows an official image which is no longer allowed loses it at once. Manual offers, archived offers, administrator
-- images and generated artwork are untouched.
create or replace function public.national_offer_sources_withdraw_images()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_prior text := coalesce(current_setting('national.automation_actor', true), '');
  v_offer record;
begin
  perform set_config('national.automation_actor', 'on', true);
  for v_offer in
    select o.id, o.publication_status, i.id as image_id
    from public.national_offers o
    join public.national_automation_images i
      on i.brand_id = o.brand_id and i.public_url = o.offer_image_url and i.kind = 'authorised_source'
    where o.source_id = new.id
      and o.origin = 'automation'
      and o.publication_status <> 'archived'
      and not public.national_automation_official_image_allowed(new.id, o.offer_key, i.id)
    for update of o
  loop
    update public.national_offers o set offer_image_url = null, updated_at = now() where o.id = v_offer.id;
    insert into public.national_admin_audit_logs
      (actor_user_id, action, entity_type, entity_id, changed_fields, before_summary, after_summary)
    values (
      null, 'automation.offer_image_withdrawn', 'national_offer', v_offer.id::text, array['offer_image_url'],
      jsonb_build_object('had_image', true, 'image_id', v_offer.image_id),
      jsonb_build_object('actor_type', 'system', 'system_actor', 'national_automation', 'brand_id', new.brand_id,
                         'source_id', new.id, 'reason', 'image_reuse_withdrawn',
                         'publication_status', v_offer.publication_status));
  end loop;
  perform set_config('national.automation_actor', v_prior, true);
  return null;
end;
$$;

-- A WHEN clause (not UPDATE OF) so changes made by BEFORE triggers on the source are also seen.
drop trigger if exists national_offer_sources_withdraw_images on public.national_offer_sources;
create trigger national_offer_sources_withdraw_images
  after update on public.national_offer_sources
  for each row
  when (old.image_reuse_authorised is distinct from new.image_reuse_authorised
        or old.image_hosts is distinct from new.image_hosts)
  execute function public.national_offer_sources_withdraw_images();

-- 9. Access control -------------------------------------------------------------------------------
-- Matches the foundations pattern: SECURITY INVOKER functions plus narrow table grants to service_role.
-- The scan inserts observations and updates them (supersede, last seen, attach); nothing deletes them.
revoke all on table public.national_offer_image_observations from public, anon, authenticated, service_role;
grant select, insert, update on table public.national_offer_image_observations to service_role;

revoke all on function public.national_image_url_host(text) from public, anon, authenticated, service_role;
revoke all on function public.national_automation_official_image_allowed(uuid, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.national_offer_sources_withdraw_images() from public, anon, authenticated, service_role;
revoke all on function public.national_automation_register_image(text, text, text, text, text, text, integer, integer, integer, text) from public, anon, authenticated, service_role;
revoke all on function public.national_automation_apply_offer(uuid, text, uuid, uuid, text, text, jsonb, jsonb, boolean) from public, anon, authenticated, service_role;
revoke all on function public.national_automation_observe_image(uuid, text, text, text, text, text, text, text, text)
  from public, anon, authenticated, service_role;
revoke all on function public.national_automation_attach_observed_image(uuid, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.national_automation_set_offer_image(uuid, text, uuid) from public, anon, authenticated, service_role;

-- The rule helpers are called from inside the invoker functions and the trigger, so service_role executes them.
grant execute on function public.national_image_url_host(text) to service_role;
grant execute on function public.national_automation_official_image_allowed(uuid, text, uuid) to service_role;
grant execute on function public.national_automation_register_image(text, text, text, text, text, text, integer, integer, integer, text) to service_role;
grant execute on function public.national_automation_apply_offer(uuid, text, uuid, uuid, text, text, jsonb, jsonb, boolean) to service_role;
grant execute on function public.national_automation_observe_image(uuid, text, text, text, text, text, text, text, text) to service_role;
grant execute on function public.national_automation_attach_observed_image(uuid, text, uuid) to service_role;
grant execute on function public.national_automation_set_offer_image(uuid, text, uuid) to service_role;

notify pgrst, 'reload schema';
commit;
