-- Rollback for 20261208120000_national_candidate_approval.sql
--
-- Removes only what that migration added. The foundations migration, its tables and its data are kept.
-- Offers, destinations, candidates and audit entries created by approvals are NOT removed: they are ordinary
-- rows in foundations or pre-existing tables. Extraction tracking columns and their values are dropped.

begin;
SET LOCAL lock_timeout = '5s';

drop function if exists public.national_approve_candidate(uuid, text, uuid, text, jsonb, jsonb, boolean, text);
drop function if exists public.national_record_source_extraction(uuid, text, uuid, jsonb, text, integer, text, text, text, text, text, jsonb);
drop function if exists public.national_lease_source(uuid, text, uuid, integer);

drop trigger if exists national_offer_sources_target_change_extraction on public.national_offer_sources;
drop function if exists public.national_offer_sources_reset_extraction();

alter table public.national_source_scans
  drop constraint if exists national_source_scans_candidate_counts_check,
  drop constraint if exists national_source_scans_extraction_status_check,
  drop column if exists estimated_cost_pence,
  drop column if exists candidates_duplicate,
  drop column if exists candidates_changed,
  drop column if exists candidates_new,
  drop column if exists extraction_status;

alter table public.national_offer_sources
  drop constraint if exists national_offer_sources_extraction_status_check,
  drop constraint if exists national_offer_sources_extracted_hash_format,
  drop column if exists last_extraction_status,
  drop column if exists last_extraction_at,
  drop column if exists last_extracted_content_hash;

commit;
