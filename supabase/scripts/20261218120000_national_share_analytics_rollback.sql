-- Rollback for 20261218120000_national_share_analytics.sql. Non-destructive: no rows are deleted.
-- The previous checks are re-added NOT VALID so any share rows already recorded are kept but no new ones are accepted.
-- share_channel is kept (nullable, unused) so recorded share data is not lost. Deploy application code without the
-- sharing analytics first: the app only writes these event types after the migration is applied.

begin;

drop index if exists public.national_offer_events_share_idx;
drop index if exists public.national_offer_events_type_occurred_idx;

alter table public.national_offer_events drop constraint if exists national_offer_events_attribution_check;
alter table public.national_offer_events
  add constraint national_offer_events_attribution_check
  check (case event_type
           when 'merchant_view' then brand_id is not null
           when 'offer_click'   then brand_id is not null and offer_id is not null
           when 'offer_claim'   then brand_id is not null and offer_id is not null
           else true
         end) not valid;

alter table public.national_offer_events drop constraint if exists national_offer_events_event_type_check;
alter table public.national_offer_events
  add constraint national_offer_events_event_type_check
  check (event_type = any (array['free_signup', 'deal_click', 'trial_started', 'paid_conversion',
                                 'merchant_view', 'offer_click', 'registration_started',
                                 'registration_completed', 'offer_claim'])) not valid;

alter table public.national_offer_events drop constraint if exists national_offer_events_share_channel_check;

commit;
