# National offers — verified database schema

Source: live read-only schema verification supplied by the project owner on 7 December 2026.
Only facts that verification confirmed are recorded as **Verified**. Columns the application code reads
or writes, but which the verification output did not list, are recorded as **Referenced by code** and
must not be treated as confirmed definitions. No national table migration exists in this repository for
the six pre-existing tables.

## Existing tables (pre-automation)

| Table | Verified |
|---|---|
| `national_brands` | RLS enabled; no policies; no anon/authenticated grants; `id` is `text` |
| `national_offers` | RLS enabled; no policies; no anon/authenticated grants; `id` is `text`; unique index on `(brand_id, external_offer_id) where external_offer_id is not null` |
| `national_offer_destinations` | RLS enabled; no policies; no anon/authenticated grants |
| `national_offer_claims` | RLS enabled; no policies; no anon/authenticated grants; `id` is `uuid` |
| `national_admin_audit_logs` | RLS enabled; no policies; no anon/authenticated grants; `service_role` has `SELECT` and `INSERT` only (no `UPDATE`/`DELETE`) |
| `national_offer_events` | Exists. Preserved; not used by automation |

Other verified facts:

- Existing user IDs are `text`.
- `national_brands.affiliate_network` is `text` with no restrictive check constraint.
- `national_offer_claim_stats(...)` (performance RPC) is executable by `service_role`, not anon or authenticated.
- The existing storage bucket (`SUPABASE_STORAGE_BUCKET`) is **public**. It must never hold scan snapshots or evidence.
- None of `national_offer_sources`, `national_scan_runs`, `national_source_scans`, `national_offer_candidates`,
  `national_automation_settings`, `national_api_usage` existed before the automation migration.

## Referenced by code (not confirmed by verification)

| Table | Columns used by the app |
|---|---|
| `national_brands` | `name, slug, description, logo_url, website_url, affiliate_network, status, created_at, updated_at, created_by, updated_by` |
| `national_offers` | `brand_id, title, deal_label, description, terms, starts_at, ends_at, redemption_method, publication_status, offer_image_url, external_offer_id, created_by, updated_by, created_at, updated_at` |
| `national_offer_destinations` | `offer_id, destination_url, voucher_code, tracking_reference, created_by, updated_by, updated_at` |
| `national_offer_claims` | `user_id, offer_id, redemption_method, claimed_at` |
| `national_admin_audit_logs` | `actor_user_id, action, entity_type, entity_id, changed_fields, before_summary, after_summary` |

Application-level values (enforced in route code, not confirmed as database constraints):
brand `status` in `draft/active/paused/archived`; offer `publication_status` in `draft/published/paused/archived`;
`redemption_method` in `link/code/link_and_code`; `affiliate_network` in `CJ/Impact/Awin/Direct/Other`.

## Automation foundations (proposed, not yet applied)

Migration: `supabase/migrations/20261207120000_national_automation_foundations.sql`
Rollback: `supabase/scripts/20261207120000_national_automation_rollback.sql`
Verification: `supabase/scripts/20261207120000_national_automation_verify.sql`

- Six new tables, all RLS-enabled with no policies and privileges revoked from `public`, `anon`, `authenticated`.
- `national_offers` gains `origin` (`manual` default, immutable), `source_id`, `offer_key`, `last_verified_at`.
  Manual offers cannot carry automation links (check constraint).
- Bounded source evidence (≤ 20,000 characters) lives in `national_source_scans.evidence_excerpt`; no new bucket.
- Service-role-only functions: `national_start_scan_run`, `national_lease_due_sources`, `national_finish_scan_run`,
  `national_reserve_api_budget`, `national_settle_api_usage`, `national_review_candidate`.
- Audit entries for sources and settings go to the existing `national_admin_audit_logs` via the application
  (`entity_type` `national_offer_source` / `national_automation_settings`).
