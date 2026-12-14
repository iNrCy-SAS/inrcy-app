-- Opaque OAuth challenges are consumed once by the signed-in actor on the
-- establishment which initiated the grant. No access tokens are stored here.
create table if not exists public.dailymotion_oauth_sessions (
  account_id uuid not null,
  actor_id uuid not null references auth.users(id) on delete cascade,
  nonce_hash text not null unique check (length(nonce_hash) = 64),
  expires_at timestamptz not null,
  primary key (account_id, actor_id)
);

alter table public.dailymotion_oauth_sessions enable row level security;
revoke all on table public.dailymotion_oauth_sessions from public, anon, authenticated;
grant select, insert, update, delete on table public.dailymotion_oauth_sessions to service_role;
create index if not exists dailymotion_oauth_sessions_expiry_idx
  on public.dailymotion_oauth_sessions (expires_at);
