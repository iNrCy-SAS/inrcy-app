-- Private one-use state. Only the server can exchange an authorization code
-- or claim a selected public profile. Existing connections survive cancellation.
create table if not exists public.snapchat_oauth_sessions (
  account_id uuid not null,
  actor_id uuid not null references auth.users(id) on delete cascade,
  nonce_hash text not null unique check (length(nonce_hash) = 64),
  phase text not null check (phase in ('authorize', 'exchange', 'choose')),
  pending_enc text,
  expires_at timestamptz not null,
  primary key (account_id, actor_id),
  check ((phase = 'choose') = (pending_enc is not null))
);

alter table public.snapchat_oauth_sessions enable row level security;
revoke all on table public.snapchat_oauth_sessions from public, anon, authenticated;
grant select, insert, update, delete on table public.snapchat_oauth_sessions to service_role;
create index if not exists snapchat_oauth_sessions_expiry_idx
  on public.snapchat_oauth_sessions (expires_at);
