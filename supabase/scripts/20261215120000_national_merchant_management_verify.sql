-- Verification for 20261215120000_national_merchant_management.sql. SELECT only; returns one result table.
-- Structure rows must all be ok = true. Data rows must also be ok = true; informational rows have ok = null.

with cols(table_name, column_name) as (
  values
    ('national_offers', 'review_due_at'),
    ('national_offers', 'expiry_source'),
    ('national_source_scans', 'visual_summary'),
    ('national_admin_tasks', 'kind'),
    ('national_admin_tasks', 'status'),
    ('national_admin_tasks', 'detail')
),
fns(signature) as (
  values
    ('public.national_offers_enforce_expiry()'),
    ('public.national_offers_clear_lifecycle_reason()'),
    ('public.national_offer_publication_problems(text)'),
    ('public.national_approve_and_publish_candidate(uuid, text, uuid, text, jsonb, jsonb, boolean, text)'),
    ('public.national_confirm_offer_review(text, text)'),
    ('public.national_enforce_offer_deadlines(integer)'),
    ('public.national_try_renew_offer(uuid)'),
    ('public.national_sources_due_prescan(integer)'),
    ('public.national_brands_on_archive()'),
    ('public.national_brand_deletion_blockers(text)'),
    ('public.national_delete_brand(text, text, text)')
),
cons(name) as (
  values
    ('national_offers_expiry_source_check'),
    ('national_offers_lifecycle_paused_reason_check'),
    ('national_admin_tasks_subject_check'),
    ('national_offer_events_event_type_check'),
    ('national_offer_events_attribution_check'),
    ('national_source_scans_visual_summary_check')
),
trg(table_name, name) as (
  values
    ('national_offers', 'national_offers_enforce_expiry'),
    ('national_offers', 'national_offers_clear_lifecycle_reason'),
    ('national_brands', 'national_brands_on_archive')
),
checks(section, check_name, ok, detail) as (
  select 'structure', 'column ' || c.table_name || '.' || c.column_name || ' exists',
         exists (select 1 from information_schema.columns i
                 where i.table_schema = 'public' and i.table_name = c.table_name and i.column_name = c.column_name),
         null::text
  from cols c
  union all
  select 'structure', 'function ' || f.signature || ' exists', to_regprocedure(f.signature) is not null, null
  from fns f
  union all
  select 'structure', 'constraint ' || k.name || ' exists', exists (select 1 from pg_constraint p where p.conname = k.name), null
  from cons k
  union all
  select 'structure', 'trigger ' || t.name || ' exists',
         exists (select 1 from pg_trigger g where g.tgname = t.name and g.tgrelid = ('public.' || t.table_name)::regclass and not g.tgisinternal),
         null
  from trg t
  union all
  select 'structure', 'index national_admin_tasks_open_subject_idx exists',
         to_regclass('public.national_admin_tasks_open_subject_idx') is not null, null
  union all
  select 'structure', 'admin tasks have row level security',
         coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.national_admin_tasks')), false), null
  union all
  select 'structure', 'unique index national_offer_events_event_key_key exists',
         exists (select 1 from pg_index x
                 where x.indexrelid = to_regclass('public.national_offer_events_event_key_key') and x.indisunique),
         null
  union all
  select 'structure', 'admin tasks are not readable by ' || r.role_name,
         not has_table_privilege(r.role_name, 'public.national_admin_tasks', 'select'), null
  from (values ('anon'), ('authenticated')) r(role_name)
  union all
  select 'structure', 'service_role can read and write admin tasks',
         has_table_privilege('service_role', 'public.national_admin_tasks', 'select, insert, update, delete'), null
  union all
  select 'structure', r.role_name || ' cannot execute ' || f.signature,
         to_regprocedure(f.signature) is not null and not has_function_privilege(r.role_name, f.signature, 'execute'), null
  from fns f cross join (values ('anon'), ('authenticated')) r(role_name)
  union all
  select 'structure', 'service_role can execute ' || f.signature,
         to_regprocedure(f.signature) is not null and has_function_privilege('service_role', f.signature, 'execute'), null
  from fns f
  where f.signature not in ('public.national_offers_enforce_expiry()',
                            'public.national_offers_clear_lifecycle_reason()',
                            'public.national_brands_on_archive()')
  union all
  select 'structure', 'event_type accepts merchant events',
         pg_get_constraintdef((select oid from pg_constraint where conname = 'national_offer_events_event_type_check')) like '%offer_claim%',
         null
  union all
  select 'data', 'every published offer has an expiry or review deadline',
         not exists (select 1 from public.national_offers
                     where publication_status = 'published' and ends_at is null and review_due_at is null),
         (select count(*)::text from public.national_offers
          where publication_status = 'published' and ends_at is null and review_due_at is null) || ' without'
  union all
  select 'data', 'published offers past their deadline (hidden by the next cron run)', null,
         (select count(*)::text from public.national_offers
          where publication_status = 'published' and coalesce(ends_at, review_due_at) <= now())
  union all
  select 'data', 'published offers due within 48 hours', null,
         (select count(*)::text from public.national_offers
          where publication_status = 'published'
            and coalesce(ends_at, review_due_at) > now()
            and coalesce(ends_at, review_due_at) <= now() + interval '48 hours')
  union all
  select 'data', 'open admin tasks', null,
         (select count(*)::text from public.national_admin_tasks where status = 'open')
)
select section, check_name, ok, detail from checks order by section desc, check_name;
