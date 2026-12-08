-- Manual approval: optional promotional dates and automation artwork.
-- Replaces public.national_approve_candidate only (same signature, same grants). Nothing else changes.
--   * starts_at is optional. Without it the draft starts now, as national_automation_apply_offer already does.
--     Before this change an undated candidate was refused with 'invalid_dates'.
--   * A stated end must still be after a stated start ('invalid_dates').
--   * A known expiry that has already passed is refused ('offer_expired').
--   * offer_image_url may also be artwork the automation stored for the same brand (national_automation_images),
--     matching national_automation_apply_offer. Website images are still never accepted.
-- Requires 20261209120000_national_offer_automation.sql (national_automation_images).
-- Rollback: supabase/scripts/20261211120000_national_approval_optional_dates_rollback.sql
begin;

create or replace function public.national_approve_candidate(
  p_candidate_id uuid,
  p_admin_id text,
  p_review_key uuid,
  p_expected_content_hash text,
  p_offer jsonb,
  p_destination jsonb,
  p_replace_destination boolean,
  p_note text
)
returns table (result text, offer_id text, offer_created boolean)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_candidate public.national_offer_candidates%rowtype;
  v_prior record;
  v_brand_status text;
  v_title text := btrim(coalesce(p_offer ->> 'title', ''));
  v_deal text := nullif(btrim(coalesce(p_offer ->> 'deal_label', '')), '');
  v_description text := nullif(btrim(coalesce(p_offer ->> 'description', '')), '');
  v_terms text := nullif(btrim(coalesce(p_offer ->> 'terms', '')), '');
  v_method text := p_offer ->> 'redemption_method';
  v_image text := nullif(btrim(coalesce(p_offer ->> 'offer_image_url', '')), '');
  v_starts timestamptz;
  v_ends timestamptz;
  v_target record;
  v_offer_id text;
  v_created boolean := false;
  v_dest_url text;
  v_dest_code text;
  v_dest_tracking text;
  v_existing_dest record;
  v_dest_exists boolean := false;
  v_has_dest boolean := false;
  v_offer_values jsonb;
begin
  if p_admin_id is null or length(btrim(p_admin_id)) = 0 then
    raise exception 'p_admin_id is required';
  end if;
  if p_review_key is null then
    raise exception 'p_review_key is required';
  end if;
  if p_offer is null or jsonb_typeof(p_offer) <> 'object' then
    raise exception 'p_offer must be an object';
  end if;
  if p_note is not null and length(p_note) > 1000 then
    return query select 'invalid_note'::text, null::text, false;
    return;
  end if;

  -- Every write below is made as automation, so the existing origin trigger protects manual offers.
  perform set_config('national.automation_actor', 'on', true);

  -- Idempotent retry: the same review_key returns the original outcome.
  select c.id, c.review_status, c.resulting_offer_id into v_prior
  from public.national_offer_candidates c where c.review_key = p_review_key;
  if found then
    if v_prior.id = p_candidate_id and v_prior.review_status = 'approved' then
      return query select 'already_applied'::text, v_prior.resulting_offer_id, false;
    else
      return query select 'review_key_conflict'::text, null::text, false;
    end if;
    return;
  end if;

  select * into v_candidate from public.national_offer_candidates c where c.id = p_candidate_id for update;
  if not found then
    return query select 'not_found'::text, null::text, false;
    return;
  end if;
  if v_candidate.review_status = 'superseded' then
    return query select 'superseded'::text, null::text, false;
    return;
  end if;
  if v_candidate.review_status <> 'pending' then
    return query select 'already_reviewed'::text, v_candidate.resulting_offer_id, false;
    return;
  end if;
  if p_expected_content_hash is distinct from v_candidate.content_hash then
    return query select 'stale'::text, null::text, false;
    return;
  end if;

  select b.status into v_brand_status from public.national_brands b where b.id = v_candidate.brand_id for share;
  if not found or v_brand_status = 'archived' then
    return query select 'brand_unavailable'::text, null::text, false;
    return;
  end if;

  perform 1 from public.national_offer_sources s
  where s.id = v_candidate.source_id and s.brand_id = v_candidate.brand_id;
  if not found then
    return query select 'source_mismatch'::text, null::text, false;
    return;
  end if;

  -- Same field rules as the existing offer editor.
  if v_title = '' or length(v_title) > 160 or v_title !~* '[a-z0-9]' then
    return query select 'invalid_title'::text, null::text, false;
    return;
  end if;
  if v_deal is not null and length(v_deal) > 40 then
    return query select 'invalid_deal_label'::text, null::text, false;
    return;
  end if;
  if v_description is not null and length(v_description) > 2000 then
    return query select 'invalid_description'::text, null::text, false;
    return;
  end if;
  if v_terms is not null and length(v_terms) > 5000 then
    return query select 'invalid_terms'::text, null::text, false;
    return;
  end if;
  if v_method is null or v_method not in ('link', 'code', 'link_and_code') then
    return query select 'invalid_redemption_method'::text, null::text, false;
    return;
  end if;
  begin
    v_starts := nullif(p_offer ->> 'starts_at', '')::timestamptz;
    v_ends := nullif(p_offer ->> 'ends_at', '')::timestamptz;
  exception when others then
    return query select 'invalid_dates'::text, null::text, false;
    return;
  end;
  -- Promotional dates are optional. A stated end must follow a stated start, and a known expiry must not have
  -- passed. Without a stated start the offer starts now, matching automatic publication.
  if v_starts is not null and v_ends is not null and v_ends <= v_starts then
    return query select 'invalid_dates'::text, null::text, false;
    return;
  end if;
  if v_ends is not null and v_ends <= now() then
    return query select 'offer_expired'::text, null::text, false;
    return;
  end if;
  v_starts := coalesce(v_starts, now());

  -- Same image rule as national_automation_apply_offer: artwork the automation stored for this brand, or an
  -- image already saved on an offer of this brand. Website images are never accepted.
  if v_image is not null then
    perform 1 from public.national_automation_images i
    where i.brand_id = v_candidate.brand_id and i.public_url = v_image;
    if not found then
      perform 1 from public.national_offers o
      where o.brand_id = v_candidate.brand_id and o.offer_image_url = v_image;
      if not found then
        return query select 'image_not_approved'::text, null::text, false;
        return;
      end if;
    end if;
  end if;

  if p_destination is not null and jsonb_typeof(p_destination) = 'object' then
    v_dest_url := nullif(btrim(coalesce(p_destination ->> 'destination_url', '')), '');
    v_dest_code := nullif(btrim(coalesce(p_destination ->> 'voucher_code', '')), '');
    v_dest_tracking := nullif(btrim(coalesce(p_destination ->> 'tracking_reference', '')), '');
    if v_dest_url is not null and (length(v_dest_url) > 2048 or v_dest_url !~ '^https://[^\s/@]+\.[^\s/@]+(/\S*)?$') then
      return query select 'invalid_destination'::text, null::text, false;
      return;
    end if;
    if v_dest_code is not null and (length(v_dest_code) > 100 or v_dest_code ~ '[[:cntrl:]]') then
      return query select 'invalid_destination'::text, null::text, false;
      return;
    end if;
    if v_dest_tracking is not null and (length(v_dest_tracking) > 200 or v_dest_tracking ~ '[[:cntrl:]]') then
      return query select 'invalid_destination'::text, null::text, false;
      return;
    end if;
    v_has_dest := v_dest_url is not null or v_dest_code is not null or v_dest_tracking is not null;
  end if;

  select o.id, o.origin, o.publication_status into v_target
  from public.national_offers o
  where o.brand_id = v_candidate.brand_id and o.offer_key = v_candidate.offer_key
  for update;
  if found then
    if v_target.origin is distinct from 'automation' then
      return query select 'manual_offer_protected'::text, null::text, false;
      return;
    end if;
    if coalesce(v_target.publication_status, 'draft') <> 'draft' then
      return query select 'offer_not_draft'::text, v_target.id::text, false;
      return;
    end if;
    v_offer_id := v_target.id::text;
  end if;

  if v_has_dest and v_offer_id is not null then
    select d.destination_url, d.voucher_code, d.tracking_reference into v_existing_dest
    from public.national_offer_destinations d where d.offer_id = v_offer_id for update;
    v_dest_exists := found;
    if v_dest_exists and not coalesce(p_replace_destination, false) and (
         (v_dest_url is not null and v_existing_dest.destination_url is not null
            and v_existing_dest.destination_url <> v_dest_url)
      or (v_dest_code is not null and v_existing_dest.voucher_code is not null
            and v_existing_dest.voucher_code <> v_dest_code)
      or (v_dest_tracking is not null and v_existing_dest.tracking_reference is not null
            and v_existing_dest.tracking_reference <> v_dest_tracking)) then
      return query select 'destination_protected'::text, v_offer_id, false;
      return;
    end if;
  end if;

  -- Writes start here. Any error from this point rolls back the whole approval.
  v_offer_values := jsonb_build_object(
    'brand_id', v_candidate.brand_id, 'title', v_title, 'deal_label', v_deal, 'description', v_description,
    'terms', v_terms, 'starts_at', v_starts, 'ends_at', v_ends, 'redemption_method', v_method,
    'offer_image_url', v_image, 'publication_status', 'draft', 'origin', 'automation',
    'source_id', v_candidate.source_id, 'offer_key', v_candidate.offer_key, 'last_verified_at', now(),
    'created_by', p_admin_id, 'updated_by', p_admin_id, 'updated_at', now());

  if v_offer_id is null then
    insert into public.national_offers
      (brand_id, title, deal_label, description, terms, starts_at, ends_at, redemption_method, offer_image_url,
       publication_status, origin, source_id, offer_key, last_verified_at, created_by, updated_by)
    select r.brand_id, r.title, r.deal_label, r.description, r.terms, r.starts_at, r.ends_at, r.redemption_method,
           r.offer_image_url, r.publication_status, r.origin, r.source_id, r.offer_key, r.last_verified_at,
           r.created_by, r.updated_by
    from jsonb_populate_record(null::public.national_offers, v_offer_values) r
    returning id::text into v_offer_id;
    v_created := true;
  else
    update public.national_offers o
    set title = r.title, deal_label = r.deal_label, description = r.description, terms = r.terms,
        starts_at = r.starts_at, ends_at = r.ends_at, redemption_method = r.redemption_method,
        offer_image_url = coalesce(r.offer_image_url, o.offer_image_url), source_id = r.source_id,
        last_verified_at = r.last_verified_at, updated_by = r.updated_by, updated_at = r.updated_at
    from jsonb_populate_record(null::public.national_offers, v_offer_values) r
    where o.id::text = v_offer_id and o.origin = 'automation' and coalesce(o.publication_status, 'draft') = 'draft';
    if not found then
      raise exception 'automation draft changed during approval';
    end if;
  end if;

  if v_has_dest then
    if not v_dest_exists then
      select d.destination_url, d.voucher_code, d.tracking_reference into v_existing_dest
      from public.national_offer_destinations d where d.offer_id = v_offer_id for update;
      v_dest_exists := found;
    end if;
    if not v_dest_exists then
      insert into public.national_offer_destinations
        (offer_id, destination_url, voucher_code, tracking_reference, created_by, updated_by)
      select r.offer_id, r.destination_url, r.voucher_code, r.tracking_reference, r.created_by, r.updated_by
      from jsonb_populate_record(null::public.national_offer_destinations, jsonb_build_object(
        'offer_id', v_offer_id, 'destination_url', v_dest_url, 'voucher_code', v_dest_code,
        'tracking_reference', v_dest_tracking, 'created_by', p_admin_id, 'updated_by', p_admin_id)) r;
    else
      update public.national_offer_destinations d
      set destination_url = coalesce(r.destination_url, d.destination_url),
          voucher_code = coalesce(r.voucher_code, d.voucher_code),
          tracking_reference = coalesce(r.tracking_reference, d.tracking_reference),
          updated_by = r.updated_by, updated_at = now()
      from jsonb_populate_record(null::public.national_offer_destinations, jsonb_build_object(
        'destination_url', v_dest_url, 'voucher_code', v_dest_code, 'tracking_reference', v_dest_tracking,
        'updated_by', p_admin_id)) r
      where d.offer_id = v_offer_id;
    end if;
  end if;

  update public.national_offer_candidates c
  set review_status = 'approved',
      reviewed_by = p_admin_id,
      reviewed_at = now(),
      review_key = p_review_key,
      review_note = p_note,
      resulting_offer_id = v_offer_id
  where c.id = p_candidate_id;

  -- Destination values are never written to the audit log; only their presence.
  insert into public.national_admin_audit_logs
    (actor_user_id, action, entity_type, entity_id, changed_fields, before_summary, after_summary)
  select r.actor_user_id, r.action, r.entity_type, r.entity_id, r.changed_fields, r.before_summary, r.after_summary
  from jsonb_populate_record(null::public.national_admin_audit_logs, jsonb_build_object(
    'actor_user_id', p_admin_id,
    'action', 'candidate.approved',
    'entity_type', 'national_offer_candidate',
    'entity_id', p_candidate_id::text,
    'changed_fields', to_jsonb(array['review_status', 'resulting_offer_id']),
    'before_summary', jsonb_build_object('review_status', 'pending', 'candidate_kind', v_candidate.candidate_kind,
                                         'content_hash', v_candidate.content_hash),
    'after_summary', jsonb_build_object(
      'review_status', 'approved', 'brand_id', v_candidate.brand_id, 'offer_id', v_offer_id,
      'offer_created', v_created, 'publication_status', 'draft', 'title', v_title, 'deal_label', v_deal,
      'starts_at', v_starts, 'ends_at', v_ends, 'redemption_method', v_method,
      'has_destination_url', v_dest_url is not null, 'has_voucher_code', v_dest_code is not null,
      'destination_replaced', coalesce(p_replace_destination, false) and v_dest_exists)
  )) r;

  return query select 'approved'::text, v_offer_id, v_created;
end;
$$;

revoke all on function public.national_approve_candidate(uuid, text, uuid, text, jsonb, jsonb, boolean, text)
  from public, anon, authenticated, service_role;
grant execute on function public.national_approve_candidate(uuid, text, uuid, text, jsonb, jsonb, boolean, text)
  to service_role;

commit;
