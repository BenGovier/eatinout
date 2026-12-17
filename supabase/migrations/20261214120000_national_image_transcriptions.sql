-- National visual offer extraction: cache of text read from promotional images and page screenshots.
-- Additive only. No existing table, column, row, offer or image is changed, reset or removed.
--
--   * One row per (image content hash, model, prompt version). The cache only avoids paying to read unchanged
--     artwork again; it is never used to publish, display or match images.
--   * Server-side only: row level security is enabled with no policies, and anon/authenticated have no grants.
--     The automation reads and writes it with the service role.

begin;

create table if not exists public.national_image_transcriptions (
  cache_key text primary key,
  content_sha256 text not null,
  model text not null,
  prompt_version text not null,
  readable boolean not null default false,
  text text not null default '',
  created_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'national_image_transcriptions_sha_check') then
    alter table public.national_image_transcriptions
      add constraint national_image_transcriptions_sha_check
      check (content_sha256 ~ '^[0-9a-f]{64}$');
  end if;

  if not exists (select 1 from pg_constraint where conname = 'national_image_transcriptions_key_check') then
    alter table public.national_image_transcriptions
      add constraint national_image_transcriptions_key_check
      check (length(cache_key) between 66 and 300);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'national_image_transcriptions_text_check') then
    alter table public.national_image_transcriptions
      add constraint national_image_transcriptions_text_check
      check (length(text) <= 4000);
  end if;
end $$;

create index if not exists national_image_transcriptions_created_at_idx
  on public.national_image_transcriptions (created_at);

alter table public.national_image_transcriptions enable row level security;
revoke all on table public.national_image_transcriptions from anon, authenticated;

commit;
