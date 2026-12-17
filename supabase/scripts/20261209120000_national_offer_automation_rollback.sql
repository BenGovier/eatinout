-- Rollback for 20261209120000_national_offer_automation.sql
--
-- Removes only what that migration added. The foundations and candidate approval migrations, their tables and
-- their data are kept.
-- Offers, destinations and audit entries created by automatic publication are NOT removed: they are ordinary rows
-- in pre-existing tables. Unpublish or archive them in the offer editor first if they should not stay live.
-- The national_automation_images register is dropped; the image files themselves stay in Storage.
-- Candidate exception reasons and the per-source image reuse permission are dropped with their columns.

begin;
SET LOCAL lock_timeout = '5s';

drop function if exists public.national_automation_expire_offers(integer);
drop function if exists public.national_automation_mark_verified(uuid, text[]);
drop function if exists public.national_automation_apply_offer(uuid, text, uuid, uuid, text, text, jsonb, jsonb, boolean);
drop function if exists public.national_automation_register_image(text, text, text, text, text, text, integer, integer, integer);

drop table if exists public.national_automation_images;

alter table public.national_offer_candidates
  drop constraint if exists national_offer_candidates_automation_reasons_check,
  drop constraint if exists national_offer_candidates_automation_status_check,
  drop column if exists automation_checked_at,
  drop column if exists automation_reasons,
  drop column if exists automation_status;

alter table public.national_offer_sources
  drop column if exists image_reuse_authorised;

commit;
