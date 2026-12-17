-- Sharing & organic growth analytics.
--   * national_offer_events gains two event types: 'offer_share' (a share attempt from the share buttons) and
--     'shared_visit' (an incoming human visit from a shared link).
--   * One nullable column, share_channel: the channel of a share or shared visit, or the attributed share channel on
--     registration_started / registration_completed / offer_claim events.
--   * The event type and attribution checks are supersets of the current ones, so every existing row still passes.
-- No new tables. No change to users, national_offer_claims, RLS or grants. No personal data is stored.

begin;

do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'national_offer_events'
                   and column_name = 'event_key') then
    raise exception 'Apply 20261215120000_national_merchant_management.sql first';
  end if;
end $$;

alter table public.national_offer_events
  add column if not exists share_channel text;

alter table public.national_offer_events
  drop constraint if exists national_offer_events_share_channel_check;
alter table public.national_offer_events
  add constraint national_offer_events_share_channel_check
  check (share_channel is null or share_channel = any (array['whatsapp', 'native', 'copy']));

alter table public.national_offer_events
  drop constraint if exists national_offer_events_event_type_check;
alter table public.national_offer_events
  add constraint national_offer_events_event_type_check
  check (event_type = any (array['free_signup', 'deal_click', 'trial_started', 'paid_conversion',
                                 'merchant_view', 'offer_click', 'registration_started',
                                 'registration_completed', 'offer_claim',
                                 'offer_share', 'shared_visit']));

alter table public.national_offer_events
  drop constraint if exists national_offer_events_attribution_check;
alter table public.national_offer_events
  add constraint national_offer_events_attribution_check
  check (case event_type
           when 'merchant_view' then brand_id is not null
           when 'offer_click'   then brand_id is not null and offer_id is not null
           when 'offer_claim'   then brand_id is not null and offer_id is not null
           when 'offer_share'   then brand_id is not null and offer_id is not null and share_channel is not null
           when 'shared_visit'  then brand_id is not null and offer_id is not null and share_channel is not null
           else true
         end);

-- Admin date-range reports and the 30-day attribution lookups.
create index if not exists national_offer_events_type_occurred_idx
  on public.national_offer_events (event_type, occurred_at desc);

create index if not exists national_offer_events_share_idx
  on public.national_offer_events (share_channel, event_type, occurred_at desc)
  where share_channel is not null;

commit;
