-- SELECT-only verification for 20261214120000_national_image_transcriptions.sql. Makes no changes.

-- 1. Table exists with the expected columns (expect 7 rows).
select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'national_image_transcriptions'
order by ordinal_position;

-- 2. Constraints present (expect primary key plus the three checks).
select conname, contype
from pg_constraint
where conrelid = 'public.national_image_transcriptions'::regclass
order by conname;

-- 3. Row level security enabled (expect relrowsecurity = true) and no policies (expect 0).
select relrowsecurity from pg_class where oid = 'public.national_image_transcriptions'::regclass;
select count(*) as policy_count from pg_policies
where schemaname = 'public' and tablename = 'national_image_transcriptions';

-- 4. No privileges for anon or authenticated (expect 0 rows).
select grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'national_image_transcriptions'
  and grantee in ('anon', 'authenticated');

-- 5. Cache contents summary (no image text is returned).
select model, prompt_version, count(*) as rows, count(*) filter (where readable) as readable_rows,
       min(created_at) as first_cached, max(created_at) as last_cached
from public.national_image_transcriptions
group by model, prompt_version
order by last_cached desc;
