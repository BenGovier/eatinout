-- Read-only checks for 20261217120000_national_classification_reconcile.sql. Every row should report ok = true.
select 'taxonomy' as section, 'installed 28-category taxonomy is unchanged (12 food, 8 deal, 8 occasion)' as check_name,
  (select count(*) = 28
      and count(*) filter (where taxonomy_group = 'food') = 12
      and count(*) filter (where taxonomy_group = 'deal') = 8
      and count(*) filter (where taxonomy_group = 'occasion') = 8
   from public.tags where taxonomy_key is not null) as ok
union all
select 'functions', 'completion refuses zero valid tags',
  coalesce((select prosrc like '%no_valid_tags%' from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'national_complete_offer_classification'), false)
union all
select 'functions', 'reconcile function exists',
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'national_reconcile_classification_queue')
union all
select 'functions', 'service_role can execute; anon and authenticated cannot',
  has_function_privilege('service_role', 'public.national_reconcile_classification_queue(integer)', 'execute')
  and has_function_privilege('service_role', 'public.national_complete_offer_classification(text, text, text[], text, text)', 'execute')
  and not has_function_privilege('anon', 'public.national_reconcile_classification_queue(integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.national_reconcile_classification_queue(integer)', 'execute')
  and not has_function_privilege('anon', 'public.national_complete_offer_classification(text, text, text[], text, text)', 'execute')
union all
select 'queue', 'no non-archived offer is missing a queue row (run after the first cron pass)',
  not exists (select 1 from public.national_offers o
    where coalesce(o.publication_status, 'draft') <> 'archived'
      and not exists (select 1 from public.national_offer_classifications c where c.offer_id = o.id))
union all
select 'queue', 'no classified offer has zero tags',
  not exists (select 1 from public.national_offer_classifications c
    where c.status = 'classified' and not exists (select 1 from public.national_offer_tags t where t.offer_id = c.offer_id));
