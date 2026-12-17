-- Verification for 20261213120000_national_merchant_pages.sql. Read-only; returns one result table.
-- Structure rows must all be ok = true. Data rows are informational (ok = null) and describe what the app will show.

with cols(table_name, column_name) as (
  values
    ('national_brands', 'main_image_url'),
    ('national_brands', 'main_image_small_url'),
    ('national_brands', 'main_image_source'),
    ('national_brands', 'main_image_locked'),
    ('national_brands', 'main_image_automation_image_id'),
    ('national_brands', 'main_image_width'),
    ('national_brands', 'main_image_height'),
    ('national_brands', 'main_image_bytes'),
    ('national_brands', 'main_image_updated_at'),
    ('national_brands', 'main_image_updated_by'),
    ('national_offer_events', 'brand_id'),
    ('national_offer_events', 'visitor_id'),
    ('national_offer_events', 'metadata')
),
cons(name) as (
  values
    ('national_brands_main_image_source_check'),
    ('national_brands_main_image_url_check'),
    ('national_brands_main_image_small_url_check'),
    ('national_brands_main_image_lock_check'),
    ('national_brands_main_image_automation_image_fkey'),
    ('national_offer_events_visitor_id_check'),
    ('national_offer_events_metadata_check')
),
checks(section, check_name, ok, detail) as (
  select 'structure', 'column ' || c.table_name || '.' || c.column_name || ' exists',
         exists (select 1 from information_schema.columns i
                 where i.table_schema = 'public' and i.table_name = c.table_name and i.column_name = c.column_name),
         null::text
  from cols c
  union all
  select 'structure', 'constraint ' || k.name || ' exists',
         exists (select 1 from pg_constraint p where p.conname = k.name), null
  from cons k
  union all
  select 'structure', 'function national_automation_set_brand_main_image(text, uuid) exists',
         to_regprocedure('public.national_automation_set_brand_main_image(text, uuid)') is not null, null
  union all
  select 'structure', 'set_brand_main_image not executable by anon/authenticated',
         not coalesce(has_function_privilege('anon', 'public.national_automation_set_brand_main_image(text, uuid)', 'execute'), false)
         and not coalesce(has_function_privilege('authenticated', 'public.national_automation_set_brand_main_image(text, uuid)', 'execute'), false),
         null
  union all
  -- The app inserts these event_type values. Any CHECK on event_type must allow them or tracking rows are dropped
  -- (tracking failures never block a page or a claim).
  select 'structure', 'event_type constraints (review)', null,
         coalesce((select string_agg(pg_get_constraintdef(p.oid), ' | ')
                   from pg_constraint p
                   where p.conrelid = 'public.national_offer_events'::regclass and p.contype = 'c'
                     and pg_get_constraintdef(p.oid) ilike '%event_type%'), 'none')
         || ' -- app values: merchant_view, offer_click, registration_started, registration_completed, offer_claim'
  union all
  select 'data', 'active merchants', null, (select count(*)::text from public.national_brands where status = 'active')
  union all
  select 'data', 'active merchants without a slug (no merchant page)', null,
         (select count(*)::text from public.national_brands where status = 'active' and coalesce(slug, '') = '')
  union all
  select 'data', 'duplicate slugs (must be 0)', null,
         (select count(*)::text from (select slug from public.national_brands where coalesce(slug, '') <> ''
                                      group by slug having count(*) > 1) d)
  union all
  select 'data', 'merchants with a main image (automatic / manual)', null,
         (select count(*) filter (where main_image_source = 'automatic') || ' / '
                 || count(*) filter (where main_image_source = 'manual')
          from public.national_brands)
  union all
  select 'data', 'published offers without an offer image (now claimable)', null,
         (select count(*)::text from public.national_offers
          where publication_status = 'published' and coalesce(offer_image_url, '') = '')
)
select section, check_name, ok, detail from checks order by section desc, check_name;
