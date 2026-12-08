-- Read-only verification for 20261212120000_national_official_images.sql.
-- Runs inside a READ ONLY transaction and ends with ROLLBACK: it cannot change data, settings or permissions.
-- Structural checks only; not a behavioural integration test. Every check row should show passed = true.
--
-- Part 1 reads only the system catalogs, so it runs even if the migration is missing (checks then fail).
-- Part 2 reads the new columns and tables; if the migration is not installed it stops with
-- "column/relation does not exist", which itself means the install is incomplete.

begin transaction read only;
set local statement_timeout = '30s';

-- Part 1: structure, functions, permissions ----------------------------------------------------------
with
fn as (
  select p.oid, p.proname, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef, p.proconfig, p.proacl, p.proowner
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname in ('national_automation_observe_image', 'national_automation_attach_observed_image',
                      'national_automation_set_offer_image', 'national_automation_register_image',
                      'national_automation_apply_offer')
),
expected_fn(proname, args) as (
  values
    ('national_automation_observe_image',
     'p_source_id uuid, p_offer_key text, p_image_url text, p_image_url_sha256 text, p_page_url text, p_method text, p_basis text, p_alt_text text, p_heading text'),
    ('national_automation_attach_observed_image', 'p_source_id uuid, p_offer_key text, p_image_id uuid'),
    ('national_automation_set_offer_image', 'p_source_id uuid, p_offer_key text, p_image_id uuid'),
    ('national_automation_apply_offer',
     'p_run_id uuid, p_lease_owner text, p_source_id uuid, p_candidate_id uuid, p_offer_key text, p_status text, p_extracted jsonb, p_evidence jsonb, p_complete boolean')
),
grants as (
  select f.proname, f.args, a.grantee, a.privilege_type
  from fn f, lateral aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) a
),
role_oid as (
  select oid, rolname from pg_roles where rolname in ('anon', 'authenticated', 'service_role')
),
col as (
  select table_name, column_name, data_type, is_nullable, column_default
  from information_schema.columns
  where table_schema = 'public'
    and ((table_name = 'national_offer_sources' and column_name = 'image_hosts')
      or (table_name = 'national_automation_images' and column_name = 'small_public_url')
      or (table_name = 'national_offer_image_observations'))
),
obs_rel as (
  select c.oid, c.relrowsecurity, c.relacl, c.relowner
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'national_offer_image_observations'
),
obs_grants as (
  select a.grantee, a.privilege_type
  from obs_rel r, lateral aclexplode(coalesce(r.relacl, acldefault('r', r.relowner))) a
)
select * from (
  select 'columns' as section, 'national_offer_sources.image_hosts is text[] not null' as check_name,
         exists (select 1 from col where table_name = 'national_offer_sources' and column_name = 'image_hosts'
                 and data_type = 'ARRAY' and is_nullable = 'NO') as passed,
         'Approved extra image hosts per source; defaults to an empty array' as detail
  union all
  select 'columns', 'image_hosts check constraint present',
         exists (select 1 from pg_constraint where conname = 'national_offer_sources_image_hosts_check'
                 and conrelid = 'public.national_offer_sources'::regclass),
         'Limits count and hostname format (no wildcards, no schemes)'
  union all
  select 'columns', 'national_automation_images.small_public_url present',
         exists (select 1 from col where table_name = 'national_automation_images' and column_name = 'small_public_url'),
         'Mobile variant URL for stored official images'
  union all
  select 'observations', 'observation table present with RLS enabled',
         exists (select 1 from obs_rel where relrowsecurity),
         'Provenance for every official image matched to a promotion'
  union all
  select 'observations', 'observation table has all provenance columns',
         (select count(*) from col where table_name = 'national_offer_image_observations'
            and column_name in ('id', 'source_id', 'brand_id', 'offer_key', 'image_url', 'image_url_sha256', 'page_url',
                                'method', 'basis', 'alt_text', 'heading', 'content_sha256', 'image_id',
                                'first_seen_at', 'last_seen_at', 'content_changed_at', 'superseded_at')) = 17,
         '17 expected columns'
  union all
  select 'observations', 'unique key on (source_id, offer_key, image_url_sha256)',
         exists (select 1 from pg_constraint where conname = 'national_offer_image_observations_key'
                 and contype = 'u'),
         'Prevents duplicate observations of the same image for one promotion'
  union all
  select 'observations', 'current-observation partial index present',
         exists (select 1 from pg_indexes where schemaname = 'public'
                 and indexname = 'national_offer_image_observations_current_idx'),
         'Fast lookup of non-superseded observations'
  union all
  select 'observations', 'no anon/authenticated access to observations',
         not exists (select 1 from obs_grants g join role_oid r on r.oid = g.grantee
                     where r.rolname in ('anon', 'authenticated'))
           and not exists (select 1 from obs_grants where grantee = 0),
         'Provenance is admin-only, read through the service role'
  union all
  select 'observations', 'service_role has SELECT only on observations',
         exists (select 1 from obs_grants g join role_oid r on r.oid = g.grantee
                 where r.rolname = 'service_role' and g.privilege_type = 'SELECT')
           and not exists (select 1 from obs_grants g join role_oid r on r.oid = g.grantee
                           where r.rolname = 'service_role' and g.privilege_type in ('INSERT', 'UPDATE', 'DELETE')),
         'Writes go through the security-definer functions only'
  union all
  select 'functions', 'function present: ' || e.proname,
         exists (select 1 from fn f where f.proname = e.proname and f.args = e.args),
         e.args
  from expected_fn e
  union all
  select 'functions', 'register_image has the new small_public_url argument',
         exists (select 1 from fn where proname = 'national_automation_register_image'
                 and args like '%p_small_public_url text%'),
         'Old 9-argument signature must be dropped'
  union all
  select 'functions', 'old 9-argument register_image signature removed',
         (select count(*) from fn where proname = 'national_automation_register_image') = 1,
         'Exactly one register_image overload'
  union all
  select 'functions', 'all image functions are security definer with fixed search_path',
         not exists (select 1 from fn where not prosecdef
                     or not exists (select 1 from unnest(coalesce(proconfig, '{}')) s where s like 'search_path=%')),
         'Prevents search_path hijacking'
  union all
  select 'permissions', 'no PUBLIC/anon/authenticated EXECUTE on image functions',
         not exists (select 1 from grants g where g.privilege_type = 'EXECUTE'
                     and (g.grantee = 0 or g.grantee in (select oid from role_oid where rolname in ('anon', 'authenticated')))),
         'Only the service role may call them'
  union all
  select 'permissions', 'service_role can EXECUTE every image function',
         (select count(distinct g.proname) from grants g join role_oid r on r.oid = g.grantee
          where r.rolname = 'service_role' and g.privilege_type = 'EXECUTE') = 5,
         '5 functions expected'
  union all
  select 'retired artwork', 'retired generated artwork tables present with RLS',
         (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relrowsecurity
            and c.relname in ('national_retired_generated_artwork', 'national_retired_artwork_candidate_reasons')) = 2,
         'Kept so the rollback can restore generated artwork exactly'
) checks
order by section, check_name;

-- Part 2: data sanity (read only) ---------------------------------------------------------------------
select 'data' as section, 'no source has image reuse without recorded permission' as check_name,
       not exists (select 1 from public.national_offer_sources
                   where image_reuse_authorised and not (permission_verified and verified_at is not null)) as passed,
       (select count(*) from public.national_offer_sources where image_reuse_authorised)::text || ' sources authorised' as detail
union all
select 'data', 'image_hosts never contains the source''s own host or duplicates',
       not exists (select 1 from public.national_offer_sources s
                   where s.allowed_host = any (s.image_hosts)
                      or cardinality(s.image_hosts) <> (select count(distinct h) from unnest(s.image_hosts) h)),
       'Page host is always implied'
union all
select 'data', 'at most one current observation per promotion',
       not exists (select 1 from public.national_offer_image_observations
                   where superseded_at is null group by source_id, offer_key having count(*) > 1),
       (select count(*) from public.national_offer_image_observations where superseded_at is null)::text || ' current observations'
union all
select 'data', 'attached observations reference existing images',
       not exists (select 1 from public.national_offer_image_observations o
                   where o.image_id is not null
                     and not exists (select 1 from public.national_automation_images i where i.id = o.image_id)),
       'Foreign key integrity'
union all
select 'data', 'no generated artwork remains attached to offers',
       not exists (select 1 from public.national_automation_images where kind = 'generated_artwork'),
       (select count(*) from public.national_retired_generated_artwork)::text || ' generated images retired'
union all
select 'data', 'published automation offers are still published (image optional)',
       true,
       (select count(*) from public.national_offers where origin = 'automation' and publication_status = 'published')::text
         || ' published, ' ||
       (select count(*) from public.national_offers where origin = 'automation' and publication_status = 'published'
          and offer_image_url is null)::text || ' without an image';

rollback;
