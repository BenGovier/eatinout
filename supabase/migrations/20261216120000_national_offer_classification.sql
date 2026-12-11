-- National offer classification. Additive only.
--
--   1. public.tags gains taxonomy_group / taxonomy_key / taxonomy_created. Existing tags that match a taxonomy entry by
--      slug or name are reused; only missing entries are inserted. Local restaurant tagging is untouched.
--   2. public.national_offer_tags links national offers to tags (many per offer), each row marked 'ai' or 'admin'.
--      The tag_id column copies the live type of public.tags.id, read from the catalogue.
--   3. public.national_offer_classifications is a work queue kept apart from discovery: a trigger on national_offers
--      queues new and materially changed offers, and the trigger swallows its own errors so it can never block or
--      lose an offer write. Administrator corrections set admin_locked, which AI can never overwrite.
--   4. public.national_api_usage accepts classification reservations (no scan run or source), so classification
--      spend counts against the same monthly budget as scanning. Existing extraction rows are unchanged.
--   5. national_admin_tasks.kind gains 'classification_review' for offers that failed four times (one try plus
--      three retries), shown in Needs attention.
--   6. Completion refuses a classification with zero valid tags (returns 'no_valid_tags' and stays pending), so the
--      worker records a failed attempt instead. national_reconcile_classification_queue queues any non-archived
--      offer that has no queue row; the cron worker calls it on every run.
--   7. The 'price' group (£10 or less, £20 or less) is assigned by rules from prices stated in the offer, never by AI.

do $$
begin
  if to_regclass('public.tags') is null then raise exception 'public.tags is required'; end if;
  if to_regclass('public.national_offers') is null then raise exception 'public.national_offers is required'; end if;
  if to_regclass('public.national_api_usage') is null then raise exception 'national automation foundations are required'; end if;
  if to_regclass('public.national_admin_tasks') is null then raise exception 'national merchant management is required'; end if;
end $$;

-- ------------------------------------------------------------------------------------------------ 1. taxonomy tags

alter table public.tags add column if not exists taxonomy_group text;
alter table public.tags add column if not exists taxonomy_key text;
alter table public.tags add column if not exists taxonomy_created boolean not null default false;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tags_taxonomy_group_check' and conrelid = 'public.tags'::regclass) then
    alter table public.tags add constraint tags_taxonomy_group_check
      check ((taxonomy_group is null and taxonomy_key is null)
          or (taxonomy_group in ('food', 'deal', 'occasion', 'price') and taxonomy_key ~ '^[a-z0-9-]{2,40}$'));
  end if;
end $$;

create unique index if not exists tags_taxonomy_key_idx on public.tags (taxonomy_key) where taxonomy_key is not null;

do $$
declare
  v_entry record;
  v_tag_id text;
  v_id_type text;
  v_has_default boolean;
  v_slug text;
  v_suffix integer;
  v_cols text;
  v_vals text;
begin
  select format_type(a.atttypid, a.atttypmod), a.atthasdef into v_id_type, v_has_default
  from pg_attribute a where a.attrelid = 'public.tags'::regclass and a.attname = 'id' and not a.attisdropped;

  for v_entry in
    select * from (values
      ('food', 'burgers', 'Burgers'), ('food', 'pizza', 'Pizza'), ('food', 'chicken', 'Chicken'),
      ('food', 'italian', 'Italian'), ('food', 'asian', 'Asian'), ('food', 'mexican', 'Mexican'),
      ('food', 'indian', 'Indian'), ('food', 'pub-food', 'Pub food'), ('food', 'steak-grill', 'Steak & grill'),
      ('food', 'coffee-bakery', 'Coffee & bakery'), ('food', 'desserts', 'Desserts & sweet treats'),
      ('food', 'vegetarian-vegan', 'Vegetarian & vegan'),
      ('deal', 'percentage-off', 'Percentage off'), ('deal', 'money-off', 'Money off'),
      ('deal', 'fixed-price', 'Fixed price'), ('deal', 'multi-buy', 'Multi-buy'), ('deal', 'free-item', 'Free item'),
      ('deal', 'kids-eat-free', 'Kids eat free'), ('deal', 'set-menu', 'Set menu'), ('deal', 'drinks-deal', 'Drinks deal'),
      ('occasion', 'breakfast', 'Breakfast'), ('occasion', 'lunch', 'Lunch'), ('occasion', 'dinner', 'Dinner'),
      ('occasion', 'family', 'Family'), ('occasion', 'date-night', 'Date night'),
      ('occasion', 'takeaway-delivery', 'Takeaway & delivery'), ('occasion', 'weekday', 'Weekday'),
      ('occasion', 'student', 'Student'),
      ('price', 'price-10-or-less', '£10 or less'), ('price', 'price-20-or-less', '£20 or less')
    ) as t (grp, key, name)
  loop
    if exists (select 1 from public.tags where taxonomy_key = v_entry.key) then continue; end if;

    select t.id::text into v_tag_id from public.tags t
    where t.taxonomy_key is null and (lower(t.slug) = v_entry.key or lower(trim(t.name)) = lower(v_entry.name))
    order by (lower(t.slug) = v_entry.key) desc, t.id::text
    limit 1;

    if v_tag_id is not null then
      update public.tags set taxonomy_group = v_entry.grp, taxonomy_key = v_entry.key where id::text = v_tag_id;
      continue;
    end if;

    v_slug := v_entry.key;
    v_suffix := 2;
    while exists (select 1 from public.tags where slug = v_slug) loop
      v_slug := v_entry.key || '-' || v_suffix;
      v_suffix := v_suffix + 1;
    end loop;

    v_cols := 'name, slug, is_active, taxonomy_group, taxonomy_key, taxonomy_created';
    v_vals := format('%L, %L, true, %L, %L, true', v_entry.name, v_slug, v_entry.grp, v_entry.key);
    if not v_has_default then
      if v_id_type = 'uuid' then
        v_cols := 'id, ' || v_cols; v_vals := 'gen_random_uuid(), ' || v_vals;
      elsif v_id_type in ('text', 'character varying') or v_id_type like 'character varying(%' then
        v_cols := 'id, ' || v_cols; v_vals := 'gen_random_uuid()::text, ' || v_vals;
      else
        raise exception 'unsupported public.tags.id type % without a default', v_id_type;
      end if;
    end if;
    if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tags' and column_name = 'created_at') then
      v_cols := v_cols || ', created_at'; v_vals := v_vals || ', now()';
    end if;
    if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tags' and column_name = 'updated_at') then
      v_cols := v_cols || ', updated_at'; v_vals := v_vals || ', now()';
    end if;
    execute format('insert into public.tags (%s) values (%s)', v_cols, v_vals);
  end loop;
end $$;

-- ------------------------------------------------------------------------------------------------ 2. offer tags

do $$
declare
  v_id_type text;
begin
  select format_type(a.atttypid, a.atttypmod) into v_id_type
  from pg_attribute a where a.attrelid = 'public.tags'::regclass and a.attname = 'id' and not a.attisdropped;
  execute format($sql$
    create table if not exists public.national_offer_tags (
      offer_id text not null references public.national_offers (id) on delete cascade,
      tag_id %s not null references public.tags (id) on delete cascade,
      source text not null check (source in ('ai', 'admin')),
      created_at timestamptz not null default now(),
      primary key (offer_id, tag_id)
    )$sql$, v_id_type);
end $$;

create index if not exists national_offer_tags_tag_idx on public.national_offer_tags (tag_id, offer_id);

-- ------------------------------------------------------------------------------------------------ 3. queue

create table if not exists public.national_offer_classifications (
  offer_id text primary key references public.national_offers (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'classified', 'needs_attention', 'admin')),
  admin_locked boolean not null default false,
  attempts integer not null default 0 check (attempts between 0 and 10),
  next_attempt_at timestamptz not null default now(),
  lease_owner text check (lease_owner is null or length(lease_owner) between 8 and 100),
  lease_expires_at timestamptz,
  classified_hash text check (classified_hash is null or classified_hash ~ '^[a-f0-9]{64}$'),
  classifier_version text check (classifier_version is null or length(classifier_version) <= 40),
  last_error_code text check (last_error_code is null or last_error_code ~ '^[a-z_]{2,60}$'),
  classified_at timestamptz,
  locked_by text,
  locked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint national_offer_classifications_admin_check check ((status = 'admin') = admin_locked)
);

create index if not exists national_offer_classifications_due_idx
  on public.national_offer_classifications (next_attempt_at) where status = 'pending';

create or replace function public.national_queue_offer_classification()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  begin
    insert into public.national_offer_classifications as c (offer_id) values (new.id)
    on conflict (offer_id) do update
      set status = 'pending', attempts = 0, next_attempt_at = now(), last_error_code = null, updated_at = now()
      where not c.admin_locked;
  exception when others then
    -- Classification is optional; an offer write must never fail because of it.
    raise warning 'national offer classification queue failed for %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists national_offers_classification_insert on public.national_offers;
create trigger national_offers_classification_insert
  after insert on public.national_offers
  for each row execute function public.national_queue_offer_classification();

drop trigger if exists national_offers_classification_update on public.national_offers;
create trigger national_offers_classification_update
  after update of title, deal_label, description, terms, brand_id on public.national_offers
  for each row
  when ((old.title, old.deal_label, old.description, old.terms, old.brand_id)
        is distinct from (new.title, new.deal_label, new.description, new.terms, new.brand_id))
  execute function public.national_queue_offer_classification();

-- ------------------------------------------------------------------------------------------------ 4. budget

alter table public.national_api_usage add column if not exists purpose text not null default 'extraction';
alter table public.national_api_usage add column if not exists offer_id text;
alter table public.national_api_usage alter column scan_run_id drop not null;
alter table public.national_api_usage alter column source_id drop not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'national_api_usage_purpose_check') then
    alter table public.national_api_usage add constraint national_api_usage_purpose_check check (
      (purpose = 'extraction' and scan_run_id is not null and source_id is not null)
      or (purpose = 'classification' and provider = 'openai' and offer_id is not null)
    );
  end if;
end $$;

create index if not exists national_api_usage_offer_idx on public.national_api_usage (offer_id) where offer_id is not null;

-- ------------------------------------------------------------------------------------------------ 5. task kind

alter table public.national_admin_tasks drop constraint if exists national_admin_tasks_kind_check;
alter table public.national_admin_tasks add constraint national_admin_tasks_kind_check
  check (kind in ('renewal_review', 'classification_review'));

-- ------------------------------------------------------------------------------------------------ functions

/** Same limits as national_reserve_api_budget for OpenAI, without a scan run or source. */
create or replace function public.national_reserve_classification_budget(
  p_idempotency_key text,
  p_offer_id text,
  p_estimated_cost_pence integer,
  p_estimated_input_tokens integer,
  p_estimated_output_tokens integer
)
returns table (result text, usage_id uuid)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_settings public.national_automation_settings%rowtype;
  v_existing uuid;
  v_month date := date_trunc('month', now() at time zone 'utc')::date;
  v_spend bigint;
  v_tokens bigint;
  v_id uuid;
begin
  if p_offer_id is null then raise exception 'classification reservations need an offer'; end if;
  if p_estimated_cost_pence is null or p_estimated_cost_pence < 1 then
    raise exception 'estimated cost must be at least 1 penny';
  end if;
  if p_estimated_input_tokens is null or p_estimated_input_tokens < 0
     or p_estimated_output_tokens is null or p_estimated_output_tokens < 1 then
    raise exception 'classification reservations need input and output token estimates';
  end if;

  select * into v_settings from public.national_automation_settings for update;
  if not found then return query select 'not_configured'::text, null::uuid; return; end if;
  if not v_settings.ai_extraction_enabled then return query select 'ai_disabled'::text, null::uuid; return; end if;

  select u.id into v_existing from public.national_api_usage u where u.idempotency_key = p_idempotency_key;
  if found then return query select 'already_reserved'::text, v_existing; return; end if;

  select coalesce(sum(case u.status when 'committed' then u.actual_cost_pence
                                    when 'reserved' then u.estimated_cost_pence else 0 end), 0)
  into v_spend from public.national_api_usage u where u.usage_month = v_month;
  if v_spend + p_estimated_cost_pence > v_settings.monthly_budget_pence then
    return query select 'budget_exceeded'::text, null::uuid; return;
  end if;
  if p_estimated_input_tokens > v_settings.max_input_tokens_per_extraction then
    return query select 'input_token_limit'::text, null::uuid; return;
  end if;
  if p_estimated_output_tokens > v_settings.max_output_tokens_per_extraction then
    return query select 'output_token_limit'::text, null::uuid; return;
  end if;
  select coalesce(sum(case u.status when 'committed' then u.actual_units
                                    when 'reserved' then u.estimated_units else 0 end), 0)
  into v_tokens from public.national_api_usage u where u.usage_month = v_month and u.provider = 'openai';
  if v_tokens + p_estimated_input_tokens + p_estimated_output_tokens > v_settings.monthly_ai_token_limit then
    return query select 'monthly_token_limit'::text, null::uuid; return;
  end if;

  insert into public.national_api_usage
    (provider, purpose, idempotency_key, offer_id, estimated_cost_pence, estimated_units,
     estimated_input_tokens, estimated_output_tokens)
  values
    ('openai', 'classification', p_idempotency_key, p_offer_id, p_estimated_cost_pence,
     p_estimated_input_tokens + p_estimated_output_tokens, p_estimated_input_tokens, p_estimated_output_tokens)
  returning id into v_id;
  return query select 'reserved'::text, v_id;
end;
$$;

create or replace function public.national_authorize_classification_dispatch(p_usage_id uuid, p_lease_owner text)
returns text
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_settings public.national_automation_settings%rowtype;
  v_usage public.national_api_usage%rowtype;
begin
  select * into v_settings from public.national_automation_settings for share;
  if not found then return 'not_configured'; end if;
  select * into v_usage from public.national_api_usage u where u.id = p_usage_id for update;
  if not found or v_usage.purpose <> 'classification' then return 'not_found'; end if;
  if v_usage.status <> 'reserved' then return 'not_reserved'; end if;
  if v_usage.dispatched_at is not null then return 'already_dispatched'; end if;
  if not v_settings.ai_extraction_enabled then return 'ai_disabled'; end if;
  perform 1 from public.national_offer_classifications c
  where c.offer_id = v_usage.offer_id and c.lease_owner = p_lease_owner and c.lease_expires_at > now()
    and c.status = 'pending' and not c.admin_locked;
  if not found then return 'lease_lost'; end if;
  update public.national_api_usage u set dispatched_at = now() where u.id = p_usage_id;
  return 'authorized';
end;
$$;

create or replace function public.national_claim_offer_classifications(p_lease_owner text, p_limit integer, p_lease_seconds integer)
returns table (claimed_offer_id text, attempts integer)
language plpgsql
set search_path = public, pg_temp
as $$
begin
  return query
  with picked as (
    select c.offer_id
    from public.national_offer_classifications c
    join public.national_offers o on o.id = c.offer_id
    where c.status = 'pending' and not c.admin_locked and c.next_attempt_at <= now()
      and (c.lease_expires_at is null or c.lease_expires_at < now())
      and coalesce(o.publication_status, 'draft') <> 'archived'
    order by c.next_attempt_at, c.offer_id
    limit least(greatest(coalesce(p_limit, 1), 1), 100)
    for update of c skip locked
  )
  update public.national_offer_classifications c
  set lease_owner = p_lease_owner,
      lease_expires_at = now() + make_interval(secs => least(greatest(coalesce(p_lease_seconds, 300), 30), 900)),
      updated_at = now()
  from picked
  where c.offer_id = picked.offer_id
  returning c.offer_id, c.attempts;
end;
$$;

create or replace function public.national_release_offer_classification(p_offer_id text, p_lease_owner text)
returns text
language plpgsql
set search_path = public, pg_temp
as $$
begin
  update public.national_offer_classifications c
  set lease_owner = null, lease_expires_at = null, updated_at = now()
  where c.offer_id = p_offer_id and c.lease_owner = p_lease_owner;
  return case when found then 'released' else 'lease_lost' end;
end;
$$;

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

  -- Zero valid tags is never a success. Nothing changes; the worker records a failed attempt (retry, then review).
  select count(*)::integer into v_valid from public.tags t
  where t.id::text = any (coalesce(p_tag_ids, '{}')) and t.taxonomy_key is not null and t.is_active is not false;
  if v_valid = 0 then return 'no_valid_tags'; end if;

  delete from public.national_offer_tags t where t.offer_id = p_offer_id and t.source = 'ai';
  insert into public.national_offer_tags (offer_id, tag_id, source)
  select p_offer_id, t.id, 'ai' from public.tags t
  where t.id::text = any (coalesce(p_tag_ids, '{}')) and t.taxonomy_key is not null and t.is_active is not false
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

/** Counts a failed attempt. The fourth failure (one try plus three retries) flags the offer in Needs attention. */
create or replace function public.national_fail_offer_classification(p_offer_id text, p_lease_owner text, p_error_code text)
returns text
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_row public.national_offer_classifications%rowtype;
  v_attempts integer;
  v_brand text;
begin
  select * into v_row from public.national_offer_classifications c where c.offer_id = p_offer_id for update;
  if not found then return 'not_found'; end if;
  if v_row.lease_owner is distinct from p_lease_owner or v_row.status <> 'pending' or v_row.admin_locked then
    return 'lease_lost';
  end if;
  v_attempts := v_row.attempts + 1;

  if v_attempts >= 4 then
    update public.national_offer_classifications c
    set status = 'needs_attention', attempts = v_attempts, last_error_code = p_error_code,
        lease_owner = null, lease_expires_at = null, updated_at = now()
    where c.offer_id = p_offer_id;
    select o.brand_id into v_brand from public.national_offers o where o.id = p_offer_id;
    if v_brand is not null and not exists (
      select 1 from public.national_admin_tasks t
      where t.kind = 'classification_review' and t.offer_id = p_offer_id and t.status = 'open'
    ) then
      insert into public.national_admin_tasks (kind, brand_id, offer_id, detail)
      values ('classification_review', v_brand, p_offer_id,
              jsonb_build_object('reason', p_error_code, 'attempts', v_attempts));
    end if;
    return 'needs_attention';
  end if;

  update public.national_offer_classifications c
  set attempts = v_attempts, last_error_code = p_error_code,
      next_attempt_at = now() + make_interval(mins => 30 * (1 << (v_attempts - 1))),
      lease_owner = null, lease_expires_at = null, updated_at = now()
  where c.offer_id = p_offer_id;
  return 'retry_scheduled';
end;
$$;

/**
 * Administrator classification. p_lock = true replaces every tag with the chosen ones and protects them from AI.
 * p_lock = false hands the offer back to AI: current tags stay visible until the next classification replaces them.
 */
create or replace function public.national_set_admin_classification(
  p_offer_id text,
  p_admin_id text,
  p_tag_ids text[],
  p_lock boolean
)
returns table (result text, tag_count integer)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_ids text[] := coalesce((select array_agg(distinct x) from unnest(coalesce(p_tag_ids, '{}')) x), '{}');
  v_found integer;
begin
  perform 1 from public.national_offers o where o.id = p_offer_id;
  if not found then return query select 'not_found'::text, 0; return; end if;

  if not p_lock then
    update public.national_offer_tags t set source = 'ai' where t.offer_id = p_offer_id;
    insert into public.national_offer_classifications as c (offer_id) values (p_offer_id)
    on conflict (offer_id) do update
      set status = 'pending', admin_locked = false, attempts = 0, next_attempt_at = now(), last_error_code = null,
          classified_hash = null, locked_by = null, locked_at = null, lease_owner = null, lease_expires_at = null,
          updated_at = now();
    return query select 'queued'::text, (select count(*)::integer from public.national_offer_tags t where t.offer_id = p_offer_id);
    return;
  end if;

  if cardinality(v_ids) > 30 then return query select 'invalid_tags'::text, 0; return; end if;
  select count(*)::integer into v_found from public.tags t where t.id::text = any (v_ids) and t.taxonomy_key is not null;
  if v_found <> cardinality(v_ids) then return query select 'invalid_tags'::text, 0; return; end if;

  delete from public.national_offer_tags t where t.offer_id = p_offer_id;
  insert into public.national_offer_tags (offer_id, tag_id, source)
  select p_offer_id, t.id, 'admin' from public.tags t where t.id::text = any (v_ids);

  insert into public.national_offer_classifications as c (offer_id, status, admin_locked, locked_by, locked_at)
  values (p_offer_id, 'admin', true, p_admin_id, now())
  on conflict (offer_id) do update
    set status = 'admin', admin_locked = true, attempts = 0, last_error_code = null, locked_by = p_admin_id,
        locked_at = now(), lease_owner = null, lease_expires_at = null, updated_at = now();

  update public.national_admin_tasks t
  set status = 'resolved', resolved_at = now(), resolved_by = p_admin_id, updated_at = now()
  where t.kind = 'classification_review' and t.offer_id = p_offer_id and t.status = 'open';
  return query select 'saved'::text, cardinality(v_ids);
end;
$$;

/** Queues stored offers for classification without rescanning: unqueued offers and AI results from older versions. */
create or replace function public.national_enqueue_classification_backfill(p_classifier_version text, p_limit integer)
returns integer
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_new integer;
  v_stale integer;
begin
  insert into public.national_offer_classifications (offer_id)
  select o.id from public.national_offers o
  where coalesce(o.publication_status, 'draft') <> 'archived'
    and not exists (select 1 from public.national_offer_classifications c where c.offer_id = o.id)
  order by o.id
  limit least(greatest(coalesce(p_limit, 1), 1), 10000)
  on conflict (offer_id) do nothing;
  get diagnostics v_new = row_count;

  update public.national_offer_classifications c
  set status = 'pending', attempts = 0, next_attempt_at = now(), updated_at = now()
  where c.status = 'classified' and c.classifier_version is distinct from p_classifier_version;
  get diagnostics v_stale = row_count;
  return v_new + v_stale;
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

-- ------------------------------------------------------------------------------------------------ privileges

alter table public.national_offer_tags enable row level security;
alter table public.national_offer_classifications enable row level security;
revoke all on public.national_offer_tags, public.national_offer_classifications from public, anon, authenticated;
grant select, insert, update, delete on public.national_offer_tags, public.national_offer_classifications to service_role;

revoke all on function public.national_queue_offer_classification() from public, anon, authenticated;
revoke all on function public.national_reserve_classification_budget(text, text, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.national_authorize_classification_dispatch(uuid, text) from public, anon, authenticated;
revoke all on function public.national_claim_offer_classifications(text, integer, integer) from public, anon, authenticated;
revoke all on function public.national_release_offer_classification(text, text) from public, anon, authenticated;
revoke all on function public.national_complete_offer_classification(text, text, text[], text, text) from public, anon, authenticated;
revoke all on function public.national_fail_offer_classification(text, text, text) from public, anon, authenticated;
revoke all on function public.national_set_admin_classification(text, text, text[], boolean) from public, anon, authenticated;
revoke all on function public.national_enqueue_classification_backfill(text, integer) from public, anon, authenticated;
revoke all on function public.national_reconcile_classification_queue(integer) from public, anon, authenticated;
grant execute on function public.national_reconcile_classification_queue(integer) to service_role;
grant execute on function public.national_reserve_classification_budget(text, text, integer, integer, integer) to service_role;
grant execute on function public.national_authorize_classification_dispatch(uuid, text) to service_role;
grant execute on function public.national_claim_offer_classifications(text, integer, integer) to service_role;
grant execute on function public.national_release_offer_classification(text, text) to service_role;
grant execute on function public.national_complete_offer_classification(text, text, text[], text, text) to service_role;
grant execute on function public.national_fail_offer_classification(text, text, text) to service_role;
grant execute on function public.national_set_admin_classification(text, text, text[], boolean) to service_role;
grant execute on function public.national_enqueue_classification_backfill(text, integer) to service_role;
