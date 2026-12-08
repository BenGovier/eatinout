-- Read-only verification for 20261210120000_national_offer_lifecycle_corrected.sql.
-- Runs inside a READ ONLY transaction and ends with ROLLBACK: it cannot change data, settings or permissions.
-- Structural checks only; not a behavioral integration test. Every check row should show passed = true.
-- Existing stale published offers require real verification before enabling lifecycle monitoring.
--
-- Part 1 reads only the system catalogs, so it runs even if the migration is missing (checks then fail).
-- Part 2 reads the new columns; if the migration is not installed it stops with "column does not exist",
-- which itself means the install is incomplete.

begin transaction read only;
set local statement_timeout = '30s';

-- Part 1: structure, functions, trigger, permissions, settings ------------------------------------
with
fn as (
  select p.oid, p.proname, pg_get_function_identity_arguments(p.oid) as args,
         p.prosecdef, p.proconfig, p.prosrc, p.proacl
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname in ('national_automation_record_check',
                      'national_automation_pause_unverified',
                      'national_offers_clear_lifecycle_reason')
),
rc as (select * from fn where proname = 'national_automation_record_check'
         and args = 'p_run_id uuid, p_lease_owner text, p_source_id uuid, p_mode text, p_complete boolean, p_offer_keys text[]'),
pu as (select * from fn where proname = 'national_automation_pause_unverified' and args = 'p_limit integer'),
tf as (select * from fn where proname = 'national_offers_clear_lifecycle_reason' and args = ''),
col as (
  select column_name, data_type, is_nullable, column_default
  from information_schema.columns
  where table_schema = 'public' and table_name = 'national_offers'
    and column_name in ('lifecycle_missing_checks', 'lifecycle_paused_reason')
),
con as (
  select c.conname, pg_get_constraintdef(c.oid) as def
  from pg_constraint c
  where c.conrelid in ('public.national_offers'::regclass, 'public.national_offer_sources'::regclass)
    and c.conname in ('national_offers_lifecycle_missing_checks_check',
                      'national_offers_lifecycle_paused_reason_check',
                      'national_offer_sources_daily_monitoring_check')
),
trg as (
  select t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) as def, t.tgfoid
  from pg_trigger t
  where t.tgrelid = 'public.national_offers'::regclass
    and t.tgname = 'national_offers_clear_lifecycle_reason' and not t.tgisinternal
),
public_exec as (
  select f.proname
  from fn f, lateral aclexplode(coalesce(f.proacl, acldefault('f', (select proowner from pg_proc where oid = f.oid)))) a
  where a.grantee = 0 and a.privilege_type = 'EXECUTE'
),
settings as (
  select * from public.national_automation_settings
  where id = '00000000-0000-0000-0000-000000000001'::uuid
),
occ as (
  select proname,
         (length(lower(prosrc)) - length(replace(lower(prosrc), 'update public.national_offers', '')))
           / length('update public.national_offers') as updates,
         (length(prosrc) - length(replace(prosrc, 'o.origin = ''automation''', '')))
           / length('o.origin = ''automation''') as origin_filters
  from fn
)
select * from (
  -- Prerequisite
  select 'prerequisite' as section, 'Phase 3A expiry function present' as check_name,
         exists (select 1 from pg_proc where proname = 'national_automation_expire_offers') as passed,
         'national_automation_expire_offers must exist' as detail

  -- Columns
  union all
  select 'columns', 'lifecycle_missing_checks: integer, not null, default 0',
         exists (select 1 from col where column_name = 'lifecycle_missing_checks'
                   and data_type = 'integer' and is_nullable = 'NO' and column_default = '0'),
         coalesce((select data_type || ', nullable=' || is_nullable || ', default=' || coalesce(column_default, 'none')
                   from col where column_name = 'lifecycle_missing_checks'), 'missing')
  union all
  select 'columns', 'lifecycle_paused_reason: text, nullable',
         exists (select 1 from col where column_name = 'lifecycle_paused_reason'
                   and data_type = 'text' and is_nullable = 'YES'),
         coalesce((select data_type || ', nullable=' || is_nullable
                   from col where column_name = 'lifecycle_paused_reason'), 'missing')

  union all
  select 'columns', 'last_lifecycle_run_id: nullable uuid',
         exists (select 1 from information_schema.columns where table_schema = 'public'
                 and table_name = 'national_offer_sources' and column_name = 'last_lifecycle_run_id'
                 and data_type = 'uuid' and is_nullable = 'YES'), 'source-level run marker'
  union all
  select 'constraints', 'auto-publication requires lifecycle AND scheduled-scanning flags',
         exists (select 1 from pg_constraint c where c.conrelid = 'public.national_automation_settings'::regclass
                 and c.conname = 'national_automation_settings_lifecycle_publication_check'
                 and pg_get_constraintdef(c.oid) ilike '%NOT auto_publication_enabled%'
                 and pg_get_constraintdef(c.oid) ilike '%auto_expiry_enabled AND scheduled_scanning_enabled%'),
         'does not establish successful cron execution'

  -- Constraints
  union all
  select 'constraints', 'missing-checks counter cannot be negative',
         exists (select 1 from con where conname = 'national_offers_lifecycle_missing_checks_check'
                   and def ilike '%lifecycle_missing_checks >= 0%'),
         coalesce((select def from con where conname = 'national_offers_lifecycle_missing_checks_check'), 'missing')
  union all
  select 'constraints', 'pause reason allowed only on automation offers (manual protection)',
         exists (select 1 from con where conname = 'national_offers_lifecycle_paused_reason_check'
                   and def ilike '%origin = ''automation''%'
                   and def ilike '%withdrawn%' and def ilike '%unverified%'),
         coalesce((select def from con where conname = 'national_offers_lifecycle_paused_reason_check'), 'missing')
  union all
  select 'constraints', 'sources scanned at least daily',
         exists (select 1 from con where conname = 'national_offer_sources_daily_monitoring_check'
                   and def ilike '%scan_frequency_hours <= 24%'),
         coalesce((select def from con where conname = 'national_offer_sources_daily_monitoring_check'), 'missing')

  -- Functions
  union all
  select 'functions', 'national_automation_record_check exists with expected signature',
         exists (select 1 from rc),
         coalesce((select string_agg(args, ' | ') from fn where proname = 'national_automation_record_check'), 'missing')
  union all
  select 'functions', 'national_automation_pause_unverified exists with expected signature',
         exists (select 1 from pu),
         coalesce((select string_agg(args, ' | ') from fn where proname = 'national_automation_pause_unverified'), 'missing')
  union all
  select 'functions', 'national_offers_clear_lifecycle_reason trigger function exists',
         exists (select 1 from tf), case when exists (select 1 from tf) then 'present' else 'missing' end
  union all
  select 'functions', 'no lifecycle function is SECURITY DEFINER',
         (select count(*) from fn) = 3 and not exists (select 1 from fn where prosecdef),
         coalesce((select string_agg(proname, ', ') from fn where prosecdef), 'none are security definer')
  union all
  select 'functions', 'all lifecycle functions pin search_path = public, pg_temp',
         (select count(*) from fn) = 3
           and not exists (select 1 from fn where not ('search_path=public, pg_temp' = any (coalesce(proconfig, '{}')))),
         coalesce((select string_agg(proname || '=' || coalesce(array_to_string(proconfig, ';'), 'unset'), ', ') from fn), 'missing')
  union all
  select 'functions', 'both lifecycle functions check auto_expiry_enabled before acting',
         (select count(*) from fn where proname in ('national_automation_record_check', 'national_automation_pause_unverified')
            and prosrc ilike '%auto_expiry_enabled%' and prosrc ilike '%if not coalesce(v_enabled, false) then%') = 2,
         'expects a "return when monitoring is off" guard in each function'
  union all
  select 'functions', 'record_check only acts for the run holding the source lease',
         exists (select 1 from rc where prosrc ilike '%lease_owner = p_lease_owner%' and prosrc ilike '%s.lease_run_id = p_run_id%'),
         'lease ownership guard'
  union all
  select 'functions', 'record_check never counts absence on an incomplete check',
         exists (select 1 from rc where prosrc ilike '%if not coalesce(p_complete, false) then%'),
         'incomplete-check guard'

  union all
  select 'functions', 'record_check locks run and source and uses run marker',
         exists (select 1 from rc where prosrc ilike '%for update%'
                 and prosrc ilike '%v_source.last_lifecycle_run_id is not distinct from p_run_id%'
                 and prosrc ilike '%set last_lifecycle_run_id = p_run_id%'), 'static code check only'
  union all
  select 'functions', 'unchanged checks return without verification or withdrawal',
         exists (select 1 from rc where prosrc ilike '%if p_mode = ''unchanged'' then%return;%end if;%'),
         'fresh extraction required for monitored sources'
  union all
  select 'settings', 'scheduled scanning is OFF (expected straight after install)',
         coalesce((select not scheduled_scanning_enabled from settings), false), 'must remain off during installation'
  union all
  select 'functions', 'existing apply_offer retains conservative paused-offer guard',
         exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                 where n.nspname = 'public' and p.proname = 'national_automation_apply_offer'
                 and p.prosrc ilike '%if v_target.publication_status = ''paused'' then%'
                 and p.prosrc ilike '%offer_paused_requires_review%'), 'static check; no automatic resume approved'

  -- Manual offer protection in function bodies
  union all
  select 'manual protection', 'every offer update in ' || proname || ' is filtered to origin = automation',
         origin_filters >= updates and updates > 0,
         updates || ' update(s), ' || origin_filters || ' automation filter(s)'
  from occ where proname in ('national_automation_record_check', 'national_automation_pause_unverified')

  -- Trigger
  union all
  select 'trigger', 'clear-lifecycle-reason trigger: BEFORE UPDATE OF publication_status, enabled',
         exists (select 1 from trg where tgenabled = 'O'
                   and def ilike '%BEFORE UPDATE OF publication_status ON public.national_offers%'
                   and def ilike '%FOR EACH ROW%'
                   and tgfoid = (select oid from tf)),
         coalesce((select def || ' [enabled=' || tgenabled || ']' from trg), 'missing')

  -- Permissions
  union all
  select 'permissions', 'service_role can execute record_check',
         coalesce((select has_function_privilege('service_role', oid, 'EXECUTE') from rc), false), 'expected: yes'
  union all
  select 'permissions', 'service_role can execute pause_unverified',
         coalesce((select has_function_privilege('service_role', oid, 'EXECUTE') from pu), false), 'expected: yes'
  union all
  select 'permissions', 'anon cannot execute any lifecycle function',
         (select count(*) from fn) = 3 and not exists (select 1 from fn where has_function_privilege('anon', oid, 'EXECUTE')),
         coalesce((select string_agg(proname, ', ') from fn where has_function_privilege('anon', oid, 'EXECUTE')), 'none')
  union all
  select 'permissions', 'authenticated cannot execute any lifecycle function',
         (select count(*) from fn) = 3 and not exists (select 1 from fn where has_function_privilege('authenticated', oid, 'EXECUTE')),
         coalesce((select string_agg(proname, ', ') from fn where has_function_privilege('authenticated', oid, 'EXECUTE')), 'none')
  union all
  select 'permissions', 'no PUBLIC execute grant on any lifecycle function',
         (select count(*) from fn) = 3 and not exists (select 1 from public_exec),
         coalesce((select string_agg(proname, ', ') from public_exec), 'none')
  union all
  select 'permissions', 'service_role cannot call the trigger function directly',
         coalesce((select not has_function_privilege('service_role', oid, 'EXECUTE') from tf), false), 'expected: no'

  -- Settings
  union all
  select 'settings', 'automation settings row exists',
         exists (select 1 from settings), (select count(*) from settings) || ' row(s)'
  union all
  select 'settings', 'automatic publication is OFF (expected straight after install)',
         coalesce((select not auto_publication_enabled from settings), false),
         'auto_publication_enabled = ' || coalesce((select auto_publication_enabled::text from settings), 'n/a')
  union all
  select 'settings', 'lifecycle monitoring is OFF (expected straight after install)',
         coalesce((select not auto_expiry_enabled from settings), false),
         'auto_expiry_enabled = ' || coalesce((select auto_expiry_enabled::text from settings), 'n/a')

  -- Sources
  union all
  select 'sources', 'no source scans less often than every 24 hours',
         not exists (select 1 from public.national_offer_sources where scan_frequency_hours > 24),
         (select count(*) from public.national_offer_sources where scan_frequency_hours > 24) || ' source(s) above 24h'
) checks
order by section, check_name;

-- Part 2: data checks on the new columns ----------------------------------------------------------
select * from (
  select 'manual protection' as section, 'no manual offer has a lifecycle pause reason' as check_name,
         not exists (select 1 from public.national_offers where origin <> 'automation' and lifecycle_paused_reason is not null) as passed,
         (select count(*) from public.national_offers where origin <> 'automation' and lifecycle_paused_reason is not null)
           || ' manual offer(s) with a reason' as detail
  union all
  select 'manual protection', 'no manual offer has a missing-checks count',
         not exists (select 1 from public.national_offers where origin <> 'automation' and lifecycle_missing_checks <> 0),
         (select count(*) from public.national_offers where origin <> 'automation' and lifecycle_missing_checks <> 0)
           || ' manual offer(s) with a count'
  union all
  select 'manual protection', 'no lifecycle audit entry refers to a manual offer',
         not exists (
           select 1 from public.national_admin_audit_logs l
           join public.national_offers o on o.id::text = l.entity_id
           where l.action in ('automation.offer_withdrawn', 'automation.offer_unverified') and o.origin <> 'automation'),
         'joins lifecycle audit entries to offers'
  union all
  select 'data', 'every lifecycle-paused offer is actually paused',
         not exists (select 1 from public.national_offers
                     where lifecycle_paused_reason is not null and publication_status = 'published'),
         (select count(*) from public.national_offers
          where lifecycle_paused_reason is not null and publication_status = 'published') || ' published with a reason'
) checks
order by section, check_name;

-- Part 3: informational summary (no pass/fail) ----------------------------------------------------
select origin, publication_status,
       count(*) as offers,
       count(*) filter (where lifecycle_paused_reason = 'withdrawn') as paused_withdrawn,
       count(*) filter (where lifecycle_paused_reason = 'unverified') as paused_unverified,
       count(*) filter (where lifecycle_missing_checks > 0) as with_missing_checks,
       count(*) filter (where origin = 'automation' and publication_status = 'published'
                        and (last_verified_at is null or last_verified_at <= now() - interval '72 hours')) as requires_pre_enable_verification,
       min(last_verified_at) as oldest_verified,
       max(last_verified_at) as newest_verified
from public.national_offers
group by origin, publication_status
order by origin, publication_status;

rollback;
