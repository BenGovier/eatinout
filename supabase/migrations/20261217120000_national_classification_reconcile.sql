-- Incremental amendment to 20261216120000_national_offer_classification.sql (already installed). No taxonomy changes:
-- the installed 28 categories are untouched.
--   1. national_complete_offer_classification refuses a result with zero valid tags. It returns 'no_valid_tags',
--      changes nothing and leaves the row pending, so the worker records a failed attempt (retries, then Needs attention).
--   2. national_reconcile_classification_queue queues any non-archived offer that has no queue row. The cron worker
--      calls it at the start of every run. Idempotent and bounded per call.

create or replace function public.national_complete_offer_classification(
  p_offer_id text,
  p_lease_owner text,
  p_tag_ids text[],
  p_input_hash text,
  p_classifier_version text
)
returns text
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_row public.national_offer_classifications%rowtype;
  v_valid integer;
begin
  select * into v_row from public.national_offer_classifications c where c.offer_id = p_offer_id for update;
  if not found then return 'not_found'; end if;
  if v_row.admin_locked then return 'admin_locked'; end if;
  if v_row.lease_owner is distinct from p_lease_owner or v_row.lease_expires_at <= now() or v_row.status <> 'pending' then
    return 'lease_lost';
  end if;

  -- Zero valid tags is never a success. Nothing changes; the worker records a failed attempt.
  select count(*)::integer into v_valid from public.tags t
  where t.id::text = any (coalesce(p_tag_ids, '{}')) and t.taxonomy_key is not null;
  if v_valid = 0 then return 'no_valid_tags'; end if;

  delete from public.national_offer_tags t where t.offer_id = p_offer_id and t.source = 'ai';
  insert into public.national_offer_tags (offer_id, tag_id, source)
  select p_offer_id, t.id, 'ai' from public.tags t
  where t.id::text = any (coalesce(p_tag_ids, '{}')) and t.taxonomy_key is not null
  on conflict (offer_id, tag_id) do nothing;

  update public.national_offer_classifications c
  set status = 'classified', attempts = 0, last_error_code = null, classified_hash = p_input_hash,
      classifier_version = p_classifier_version, classified_at = now(),
      lease_owner = null, lease_expires_at = null, updated_at = now()
  where c.offer_id = p_offer_id;

  update public.national_admin_tasks t
  set status = 'resolved', resolved_at = now(), resolved_by = 'automation', updated_at = now()
  where t.kind = 'classification_review' and t.offer_id = p_offer_id and t.status = 'open';
  return 'classified';
end;
$$;

/** Queues non-archived offers that have no queue row (for example a swallowed trigger error). Idempotent. */
create or replace function public.national_reconcile_classification_queue(p_limit integer)
returns integer
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_new integer;
begin
  insert into public.national_offer_classifications (offer_id)
  select o.id from public.national_offers o
  where coalesce(o.publication_status, 'draft') <> 'archived'
    and not exists (select 1 from public.national_offer_classifications c where c.offer_id = o.id)
  order by o.id
  limit least(greatest(coalesce(p_limit, 1), 1), 1000)
  on conflict (offer_id) do nothing;
  get diagnostics v_new = row_count;
  return v_new;
end;
$$;

revoke all on function public.national_complete_offer_classification(text, text, text[], text, text) from public, anon, authenticated;
grant execute on function public.national_complete_offer_classification(text, text, text[], text, text) to service_role;
revoke all on function public.national_reconcile_classification_queue(integer) from public, anon, authenticated;
grant execute on function public.national_reconcile_classification_queue(integer) to service_role;
