begin;

-- Internal service tables only. A preview never creates a paid download.
create table public.epidemic_music_licenses (
  account_id uuid not null references auth.users(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  license_version text not null,
  license_url text not null,
  accepted_at timestamptz not null default now(),
  primary key (account_id, actor_id, license_version)
);
create index epidemic_music_actor on public.epidemic_music_licenses (actor_id);

-- Access is revoked by the cascades above when an account is closed. Retain
-- only pseudonymous acceptance evidence independently for the contract term
-- and two years thereafter. Never store names, email addresses or client IPs.
create table public.epidemic_music_receipts (
  account_ref text not null,
  actor_ref text not null,
  license_version text not null,
  license_url text not null,
  accepted_at timestamptz not null,
  primary key (account_ref, actor_ref, license_version)
);
alter table public.epidemic_music_receipts enable row level security;
revoke all on public.epidemic_music_receipts from public, anon, authenticated, service_role;
grant select, insert on public.epidemic_music_receipts to service_role;

create function public.epidemic_record_receipt() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.epidemic_music_receipts
    (account_ref, actor_ref, license_version, license_url, accepted_at)
  values (
    encode(sha256(convert_to('inrcy-music:' || new.account_id::text, 'UTF8')), 'hex'),
    encode(sha256(convert_to('inrcy-music-actor:' || new.actor_id::text, 'UTF8')), 'hex'),
    new.license_version, new.license_url, new.accepted_at)
  on conflict do nothing;
  return new;
end;
$$;
revoke all on function public.epidemic_record_receipt() from public, anon, authenticated;
create trigger epidemic_music_receipt after insert on public.epidemic_music_licenses
  for each row execute function public.epidemic_record_receipt();

-- One immutable source per (account, project, track). Never expose a signed URL to the browser.
create table public.epidemic_music_assets (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null,
  project_id text not null check (length(project_id) between 1 and 200),
  track_id text not null check (track_id ~ '^es-[0-9a-f]{2,76}$'),
  license_version text not null,
  name text not null,
  attribution text not null,
  encrypted_source text,
  sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  unique (account_id, project_id, track_id)
);
create index epidemic_music_asset_expiry on public.epidemic_music_assets (expires_at);

create table public.epidemic_music_exports (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null,
  platform text not null check (platform in ('LOCAL','INSTAGRAM','FACEBOOK','YOUTUBE','TWITTER','TIKTOK','OTHER')),
  export_id text not null check (length(export_id) between 1 and 512),
  track_ids text[] not null check (cardinality(track_ids) between 1 and 50),
  created_at timestamptz not null default now(),
  next_attempt_at timestamptz not null default now(),
  attempts integer not null default 0,
  sent_at timestamptz,
  unique (account_id, platform, export_id)
);
create index epidemic_music_export_queue on public.epidemic_music_exports (next_attempt_at) where sent_at is null;

alter table public.epidemic_music_licenses enable row level security;
alter table public.epidemic_music_assets enable row level security;
alter table public.epidemic_music_exports enable row level security;
revoke all on public.epidemic_music_licenses, public.epidemic_music_assets, public.epidemic_music_exports from public, anon, authenticated;
grant select, insert, update, delete on public.epidemic_music_licenses, public.epidemic_music_assets, public.epidemic_music_exports to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('epidemic-project-audio', 'epidemic-project-audio', false, 25165824, array['audio/mpeg']);

-- A private bucket alone does not override existing permissive Storage policies.
-- Protect both existing rows and moves into the bucket. The worker uses service_role.
create policy epidemic_music_objects_internal_only on storage.objects
  as restrictive for all to anon, authenticated
  using (bucket_id is distinct from 'epidemic-project-audio')
  with check (bucket_id is distinct from 'epidemic-project-audio');
create policy epidemic_music_bucket_internal_only on storage.buckets
  as restrictive for all to anon, authenticated
  using (id <> 'epidemic-project-audio')
  with check (id <> 'epidemic-project-audio');

commit;
