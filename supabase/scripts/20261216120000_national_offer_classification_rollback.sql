-- Rolls back 20261216120000_national_offer_classification.sql.
-- Removes national offer classifications and their tag links, classification spend rows and classification tasks.
-- Tags that existed before the migration are kept (only their taxonomy columns are dropped). Tags the migration
-- created are deleted unless a local offer or restaurant now uses them.
-- Classification spend rows are deleted because the restored usage table requires a scan run and source again.

begin;

drop trigger if exists national_offers_classification_insert on public.national_offers;
drop trigger if exists national_offers_classification_update on public.national_offers;

drop function if exists public.national_queue_offer_classification();
drop function if exists public.national_reserve_classification_budget(text, text, integer, integer, integer);
drop function if exists public.national_authorize_classification_dispatch(uuid, text);
drop function if exists public.national_claim_offer_classifications(text, integer, integer);
drop function if exists public.national_release_offer_classification(text, text);
drop function if exists public.national_complete_offer_classification(text, text, text[], text, text);
drop function if exists public.national_fail_offer_classification(text, text, text);
drop function if exists public.national_set_admin_classification(text, text, text[], boolean);
drop function if exists public.national_enqueue_classification_backfill(text, integer);
drop function if exists public.national_reconcile_classification_queue(integer);

drop table if exists public.national_offer_classifications;
drop table if exists public.national_offer_tags;

delete from public.national_admin_tasks where kind = 'classification_review';
alter table public.national_admin_tasks drop constraint if exists national_admin_tasks_kind_check;
alter table public.national_admin_tasks add constraint national_admin_tasks_kind_check check (kind in ('renewal_review'));

delete from public.national_api_usage where purpose = 'classification';
alter table public.national_api_usage drop constraint if exists national_api_usage_purpose_check;
drop index if exists public.national_api_usage_offer_idx;
alter table public.national_api_usage drop column if exists offer_id;
alter table public.national_api_usage drop column if exists purpose;
alter table public.national_api_usage alter column scan_run_id set not null;
alter table public.national_api_usage alter column source_id set not null;

do $$
declare
  v_filter text := 'taxonomy_created';
begin
  if to_regclass('public.offer_tags') is not null then
    v_filter := v_filter || ' and not exists (select 1 from public.offer_tags x where x.tag_id::text = tags.id::text)';
  end if;
  if to_regclass('public.restaurant_tags') is not null then
    v_filter := v_filter || ' and not exists (select 1 from public.restaurant_tags x where x.tag_id::text = tags.id::text)';
  end if;
  execute 'delete from public.tags where ' || v_filter;
end $$;

alter table public.tags drop constraint if exists tags_taxonomy_group_check;
drop index if exists public.tags_taxonomy_key_idx;
alter table public.tags drop column if exists taxonomy_created;
alter table public.tags drop column if exists taxonomy_key;
alter table public.tags drop column if exists taxonomy_group;

commit;
