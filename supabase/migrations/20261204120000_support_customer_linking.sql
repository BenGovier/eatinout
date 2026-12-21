-- EatinOut Support Inbox: customer (CRM) linking
--
-- Additive only. Changes support_* objects and nothing else: public.users and every other customer
-- table are read by the app but never altered here. Review, then run once in the Supabase SQL editor.
-- Until it has run, the inbox keeps working and manual link/unlink stays switched off in the app.
--
-- Prerequisite: 20261203120000_support_inbox.sql.

begin;
SET LOCAL lock_timeout = '5s';

-- 1. Link metadata --------------------------------------------------------------------------------
-- customer_link_source: how the link was made.
--   auto_verified  sender passed DKIM/DMARC and the address exactly matched one customer account.
--                  This proves which mail server sent the email, NOT who the person is.
--   manual         an administrator linked it and recorded a verification method and explanation.
-- customer_link_method: the identity check the administrator completed (manual links only). There is no
--                  unverified option: an administrator may only link after confirming identity.
-- A link is internal CRM context for administrators. It never changes who replies are sent to and never
-- gives the email sender access to customer information.
alter table public.support_conversations
  add column if not exists customer_link_source text,
  add column if not exists customer_link_method text,
  add column if not exists customer_link_note text,
  add column if not exists customer_linked_by text,
  add column if not exists customer_linked_at timestamptz;

alter table public.support_conversations
  drop constraint if exists support_conversations_customer_link_source_check;
alter table public.support_conversations
  add constraint support_conversations_customer_link_source_check
  check (customer_link_source is null or customer_link_source in ('auto_verified', 'manual'));

alter table public.support_conversations
  drop constraint if exists support_conversations_customer_link_method_check;
alter table public.support_conversations
  add constraint support_conversations_customer_link_method_check
  check (customer_link_method is null or customer_link_method in (
    'phone_verified', 'account_details_verified', 'other_verified'
  ));

-- A manual link must always say who made it, when, how identity was checked, and why. The explanation
-- must be 20-500 characters and contain at least three words of two or more letters (the app also
-- requires three different words, which a CHECK constraint cannot express).
alter table public.support_conversations
  drop constraint if exists support_conversations_manual_link_complete;
alter table public.support_conversations
  add constraint support_conversations_manual_link_complete
  check (
    customer_link_source is distinct from 'manual'
    or (
      customer_user_id is not null
      and customer_linked_by is not null
      and customer_linked_at is not null
      and customer_link_method is not null
      and customer_link_note is not null
      and length(btrim(customer_link_note)) between 20 and 500
      and customer_link_note ~ '([[:alpha:]]{2,}[^[:alpha:]]+){2}[[:alpha:]]{2,}'
    )
  );

-- Every link that exists before this migration was made by the verified automatic path.
update public.support_conversations
set customer_link_source = 'auto_verified',
    customer_linked_at = coalesce(customer_linked_at, created_at)
where customer_user_id is not null
  and customer_link_source is null;

-- 2. Customer conversation index ------------------------------------------------------------------
create index if not exists support_conversations_customer_user_idx
  on public.support_conversations (customer_user_id, last_message_at desc)
  where customer_user_id is not null;

-- 3. Audit actions --------------------------------------------------------------------------------
alter table public.support_audit_log
  drop constraint if exists support_audit_log_action_check;
alter table public.support_audit_log
  add constraint support_audit_log_action_check
  check (action in (
    'reply_sent', 'reply_failed', 'status_changed', 'assigned', 'unassigned',
    'customer_linked', 'customer_unlinked'
  ));

-- 4. Atomic link / unlink -------------------------------------------------------------------------
-- Changes the link and writes its audit entry in one transaction, so a link can never exist without
-- its audit record (or the reverse). p_expected_user_id must equal the current link; otherwise
-- another administrator changed it first and nothing is written ('conflict').
-- p_user_id null means unlink.
create or replace function public.support_set_customer_link(
  p_conversation_id uuid,
  p_expected_user_id text,
  p_user_id text,
  p_method text,
  p_note text,
  p_admin_id text,
  p_details jsonb
)
returns text
language plpgsql
set search_path = public
as $$
declare
  current_user_id text;
begin
  if p_admin_id is null or length(btrim(p_admin_id)) = 0 then
    raise exception 'p_admin_id is required';
  end if;

  select customer_user_id into current_user_id
  from public.support_conversations
  where id = p_conversation_id
  for update;

  if not found then
    return 'not_found';
  end if;
  if current_user_id is distinct from p_expected_user_id then
    return 'conflict';
  end if;

  if p_user_id is null then
    update public.support_conversations
    set customer_user_id = null,
        customer_link_source = null,
        customer_link_method = null,
        customer_link_note = null,
        customer_linked_by = null,
        customer_linked_at = null
    where id = p_conversation_id;

    insert into public.support_audit_log (conversation_id, actor_admin_id, action, details)
    values (p_conversation_id, p_admin_id, 'customer_unlinked', coalesce(p_details, '{}'::jsonb));
  else
    update public.support_conversations
    set customer_user_id = p_user_id,
        customer_link_source = 'manual',
        customer_link_method = p_method,
        customer_link_note = p_note,
        customer_linked_by = p_admin_id,
        customer_linked_at = now()
    where id = p_conversation_id;

    insert into public.support_audit_log (conversation_id, actor_admin_id, action, details)
    values (p_conversation_id, p_admin_id, 'customer_linked', coalesce(p_details, '{}'::jsonb));
  end if;

  return 'ok';
end;
$$;

revoke all on function public.support_set_customer_link(uuid, text, text, text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.support_set_customer_link(uuid, text, text, text, text, text, jsonb)
  to service_role;

commit;

-- Rollback (only if needed; drops link metadata but keeps customer_user_id and the audit log):
-- begin;
-- drop function if exists public.support_set_customer_link(uuid, text, text, text, text, text, jsonb);
-- drop index if exists public.support_conversations_customer_user_idx;
-- alter table public.support_conversations
--   drop constraint if exists support_conversations_manual_link_complete,
--   drop constraint if exists support_conversations_customer_link_method_check,
--   drop constraint if exists support_conversations_customer_link_source_check,
--   drop column if exists customer_link_source,
--   drop column if exists customer_link_method,
--   drop column if exists customer_link_note,
--   drop column if exists customer_linked_by,
--   drop column if exists customer_linked_at;
-- -- Restoring the original audit constraint fails while customer_linked/unlinked rows exist.
-- commit;
