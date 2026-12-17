-- Verifies 20261218120000_national_share_analytics.sql. Read-only. Every row should report ok = true.

with checks as (
  select 'share_channel column exists (text, nullable)' as check_name,
         exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'national_offer_events'
                   and column_name = 'share_channel' and data_type = 'text' and is_nullable = 'YES') as ok
  union all
  select 'share_channel check allows only whatsapp, native, copy',
         exists (select 1 from pg_constraint
                 where conrelid = 'public.national_offer_events'::regclass
                   and conname = 'national_offer_events_share_channel_check' and convalidated
                   and pg_get_constraintdef(oid) like '%whatsapp%native%copy%')
  union all
  select 'event type check includes offer_share and shared_visit',
         exists (select 1 from pg_constraint
                 where conrelid = 'public.national_offer_events'::regclass
                   and conname = 'national_offer_events_event_type_check' and convalidated
                   and pg_get_constraintdef(oid) like '%offer_share%'
                   and pg_get_constraintdef(oid) like '%shared_visit%'
                   and pg_get_constraintdef(oid) like '%registration_completed%')
  union all
  select 'attribution check requires brand, offer and channel on share events',
         exists (select 1 from pg_constraint
                 where conrelid = 'public.national_offer_events'::regclass
                   and conname = 'national_offer_events_attribution_check' and convalidated
                   and pg_get_constraintdef(oid) like '%offer_share%share_channel IS NOT NULL%'
                   and pg_get_constraintdef(oid) like '%shared_visit%share_channel IS NOT NULL%')
  union all
  select 'index national_offer_events_type_occurred_idx exists',
         to_regclass('public.national_offer_events_type_occurred_idx') is not null
  union all
  select 'index national_offer_events_share_idx exists',
         to_regclass('public.national_offer_events_share_idx') is not null
  union all
  select 'unique event_key index still exists',
         to_regclass('public.national_offer_events_event_key_key') is not null
  union all
  select 'RLS still enabled on national_offer_events',
         (select relrowsecurity from pg_class where oid = 'public.national_offer_events'::regclass)
  union all
  select 'no insert/update/delete grants to anon or authenticated',
         not exists (select 1 from information_schema.role_table_grants
                     where table_schema = 'public' and table_name = 'national_offer_events'
                       and grantee in ('anon', 'authenticated')
                       and privilege_type in ('INSERT', 'UPDATE', 'DELETE'))
  union all
  select 'every existing row satisfies the share_channel rule',
         not exists (select 1 from public.national_offer_events
                     where event_type in ('offer_share', 'shared_visit')
                       and (share_channel is null or brand_id is null or offer_id is null))
)
select check_name, ok from checks;

-- Summary of recorded sharing events (expected to be empty immediately after applying).
select event_type, share_channel, count(*) as events
from public.national_offer_events
where share_channel is not null
group by 1, 2
order by 1, 2;
