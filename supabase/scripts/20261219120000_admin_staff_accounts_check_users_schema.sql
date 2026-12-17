-- READ-ONLY. Run before the migration. Changes nothing (SELECTs on the catalog only).
-- 1. Every column of public.users with its type, nullability and default.
select ordinal_position, column_name, data_type, udt_name, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'users'
order by ordinal_position;

-- 2. Pass/fail for every users column the staff-account code reads or writes.
--    All rows must say 'ok'. 'MISSING' means stop and report back before migrating.
with required(column_name, used_by) as (
  values
    ('id',                    'migration FKs (must be text), all staff code'),
    ('email',                 'login, invitations, activation checks'),
    ('password_hash',         'login password check, invite password setup, shared-password retirement'),
    ('role',                  'login, guard, invite insert (role = admin)'),
    ('is_deleted',            'guard, activation checks'),
    ('first_name',            'Team module, invite insert'),
    ('last_name',             'Team module, invite insert'),
    ('subscription_status',   'invite insert'),
    ('is_trialing',           'invite insert'),
    ('has_subscribed_before', 'invite insert'),
    ('email_verified_at',     'invite insert')
)
select r.column_name, r.used_by,
       case when c.column_name is null then 'MISSING' else 'ok' end as status,
       c.data_type, c.is_nullable
from required r
left join information_schema.columns c
  on c.table_schema = 'public' and c.table_name = 'users' and c.column_name = r.column_name
order by status desc, r.column_name;

-- 3. NOT NULL columns without a default. Every one must be covered by the invite insert above;
--    any other name here would make staff invitation acceptance fail.
select column_name, data_type
from information_schema.columns
where table_schema = 'public' and table_name = 'users'
  and is_nullable = 'NO' and column_default is null
order by column_name;

-- 4. Primary key / unique constraints on users (the migration requires one on id).
select con.conname, con.contype, pg_get_constraintdef(con.oid) as definition
from pg_constraint con
where con.conrelid = 'public.users'::regclass and con.contype in ('p', 'u')
order by con.contype, con.conname;

-- 5. pgcrypto availability (required by the activation step to retire the shared password).
select n.nspname as schema, p.proname
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where p.proname in ('crypt', 'gen_salt', 'gen_random_bytes')
order by p.proname;
