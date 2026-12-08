-- EatinOut Admin Support Inbox
--
-- Additive only: creates new support_* tables and functions and changes nothing that already exists.
-- Run once in the Supabase SQL editor (or with `supabase db push`). The app keeps the inbox switched
-- off until these tables exist AND SUPPORT_INBOX_ENABLED=true is set.
--
-- Access model: every table has row level security enabled with NO policies, and anon/authenticated
-- roles have no grants. Customer messages are therefore unreadable through the public Supabase API;
-- only server routes using the service role (after checking the admin's JWT and database role) can
-- read or write them.
--
-- User and admin ids are text because public.users.id is a 24-character hex id (migrated MongoDB
-- ObjectIds), not a uuid. They are deliberately not foreign keys so this migration cannot fail on, or
-- lock, the existing users table.

begin;

create table if not exists public.support_conversations (
  id uuid primary key default gen_random_uuid(),
  reference_code text not null unique check (reference_code ~ '^EO-[A-Z2-9]{6}$'),
  subject text not null default '',
  customer_email text not null check (customer_email = lower(customer_email)),
  customer_name text,
  -- Only set when the sender passed DKIM or DMARC and the address matches an account.
  customer_user_id text,
  sender_verified boolean not null default false,
  status text not null default 'open' check (status in ('open', 'pending', 'resolved')),
  assigned_admin_id text,
  unread_count integer not null default 0 check (unread_count >= 0),
  last_message_at timestamptz not null default now(),
  last_message_preview text not null default '',
  -- Resend id of the email that started the conversation; makes webhook retries idempotent.
  origin_resend_email_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists support_conversations_status_last_idx
  on public.support_conversations (status, last_message_at desc);
create index if not exists support_conversations_assigned_idx
  on public.support_conversations (assigned_admin_id, last_message_at desc);
create index if not exists support_conversations_customer_email_idx
  on public.support_conversations (customer_email);

create table if not exists public.support_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.support_conversations (id) on delete cascade,
  direction text not null check (direction in ('inbound', 'outbound')),
  -- Received email id for inbound, sent email id for outbound. Unique, so duplicate deliveries are no-ops.
  resend_email_id text unique,
  -- RFC 5322 Message-ID, used to thread replies.
  message_id text,
  in_reply_to text,
  references_ids text[] not null default '{}',
  from_email text not null,
  from_name text,
  to_emails text[] not null default '{}',
  cc_emails text[] not null default '{}',
  subject text not null default '',
  text_body text not null default '',
  -- Stored as received; only ever rendered inside a sandboxed iframe that blocks scripts and remote content.
  html_body text,
  sent_by_admin_id text,
  -- Supplied by the reply composer; unique, so a double-submitted reply is sent at most once.
  client_request_id uuid unique,
  delivery_status text not null check (delivery_status in (
    'received', 'sending', 'sent', 'delivery_delayed', 'delivered', 'bounced', 'complained', 'failed'
  )),
  delivery_error_code text,
  auth_spf text,
  auth_dkim text,
  auth_dmarc text,
  sender_verified boolean not null default false,
  is_auto_reply boolean not null default false,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint support_messages_outbound_has_admin
    check ((direction = 'outbound') = (sent_by_admin_id is not null))
);

create index if not exists support_messages_conversation_idx
  on public.support_messages (conversation_id, created_at);
create index if not exists support_messages_message_id_idx
  on public.support_messages (message_id) where message_id is not null;

create table if not exists public.support_attachments (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.support_messages (id) on delete cascade,
  conversation_id uuid not null references public.support_conversations (id) on delete cascade,
  -- Metadata only. File contents stay in Resend and are streamed to admins on demand.
  resend_email_id text not null,
  resend_attachment_id text not null,
  filename text,
  content_type text,
  size_bytes bigint,
  content_disposition text,
  content_id text,
  is_risky boolean not null default false,
  created_at timestamptz not null default now(),
  unique (resend_email_id, resend_attachment_id)
);

create index if not exists support_attachments_message_idx
  on public.support_attachments (message_id);

create table if not exists public.support_webhook_events (
  -- svix-id header: identical across Resend's retries of the same delivery.
  svix_id text primary key,
  event_type text not null,
  status text not null check (status in ('processing', 'processed', 'ignored', 'failed')),
  note text,
  attempts integer not null default 1,
  received_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.support_audit_log (
  id bigint generated always as identity primary key,
  conversation_id uuid not null references public.support_conversations (id) on delete cascade,
  actor_admin_id text not null,
  action text not null check (action in ('reply_sent', 'reply_failed', 'status_changed', 'assigned', 'unassigned')),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists support_audit_log_conversation_idx
  on public.support_audit_log (conversation_id, created_at);

create or replace function public.support_set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists support_conversations_updated_at on public.support_conversations;
create trigger support_conversations_updated_at
  before update on public.support_conversations
  for each row execute function public.support_set_updated_at();

drop trigger if exists support_messages_updated_at on public.support_messages;
create trigger support_messages_updated_at
  before update on public.support_messages
  for each row execute function public.support_set_updated_at();

-- Atomically records a new inbound message on its conversation. Auto-replies update the preview
-- but neither count as unread nor reopen a resolved conversation.
create or replace function public.support_record_inbound(
  p_conversation_id uuid,
  p_preview text,
  p_at timestamptz,
  p_count_unread boolean
)
returns void
language sql
set search_path = public
as $$
  update public.support_conversations
  set unread_count = unread_count + case when p_count_unread then 1 else 0 end,
      last_message_at = greatest(last_message_at, p_at),
      last_message_preview = left(coalesce(p_preview, ''), 200),
      status = case when p_count_unread then 'open' else status end
  where id = p_conversation_id;
$$;

-- Claims a webhook delivery for processing. Returns 'claimed', 'duplicate' (already handled) or
-- 'in_progress' (another invocation is handling it right now). Failed or stale claims can be retried.
create or replace function public.support_claim_webhook_event(p_svix_id text, p_event_type text)
returns text
language plpgsql
set search_path = public
as $$
declare
  existing_status text;
begin
  insert into public.support_webhook_events (svix_id, event_type, status)
  values (p_svix_id, p_event_type, 'processing')
  on conflict (svix_id) do nothing;

  if found then
    return 'claimed';
  end if;

  update public.support_webhook_events
  set status = 'processing', attempts = attempts + 1, updated_at = now()
  where svix_id = p_svix_id
    and (status = 'failed' or (status = 'processing' and updated_at < now() - interval '2 minutes'))
  returning status into existing_status;

  if found then
    return 'claimed';
  end if;

  select status into existing_status from public.support_webhook_events where svix_id = p_svix_id;
  if existing_status in ('processed', 'ignored') then
    return 'duplicate';
  end if;
  return 'in_progress';
end;
$$;

alter table public.support_conversations enable row level security;
alter table public.support_messages enable row level security;
alter table public.support_attachments enable row level security;
alter table public.support_webhook_events enable row level security;
alter table public.support_audit_log enable row level security;

revoke all on table
  public.support_conversations,
  public.support_messages,
  public.support_attachments,
  public.support_webhook_events,
  public.support_audit_log
from anon, authenticated;

revoke all on function public.support_record_inbound(uuid, text, timestamptz, boolean) from public, anon, authenticated;
revoke all on function public.support_claim_webhook_event(text, text) from public, anon, authenticated;
revoke all on function public.support_set_updated_at() from public, anon, authenticated;

grant all on table
  public.support_conversations,
  public.support_messages,
  public.support_attachments,
  public.support_webhook_events,
  public.support_audit_log
to service_role;
grant usage, select on sequence public.support_audit_log_id_seq to service_role;
grant execute on function public.support_record_inbound(uuid, text, timestamptz, boolean) to service_role;
grant execute on function public.support_claim_webhook_event(text, text) to service_role;

commit;

-- Rollback (only if the inbox has never held real data you need to keep):
-- begin;
-- drop function if exists public.support_claim_webhook_event(text, text);
-- drop function if exists public.support_record_inbound(uuid, text, timestamptz, boolean);
-- drop table if exists public.support_audit_log, public.support_attachments, public.support_messages,
--   public.support_webhook_events, public.support_conversations;
-- drop function if exists public.support_set_updated_at();
-- commit;
