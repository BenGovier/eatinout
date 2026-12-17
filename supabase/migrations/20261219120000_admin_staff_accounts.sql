-- Admin staff accounts, permissions, email-code login, sessions, invitations and activity log.
--   * Seven new tables. No change to the users table, customer or restaurant data, subscriptions, or existing RLS.
--   * Only the existing shared login (admin@eatout.com) is seeded, as a Super Admin flagged is_shared_account,
--     so the team cannot be locked out. Other existing administrators get NO access until named and approved
--     with 20261219120000_admin_staff_accounts_approve.sql or invited from Team & Permissions.
--   * BOOTSTRAP PHASE: admin@eatout.com cannot receive email, so until mandatory enforcement is activated
--     (admin_security_settings.enforcement_activated_at) the shared account alone may sign in with its
--     password only. Every other staff account always needs the emailed code. Activation is a separate,
--     guarded script (..._activate_enforcement.sql) that requires both named Super Admins to have signed in
--     with an emailed code, then suspends the shared account and revokes its sessions.
--   * A trigger blocks any change that would leave zero active Super Admins, and blocks reactivating the
--     shared account while enforcement is active.
--   * Every table has RLS enabled with no policies and no anon/authenticated grants: only the server
--     (service role) can read or write them.
-- Until this migration runs, the app keeps the previous single-admin behaviour (detected automatically).

begin;

do $$
declare
  id_type text;
begin
  select data_type into id_type
  from information_schema.columns
  where table_schema = 'public' and table_name = 'users' and column_name = 'id';

  if id_type is null then
    raise exception 'public.users.id not found';
  end if;
  if id_type not in ('text', 'character varying') then
    raise exception 'Expected public.users.id to be text, found %. Stop and review before applying.', id_type;
  end if;
  if not exists (
    select 1 from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
    where c.conrelid = 'public.users'::regclass and c.contype in ('p', 'u')
      and a.attname = 'id' and array_length(c.conkey, 1) = 1
  ) then
    raise exception 'public.users.id has no primary key or unique constraint';
  end if;
end $$;

-- 1. Staff members --------------------------------------------------------------------------------------------
create table if not exists public.admin_staff (
  user_id            text primary key references public.users (id) on delete restrict,
  role_key           text not null
    check (role_key = any (array['super_admin', 'operations_manager', 'national_offers',
                                 'support_agent', 'analyst', 'custom'])),
  permissions        jsonb not null default '{}'::jsonb
    check (jsonb_typeof(permissions) = 'object'),
  status             text not null default 'active' check (status = any (array['active', 'suspended'])),
  is_shared_account  boolean not null default false,
  invited_by         text references public.users (id) on delete set null,
  approved_at        timestamptz not null default now(),
  suspended_at       timestamptz,
  suspended_by       text references public.users (id) on delete set null,
  last_login_at      timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists admin_staff_active_super_idx
  on public.admin_staff (role_key) where status = 'active';

-- 2. Signed-in sessions (12 hours, individually revocable) ----------------------------------------------------
create table if not exists public.admin_sessions (
  id              uuid primary key default gen_random_uuid(),
  user_id         text not null references public.users (id) on delete cascade,
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null,
  last_seen_at    timestamptz not null default now(),
  revoked_at      timestamptz,
  revoked_by      text references public.users (id) on delete set null,
  revoked_reason  text check (revoked_reason is null or length(revoked_reason) <= 64),
  ip_hash         text,
  user_agent      text check (user_agent is null or length(user_agent) <= 400),
  -- 'otp' = password + emailed code. 'bootstrap' = shared account password-only, before enforcement.
  auth_method     text not null default 'otp' check (auth_method = any (array['otp', 'bootstrap'])),
  check (expires_at > created_at and expires_at <= created_at + interval '12 hours 5 minutes')
);

create index if not exists admin_sessions_user_active_idx
  on public.admin_sessions (user_id, expires_at desc) where revoked_at is null;

-- 3. Email-code login challenges ------------------------------------------------------------------------------
create table if not exists public.admin_login_challenges (
  id            uuid primary key,
  user_id       text not null references public.users (id) on delete cascade,
  code_hash     text not null,
  expires_at    timestamptz not null,
  attempts      integer not null default 0 check (attempts >= 0),
  send_count    integer not null default 1 check (send_count >= 1),
  last_sent_at  timestamptz not null default now(),
  consumed_at   timestamptz,
  ip_hash       text,
  created_at    timestamptz not null default now()
);

create index if not exists admin_login_challenges_user_idx
  on public.admin_login_challenges (user_id, created_at desc);

-- 4. Invitations -----------------------------------------------------------------------------------------------
create table if not exists public.admin_invitations (
  id                uuid primary key default gen_random_uuid(),
  email             text not null check (email = lower(email) and length(email) <= 254),
  role_key          text not null
    check (role_key = any (array['super_admin', 'operations_manager', 'national_offers',
                                 'support_agent', 'analyst', 'custom'])),
  permissions       jsonb not null default '{}'::jsonb check (jsonb_typeof(permissions) = 'object'),
  token_hash        text not null unique,
  invited_by        text references public.users (id) on delete set null,
  expires_at        timestamptz not null,
  send_count        integer not null default 1,
  last_sent_at      timestamptz not null default now(),
  accepted_at       timestamptz,
  accepted_user_id  text references public.users (id) on delete set null,
  revoked_at        timestamptz,
  revoked_by        text references public.users (id) on delete set null,
  created_at        timestamptz not null default now()
);

-- At most one open invitation per email address.
create unique index if not exists admin_invitations_open_email_idx
  on public.admin_invitations (email) where accepted_at is null and revoked_at is null;

-- 5. Activity log (append-only from the app) ------------------------------------------------------------------
create table if not exists public.admin_activity_log (
  id             bigint generated always as identity primary key,
  actor_user_id  text references public.users (id) on delete set null,
  actor_email    text,
  module         text not null,
  action         text not null,
  method         text,
  path           text,
  target_id      text,
  status_code    integer,
  details        jsonb not null default '{}'::jsonb,
  session_id     uuid,
  ip_hash        text,
  created_at     timestamptz not null default now()
);

create index if not exists admin_activity_log_created_idx on public.admin_activity_log (created_at desc);
create index if not exists admin_activity_log_actor_idx on public.admin_activity_log (actor_user_id, created_at desc);
create index if not exists admin_activity_log_module_idx on public.admin_activity_log (module, created_at desc);

-- 5b. Mandatory enforcement switch (single row). NULL = bootstrap phase. ------------------------------------
create table if not exists public.admin_security_settings (
  id                         boolean primary key default true check (id),
  enforcement_activated_at   timestamptz,
  enforcement_activated_by   text,
  updated_at                 timestamptz not null default now()
);

insert into public.admin_security_settings (id) values (true) on conflict (id) do nothing;

-- 5c. Prior role of any existing account promoted to administrator for staff access, so it can be restored.
create table if not exists public.admin_role_promotions (
  user_id        text primary key references public.users (id) on delete cascade,
  email          text not null,
  previous_role  text,
  promoted_at    timestamptz not null default now(),
  restored_at    timestamptz
);

-- 6. Never leave zero active Super Admins ---------------------------------------------------------------------
create or replace function public.admin_staff_keep_super_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  was_active_super boolean;
  still_active_super boolean;
  remaining integer;
begin
  was_active_super := old.role_key = 'super_admin' and old.status = 'active';
  if tg_op = 'DELETE' then
    still_active_super := false;
  else
    still_active_super := new.role_key = 'super_admin' and new.status = 'active';
  end if;

  if was_active_super and not still_active_super then
    -- Serialises concurrent demotions so two Super Admins cannot remove each other at once.
    perform pg_advisory_xact_lock(hashtext('public.admin_staff.super_admin'));
    select count(*) into remaining
    from public.admin_staff
    where role_key = 'super_admin' and status = 'active' and user_id <> old.user_id;
    if remaining = 0 then
      raise exception 'Cannot remove the last active Super Admin' using errcode = 'P0001';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  if new.is_shared_account and new.status = 'active' and old.status <> 'active'
     and exists (select 1 from public.admin_security_settings where enforcement_activated_at is not null) then
    raise exception 'The shared account cannot be reactivated while enforcement is active' using errcode = 'P0001';
  end if;

  new.updated_at := now();
  return new;
end $$;

drop trigger if exists admin_staff_keep_super_admin on public.admin_staff;
create trigger admin_staff_keep_super_admin
  before update or delete on public.admin_staff
  for each row execute function public.admin_staff_keep_super_admin();

revoke all on function public.admin_staff_keep_super_admin() from public, anon, authenticated;

-- 7. Server-only access ---------------------------------------------------------------------------------------
alter table public.admin_staff             enable row level security;
alter table public.admin_sessions          enable row level security;
alter table public.admin_login_challenges  enable row level security;
alter table public.admin_invitations       enable row level security;
alter table public.admin_activity_log      enable row level security;
alter table public.admin_security_settings enable row level security;
alter table public.admin_role_promotions   enable row level security;

revoke all on public.admin_staff, public.admin_sessions, public.admin_login_challenges,
              public.admin_invitations, public.admin_activity_log,
              public.admin_security_settings, public.admin_role_promotions
  from anon, authenticated;

-- 8. Retain the shared login so nobody is locked out ----------------------------------------------------------
insert into public.admin_staff (user_id, role_key, status, is_shared_account)
select id, 'super_admin', 'active', true
from public.users
where lower(email) = 'admin@eatout.com'
  and role = 'admin'
  and not coalesce(is_deleted, false)
on conflict (user_id) do nothing;

do $$
begin
  if not exists (select 1 from public.admin_staff where role_key = 'super_admin' and status = 'active') then
    raise exception 'No active Super Admin after migration. Is admin@eatout.com present with role admin? Rolled back.';
  end if;
end $$;

commit;
