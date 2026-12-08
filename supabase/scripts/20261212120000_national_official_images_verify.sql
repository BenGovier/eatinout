-- Verification for 20261212120000_national_official_images.sql. Read-only; returns one result table.
-- Every row has ok = true when the migration is installed correctly. Data checks return ok = null with a detail when
-- the objects they read are missing (the structure rows above them explain why).

create or replace function pg_temp.verify_count(p_query text)
returns bigint
language plpgsql
as $$
declare
  v_n bigint;
begin
  execute p_query into v_n;
  return v_n;
exception when others then
  return null;
end;
$$;

with fn(signature) as (
  values
    ('public.national_image_url_host(text)'),
    ('public.national_automation_official_image_allowed(uuid, text, uuid)'),
    ('public.national_offer_sources_withdraw_images()'),
    ('public.national_automation_register_image(text, text, text, text, text, text, integer, integer, integer, text)'),
    ('public.national_automation_apply_offer(uuid, text, uuid, uuid, text, text, jsonb, jsonb, boolean)'),
    ('public.national_automation_observe_image(uuid, text, text, text, text, text, text, text, text)'),
    ('public.national_automation_attach_observed_image(uuid, text, uuid)'),
    ('public.national_automation_set_offer_image(uuid, text, uuid)')
),
fn_resolved as (
  select f.signature, to_regprocedure(f.signature) as oid from fn f
),
fn_detail as (
  select r.signature, r.oid, p.prosecdef, p.proconfig
  from fn_resolved r left join pg_proc p on p.oid = r.oid
),
checks(section, check_name, ok, detail) as (
  -- Structure -----------------------------------------------------------------------------------------
  select 'structure', 'column national_offer_sources.image_hosts exists',
         exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'national_offer_sources' and column_name = 'image_hosts'),
         null::text
  union all
  select 'structure', 'column national_automation_images.small_public_url exists',
         exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'national_automation_images' and column_name = 'small_public_url'),
         null
  union all
  select 'structure', 'table national_offer_image_observations exists',
         to_regclass('public.national_offer_image_observations') is not null, null
  union all
  select 'structure', 'row level security enabled on national_offer_image_observations',
         coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.national_offer_image_observations')), false),
         null
  union all
  select 'structure', 'generated artwork retirement tables are absent',
         to_regclass('public.national_retired_generated_artwork') is null
           and to_regclass('public.national_retired_artwork_candidate_reasons') is null,
         null
  union all
  select 'structure', 'withdrawal trigger on national_offer_sources is enabled',
         exists (select 1 from pg_trigger t
                 where t.tgrelid = 'public.national_offer_sources'::regclass
                   and t.tgname = 'national_offer_sources_withdraw_images' and t.tgenabled <> 'D'),
         null

  -- Functions ----------------------------------------------------------------------------------------
  union all
  select 'functions', 'exists: ' || d.signature, d.oid is not null, null from fn_detail d
  union all
  select 'functions', 'security invoker: ' || d.signature, d.oid is not null and not d.prosecdef,
         case when d.oid is null then 'function missing' end
  from fn_detail d
  union all
  select 'functions', 'search_path pinned: ' || d.signature,
         d.oid is not null and 'search_path=public, pg_temp' = any (coalesce(d.proconfig, '{}'::text[])),
         case when d.oid is null then 'function missing' else array_to_string(d.proconfig, '; ') end
  from fn_detail d
  union all
  select 'functions', 'register_image accepts generated artwork',
         d.oid is not null and pg_get_functiondef(d.oid) not like '%only authorised source images can be registered%',
         null
  from fn_detail d where d.signature like 'public.national_automation_register_image(%'
  union all
  select 'functions', 'apply_offer no longer blocks on image_missing or image_not_approved',
         d.oid is not null and pg_get_functiondef(d.oid) not like '%image_missing%'
           and pg_get_functiondef(d.oid) not like '%image_not_approved%',
         null
  from fn_detail d where d.signature like 'public.national_automation_apply_offer(%'
  union all
  select 'functions', 'apply_offer and set_offer_image use the shared authorisation rule',
         d.oid is not null and pg_get_functiondef(d.oid) like '%national_automation_official_image_allowed%',
         d.signature
  from fn_detail d
  where d.signature like 'public.national_automation_apply_offer(%'
     or d.signature like 'public.national_automation_set_offer_image(%'

  -- Access control -----------------------------------------------------------------------------------
  union all
  select 'access', 'no execute for anon/authenticated/public: ' || d.signature,
         d.oid is not null
           and not has_function_privilege('anon', d.oid, 'EXECUTE')
           and not has_function_privilege('authenticated', d.oid, 'EXECUTE')
           and not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                           where p.oid = d.oid and a.grantee = 0 and a.privilege_type = 'EXECUTE'),
         case when d.oid is null then 'function missing' end
  from fn_detail d
  union all
  select 'access', 'service_role can execute: ' || d.signature,
         d.oid is not null and has_function_privilege('service_role', d.oid, 'EXECUTE'),
         case when d.oid is null then 'function missing' end
  from fn_detail d where d.signature not like 'public.national_offer_sources_withdraw_images()'
  union all
  select 'access', 'service_role has select, insert, update on observations and no delete',
         to_regclass('public.national_offer_image_observations') is not null
           and has_table_privilege('service_role', 'public.national_offer_image_observations', 'SELECT')
           and has_table_privilege('service_role', 'public.national_offer_image_observations', 'INSERT')
           and has_table_privilege('service_role', 'public.national_offer_image_observations', 'UPDATE')
           and not has_table_privilege('service_role', 'public.national_offer_image_observations', 'DELETE'),
         null
  union all
  select 'access', 'anon and authenticated have no access to observations',
         to_regclass('public.national_offer_image_observations') is not null
           and not has_table_privilege('anon', 'public.national_offer_image_observations', 'SELECT')
           and not has_table_privilege('authenticated', 'public.national_offer_image_observations', 'SELECT'),
         null
)
select c.section, c.check_name, c.ok, c.detail from checks c

-- Data: each returns the number of violating rows in detail; ok = null when the check could not run. ----------------
union all
select 'data', d.check_name, case when d.n is null then null else d.n = 0 end,
       case when d.n is null then 'could not run (objects missing)' else d.n || ' violating rows' end
from (
  select 'image_hosts are lower-case hostnames without scheme or path' as check_name,
         pg_temp.verify_count($q$
           select count(*) from public.national_offer_sources s, unnest(coalesce(s.image_hosts, '{}'::text[])) h
           where h <> lower(h) or h ~ '[/:@ ]' or h = '' $q$) as n
  union all
  select 'automation offers show official images only while allowed',
         pg_temp.verify_count($q$
           select count(*) from public.national_offers o
           join public.national_automation_images i
             on i.brand_id = o.brand_id and i.public_url = o.offer_image_url and i.kind = 'authorised_source'
           where o.origin = 'automation' and o.publication_status <> 'archived'
             and not public.national_automation_official_image_allowed(o.source_id, o.offer_key, i.id) $q$)
  union all
  select 'at most one current observation per source and promotion',
         pg_temp.verify_count($q$
           select count(*) from (
             select 1 from public.national_offer_image_observations
             where superseded_at is null group by source_id, offer_key having count(*) > 1) x $q$)
  union all
  select 'observation brand matches its source',
         pg_temp.verify_count($q$
           select count(*) from public.national_offer_image_observations ob
           join public.national_offer_sources s on s.id = ob.source_id
           where ob.brand_id <> s.brand_id $q$)
  union all
  select 'attached observation images are authorised source images of the same brand',
         pg_temp.verify_count($q$
           select count(*) from public.national_offer_image_observations ob
           join public.national_automation_images i on i.id = ob.image_id
           where i.kind <> 'authorised_source' or i.brand_id <> ob.brand_id $q$)
) d
order by 1, 2;
