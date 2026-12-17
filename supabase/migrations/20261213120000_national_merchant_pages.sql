-- National merchant pages: one main image per merchant, and merchant-level commercial tracking.
-- Additive only. No existing column, row, offer image or event is changed, reset or removed.
--
--   * national_brands gains the merchant main image. main_image_source records who chose it:
--       'automatic' - selected by image automation from authorised merchant imagery; automation may replace it.
--       'manual'    - uploaded by an administrator; automation must never replace it (main_image_locked = true).
--   * national_offer_events gains brand_id (merchant attribution), visitor_id (an anonymous first-party id used to
--     join a merchant view and offer click to the later registration and claim) and a small metadata object.
--     No personal information is stored in these columns.

begin;

alter table public.national_brands
  add column if not exists main_image_url text,
  add column if not exists main_image_small_url text,
  add column if not exists main_image_source text,
  add column if not exists main_image_locked boolean not null default false,
  add column if not exists main_image_automation_image_id uuid,
  add column if not exists main_image_width integer,
  add column if not exists main_image_height integer,
  add column if not exists main_image_bytes integer,
  add column if not exists main_image_updated_at timestamptz,
  add column if not exists main_image_updated_by text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'national_brands_main_image_source_check') then
    alter table public.national_brands
      add constraint national_brands_main_image_source_check
      check (main_image_source is null or main_image_source in ('automatic', 'manual'));
  end if;

  if not exists (select 1 from pg_constraint where conname = 'national_brands_main_image_url_check') then
    alter table public.national_brands
      add constraint national_brands_main_image_url_check
      check (main_image_url is null or (length(main_image_url) between 12 and 2048 and main_image_url ~ '^https://'));
  end if;

  if not exists (select 1 from pg_constraint where conname = 'national_brands_main_image_small_url_check') then
    alter table public.national_brands
      add constraint national_brands_main_image_small_url_check
      check (main_image_small_url is null
             or (length(main_image_small_url) between 12 and 2048 and main_image_small_url ~ '^https://'));
  end if;

  -- A manual image is always locked; an automatic image never is.
  if not exists (select 1 from pg_constraint where conname = 'national_brands_main_image_lock_check') then
    alter table public.national_brands
      add constraint national_brands_main_image_lock_check
      check ((main_image_source = 'manual') = main_image_locked);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'national_brands_main_image_automation_image_fkey') then
    alter table public.national_brands
      add constraint national_brands_main_image_automation_image_fkey
      foreign key (main_image_automation_image_id)
      references public.national_automation_images (id) on delete set null;
  end if;
end $$;

-- Merchant pages are looked up by slug.
create index if not exists national_brands_slug_idx on public.national_brands (slug);

alter table public.national_offer_events
  add column if not exists brand_id text,
  add column if not exists visitor_id text,
  add column if not exists metadata jsonb not null default '{}'::jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'national_offer_events_visitor_id_check') then
    alter table public.national_offer_events
      add constraint national_offer_events_visitor_id_check
      check (visitor_id is null or visitor_id ~ '^[A-Za-z0-9_-]{16,64}$');
  end if;

  if not exists (select 1 from pg_constraint where conname = 'national_offer_events_metadata_check') then
    alter table public.national_offer_events
      add constraint national_offer_events_metadata_check
      check (jsonb_typeof(metadata) = 'object' and pg_column_size(metadata) <= 2048);
  end if;
end $$;

create index if not exists national_offer_events_brand_occurred_idx
  on public.national_offer_events (brand_id, occurred_at desc) where brand_id is not null;
create index if not exists national_offer_events_visitor_idx
  on public.national_offer_events (visitor_id, occurred_at) where visitor_id is not null;

-- Sets a merchant's main image chosen by automation. Returns false (and changes nothing) when an administrator has
-- uploaded a manual image, so automation can never overwrite one, even under a race with the admin save.
create or replace function public.national_automation_set_brand_main_image(
  p_brand_id text,
  p_automation_image_id uuid
)
returns boolean
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_image public.national_automation_images%rowtype;
begin
  select * into v_image from public.national_automation_images i
  where i.id = p_automation_image_id and i.brand_id = p_brand_id;
  if not found then
    raise exception 'image % does not belong to brand %', p_automation_image_id, p_brand_id;
  end if;

  update public.national_brands b
  set main_image_url = v_image.public_url,
      main_image_small_url = v_image.small_public_url,
      main_image_source = 'automatic',
      main_image_locked = false,
      main_image_automation_image_id = v_image.id,
      main_image_width = v_image.width,
      main_image_height = v_image.height,
      main_image_bytes = v_image.bytes,
      main_image_updated_at = now(),
      main_image_updated_by = null
  where b.id = p_brand_id
    and b.main_image_locked = false;

  return found;
end;
$$;

revoke all on function public.national_automation_set_brand_main_image(text, uuid) from public, anon, authenticated;
grant execute on function public.national_automation_set_brand_main_image(text, uuid) to service_role;

commit;
