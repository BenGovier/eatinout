-- Rollback for 20261215120000_national_merchant_management.sql. REVIEW DRAFT; not executed against any database.
-- Removes only Stage 1 objects and restores the earlier definitions it replaced.
--
-- Data effects:
--   * Offers hidden by Stage 1 for expiry or a missed review stay paused; only their Stage 1 reason is cleared,
--     because the earlier reason constraint does not allow it. Nothing is republished.
--   * review_due_at, expiry_source, admin tasks and scan visual summaries are dropped.
--   * The widened event_type CHECK is kept: narrowing it would reject merchant events already recorded, and its
--     earlier definition was never in a migration. Only the attribution rule and event_key uniqueness are removed.
--   * Deleted merchants are not restored (their audit log rows remain).

begin;
set local lock_timeout = '5s';

drop trigger if exists national_offers_enforce_expiry on public.national_offers;
drop trigger if exists national_brands_on_archive on public.national_brands;

drop function if exists public.national_offers_enforce_expiry();
drop function if exists public.national_brands_on_archive();
drop function if exists public.national_approve_and_publish_candidate(uuid, text, uuid, text, jsonb, jsonb, boolean, text);
drop function if exists public.national_offer_publication_problems(text);
drop function if exists public.national_confirm_offer_review(text, text);
drop function if exists public.national_enforce_offer_deadlines(integer);
drop function if exists public.national_try_renew_offer(uuid);
drop function if exists public.national_sources_due_prescan(integer);
drop function if exists public.national_delete_brand(text, text, text);
drop function if exists public.national_brand_deletion_blockers(text);

-- Restores the 20261210120000 definition (automation offers only).
create or replace function public.national_offers_clear_lifecycle_reason()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.origin = 'automation' and new.publication_status = 'published' and old.publication_status <> 'published' then
    new.lifecycle_paused_reason := null;
    new.lifecycle_missing_checks := 0;
  end if;
  return new;
end;
$$;
revoke all on function public.national_offers_clear_lifecycle_reason() from public, anon, authenticated, service_role;

update public.national_offers
set lifecycle_paused_reason = null
where lifecycle_paused_reason in ('expired', 'review_overdue')
   or (origin <> 'automation' and lifecycle_paused_reason is not null);

alter table public.national_offers drop constraint if exists national_offers_lifecycle_paused_reason_check;
alter table public.national_offers
  add constraint national_offers_lifecycle_paused_reason_check
  check (lifecycle_paused_reason is null or (origin = 'automation' and lifecycle_paused_reason in ('withdrawn', 'unverified')));

drop index if exists public.national_offers_published_deadline_idx;
alter table public.national_offers drop constraint if exists national_offers_expiry_source_check;
alter table public.national_offers drop column if exists review_due_at;
alter table public.national_offers drop column if exists expiry_source;

drop table if exists public.national_admin_tasks;

alter table public.national_offer_events drop constraint if exists national_offer_events_attribution_check;
drop index if exists public.national_offer_events_event_key_key;

alter table public.national_source_scans drop constraint if exists national_source_scans_visual_summary_check;
alter table public.national_source_scans drop column if exists visual_summary;

commit;
