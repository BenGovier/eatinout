-- Rollback for 20261213120000_national_merchant_pages.sql. For review; do not run without approval.
--
-- WARNING: dropping the columns discards merchant main images chosen since the migration (including administrator
-- uploads; the files themselves stay in storage) and the merchant/visitor attribution on tracking events. Event rows,
-- offers, offer images, claims and brands are otherwise untouched. Export first if that data must be kept:
--   copy (select id, main_image_url, main_image_source, main_image_updated_at, main_image_updated_by
--         from public.national_brands where main_image_url is not null) to stdout with csv header;

begin;

drop function if exists public.national_automation_set_brand_main_image(text, uuid);

drop index if exists public.national_offer_events_visitor_idx;
drop index if exists public.national_offer_events_brand_occurred_idx;

alter table public.national_offer_events
  drop constraint if exists national_offer_events_metadata_check,
  drop constraint if exists national_offer_events_visitor_id_check,
  drop column if exists metadata,
  drop column if exists visitor_id,
  drop column if exists brand_id;

drop index if exists public.national_brands_slug_idx;

alter table public.national_brands
  drop constraint if exists national_brands_main_image_automation_image_fkey,
  drop constraint if exists national_brands_main_image_lock_check,
  drop constraint if exists national_brands_main_image_small_url_check,
  drop constraint if exists national_brands_main_image_url_check,
  drop constraint if exists national_brands_main_image_source_check,
  drop column if exists main_image_updated_by,
  drop column if exists main_image_updated_at,
  drop column if exists main_image_bytes,
  drop column if exists main_image_height,
  drop column if exists main_image_width,
  drop column if exists main_image_automation_image_id,
  drop column if exists main_image_locked,
  drop column if exists main_image_source,
  drop column if exists main_image_small_url,
  drop column if exists main_image_url;

commit;
