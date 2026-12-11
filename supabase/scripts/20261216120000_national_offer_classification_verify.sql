-- SELECT-only verification for 20261216120000_national_offer_classification.sql. Every row should have ok = true.

select 'tags' as section, 'taxonomy columns exist' as check_name,
  (select count(*) = 3 from information_schema.columns
    where table_schema = 'public' and table_name = 'tags'
      and column_name in ('taxonomy_group', 'taxonomy_key', 'taxonomy_created')) as ok
union all
select 'tags', 'taxonomy group check exists',
  exists (select 1 from pg_constraint where conname = 'tags_taxonomy_group_check')
union all
select 'tags', 'all 30 taxonomy entries are present',
  (select count(*) = 30 from public.tags where taxonomy_key is not null)
union all
select 'tags', 'each group is populated (12 food, 8 deal, 8 occasion, 2 price)',
  (select count(*) filter (where taxonomy_group = 'food') = 12
      and count(*) filter (where taxonomy_group = 'deal') = 8
      and count(*) filter (where taxonomy_group = 'occasion') = 8
      and count(*) filter (where taxonomy_group = 'price') = 2
   from public.tags where taxonomy_key is not null)
union all
select 'tags', 'price bands are present and active',
  (select count(*) = 2 from public.tags
    where taxonomy_key in ('price-10-or-less', 'price-20-or-less') and taxonomy_group = 'price' and is_active is not false)
union all
select 'tags', 'taxonomy group check allows price',
  coalesce((select pg_get_constraintdef(oid) like '%price%' from pg_constraint where conname = 'tags_taxonomy_group_check'), false)
union all
select 'tags', 'taxonomy keys are unique',
  exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'tags_taxonomy_key_idx')
union all
select 'offer tags', 'national_offer_tags exists with RLS',
  coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.national_offer_tags')), false)
union all
select 'offer tags', 'tag_id matches the tags.id type',
  (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
    where a.attrelid = to_regclass('public.national_offer_tags') and a.attname = 'tag_id')
  = (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
    where a.attrelid = 'public.tags'::regclass and a.attname = 'id')
union all
select 'offer tags', 'anon and authenticated cannot read offer tags',
  not has_table_privilege('anon', 'public.national_offer_tags', 'select')
  and not has_table_privilege('authenticated', 'public.national_offer_tags', 'select')
union all
select 'queue', 'national_offer_classifications exists with RLS',
  coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.national_offer_classifications')), false)
union all
select 'queue', 'insert and update triggers exist',
  (select count(*) = 2 from pg_trigger
    where tgrelid = 'public.national_offers'::regclass and not tgisinternal
      and tgname in ('national_offers_classification_insert', 'national_offers_classification_update'))
union all
select 'queue', 'admin lock consistency check exists',
  exists (select 1 from pg_constraint where conname = 'national_offer_classifications_admin_check')
union all
select 'budget', 'usage purpose check exists',
  exists (select 1 from pg_constraint where conname = 'national_api_usage_purpose_check')
union all
select 'budget', 'existing usage rows are extraction rows with a run and source',
  not exists (select 1 from public.national_api_usage
    where purpose = 'extraction' and (scan_run_id is null or source_id is null))
union all
select 'tasks', 'task kind allows classification_review',
  coalesce((select pg_get_constraintdef(oid) like '%classification_review%' from pg_constraint
    where conname = 'national_admin_tasks_kind_check'), false)
union all
select 'functions', 'all classification functions exist',
  (select count(*) = 10 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'national_queue_offer_classification', 'national_reserve_classification_budget',
      'national_authorize_classification_dispatch', 'national_claim_offer_classifications',
      'national_release_offer_classification', 'national_complete_offer_classification',
      'national_fail_offer_classification', 'national_set_admin_classification',
      'national_enqueue_classification_backfill', 'national_reconcile_classification_queue'))
union all
select 'functions', 'completion refuses zero valid tags',
  coalesce((select prosrc like '%no_valid_tags%' from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'national_complete_offer_classification'), false)
union all
select 'queue', 'no non-archived offer is missing a queue row (run after the first cron pass)',
  not exists (select 1 from public.national_offers o
    where coalesce(o.publication_status, 'draft') <> 'archived'
      and not exists (select 1 from public.national_offer_classifications c where c.offer_id = o.id))
union all
select 'queue', 'no classified offer has zero tags',
  not exists (select 1 from public.national_offer_classifications c
    where c.status = 'classified' and not exists (select 1 from public.national_offer_tags t where t.offer_id = c.offer_id))
union all
select 'functions', 'anon cannot execute classification functions',
  not has_function_privilege('anon', 'public.national_set_admin_classification(text, text, text[], boolean)', 'execute')
  and not has_function_privilege('anon', 'public.national_reserve_classification_budget(text, text, integer, integer, integer)', 'execute')
  and not has_function_privilege('anon', 'public.national_complete_offer_classification(text, text, text[], text, text)', 'execute')
union all
select 'functions', 'service_role can execute classification functions',
  has_function_privilege('service_role', 'public.national_claim_offer_classifications(text, integer, integer)', 'execute')
  and has_function_privilege('service_role', 'public.national_set_admin_classification(text, text, text[], boolean)', 'execute')
  and has_function_privilege('service_role', 'public.national_reconcile_classification_queue(integer)', 'execute')
  and not has_function_privilege('anon', 'public.national_reconcile_classification_queue(integer)', 'execute');
