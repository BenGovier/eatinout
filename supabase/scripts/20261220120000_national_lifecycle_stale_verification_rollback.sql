-- Rollback for 20261220120000_national_lifecycle_stale_verification.sql.
-- WARNING: this restores the 72-hour rule that pauses live automation offers with a stale verification, including
-- administrator-confirmed ones. Turn lifecycle monitoring off first if those offers must stay live.
-- Deletes verification_review tasks (open and resolved). Audit rows are kept.

begin;
set local lock_timeout = '5s';

create or replace function public.national_automation_pause_unverified(p_limit integer)
returns table (offer_id text)
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_enabled boolean;
  v_row record;
begin
  select s.auto_expiry_enabled into v_enabled
  from public.national_automation_settings s where s.id = '00000000-0000-0000-0000-000000000001'::uuid for share;
  if not coalesce(v_enabled, false) then
    return;
  end if;
  perform set_config('national.automation_actor', 'on', true);
  for v_row in
    select o.id::text as id, o.brand_id, o.last_verified_at from public.national_offers o
    where o.origin = 'automation' and o.publication_status = 'published'
      and coalesce(o.last_verified_at, o.created_at) <= now() - interval '72 hours'
    order by coalesce(o.last_verified_at, o.created_at)
    limit greatest(1, least(coalesce(p_limit, 100), 500))
    for update skip locked
  loop
    update public.national_offers o
    set publication_status = 'paused', lifecycle_paused_reason = 'unverified', updated_by = NULL, updated_at = now()
    where o.id::text = v_row.id and o.origin = 'automation' and o.publication_status = 'published';
    insert into public.national_admin_audit_logs
      (actor_user_id, action, entity_type, entity_id, changed_fields, before_summary, after_summary)
    values (NULL, 'automation.offer_unverified', 'national_offer', v_row.id,
            array['publication_status'], jsonb_build_object('publication_status', 'published'),
            jsonb_build_object('actor_type', 'system', 'system_actor', 'system:national-automation',
                               'publication_status', 'paused', 'brand_id', v_row.brand_id,
                               'last_verified_at', v_row.last_verified_at));
    offer_id := v_row.id;
    return next;
  end loop;
end;
$$;

drop function if exists public.national_automation_flag_unverified(integer);

delete from public.national_admin_tasks where kind = 'verification_review';
alter table public.national_admin_tasks drop constraint if exists national_admin_tasks_kind_check;
alter table public.national_admin_tasks add constraint national_admin_tasks_kind_check
  check (kind in ('renewal_review', 'classification_review'));

revoke all on function public.national_automation_pause_unverified(integer) from public, anon, authenticated, service_role;
grant execute on function public.national_automation_pause_unverified(integer) to service_role;

notify pgrst, 'reload schema';
commit;
