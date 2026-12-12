BEGIN;

-- Private per-establishment WordPress credentials and editorial history for the professional rollout.
-- Infrastructure credentials, generation journals, OVH and the internal pilot use separate storage.
create table public.inrcy_site_wordpress_connections (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null unique references public.inrcy_accounts(id) on delete cascade,
  credential_enc text not null check (length(credential_enc) between 40 and 16384),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  version integer not null default 1 check (version > 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.inrcy_site_wordpress_connections enable row level security;
revoke all on public.inrcy_site_wordpress_connections from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.inrcy_site_wordpress_connections to service_role;
comment on table public.inrcy_site_wordpress_connections is 'Server-only encrypted WordPress application credentials, scoped to an authorized establishment.';

create table public.inrcy_site_wordpress_changes (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.inrcy_accounts(id) on delete cascade,
  connection_id uuid not null,
  site_url text not null check (length(site_url) between 8 and 2048),
  content_kind text not null check (content_kind in ('pages','posts')),
  content_id bigint not null check (content_id > 0),
  content_title text not null check (length(content_title) <= 300),
  summary text not null check (length(summary) <= 800),
  source text not null check (source in ('manual','ai','restore')),
  status text not null default 'proposed' check (status in ('proposed','applying','applied','failed','conflict','reverted','reconcile_required')),
  payload_enc text not null check (length(payload_enc) between 40 and 2097152),
  base_revision text not null check (base_revision ~ '^[a-f0-9]{64}$'),
  after_revision text check (after_revision is null or after_revision ~ '^[a-f0-9]{64}$'),
  changed_fields text[] not null check (cardinality(changed_fields) between 1 and 3 and changed_fields <@ array['title','excerpt','content']::text[]),
  before_status text not null check (length(before_status) between 1 and 32),
  version integer not null default 1 check (version > 0),
  created_by uuid references auth.users(id) on delete set null,
  applied_by uuid references auth.users(id) on delete set null,
  restored_from_id uuid,
  unique (account_id, id),
  foreign key (account_id, restored_from_id) references public.inrcy_site_wordpress_changes(account_id, id),
  last_error_code text check (last_error_code is null or last_error_code ~ '^SITE_[A-Z0-9_]{1,80}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  applied_at timestamptz
);
create index inrcy_site_wordpress_changes_history_idx on public.inrcy_site_wordpress_changes(account_id,site_url,content_kind,content_id,created_at desc);
-- A provider result that is uncertain must be reconciled before another app write to the same content.
create unique index inrcy_site_wordpress_changes_active_write_idx on public.inrcy_site_wordpress_changes(account_id,site_url,content_kind,content_id) where status in ('applying','reconcile_required');
create index inrcy_site_wordpress_changes_created_by_idx on public.inrcy_site_wordpress_changes(created_by);
create index inrcy_site_wordpress_changes_applied_by_idx on public.inrcy_site_wordpress_changes(applied_by);
create index inrcy_site_wordpress_changes_restored_from_idx on public.inrcy_site_wordpress_changes(restored_from_id);
alter table public.inrcy_site_wordpress_changes enable row level security;
revoke all on public.inrcy_site_wordpress_changes from public, anon, authenticated, service_role;
grant select,insert,update,delete on public.inrcy_site_wordpress_changes to service_role;
comment on table public.inrcy_site_wordpress_changes is 'Server-only WordPress proposals, encrypted before snapshots, verified outcomes and restoration history. Credentials remain in the separate connection record.';

COMMIT;
