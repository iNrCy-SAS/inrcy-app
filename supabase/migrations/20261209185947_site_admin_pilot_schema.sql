-- ISOLATED ADMIN PILOT: additive schema, no public Sites/billing replacement.
-- Approved actor AND account: 636340f6-2017-4b1c-b698-49b3e1c7c482. No provider configuration or stock adoption.
BEGIN;
CREATE SCHEMA site_admin_pilot;
REVOKE ALL ON SCHEMA site_admin_pilot FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA site_admin_pilot TO service_role;
CREATE FUNCTION site_admin_pilot.assert_admin_scope(p_account_id uuid DEFAULT '636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,p_actor_id uuid DEFAULT '636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $admin_scope$
BEGIN
 IF p_account_id IS DISTINCT FROM '636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid OR p_actor_id IS DISTINCT FROM '636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid
 OR NOT EXISTS(SELECT 1 FROM public.profiles p JOIN public.inrcy_account_members m ON m.auth_user_id=p.user_id
  WHERE p.user_id=p_actor_id AND p.role='admin' AND m.account_id=p_account_id AND m.role='owner' AND m.is_default IS TRUE)
 THEN RAISE EXCEPTION 'SITE_ADMIN_PILOT_SCOPE_DENIED' USING ERRCODE='42501'; END IF;
END;$admin_scope$;


-- SOURCE 20261207132648_site_web_connections.sql; SHA256 d636abe32a829e993d8d4be6863566c4bac59608d6dafaac669fc012edfe1974
-- Secrets belong only to server-side service_role operations. No browser role can read either table.
create table site_admin_pilot.site_wordpress_connections (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null unique references public.inrcy_accounts(id) on delete cascade,
  credential_enc text not null check (length(credential_enc) between 40 and 16384),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  version integer not null default 1 check (version > 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table site_admin_pilot.site_wordpress_connections enable row level security;
revoke all on site_admin_pilot.site_wordpress_connections from public, anon, authenticated;
grant select, insert, update, delete on site_admin_pilot.site_wordpress_connections to service_role;
comment on table site_admin_pilot.site_wordpress_connections is 'Server-only encrypted WordPress application credentials, scoped to an authorized establishment.';
create table site_admin_pilot.site_platform_connections (
  provider text primary key check (provider = 'ovh'),
  credential_enc text not null check (length(credential_enc) between 40 and 16384),
  endpoint text not null check (endpoint in ('ovh-eu', 'ovh-ca', 'ovh-us')),
  version bigint not null check (version > 0),
  checked_at timestamptz not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table site_admin_pilot.site_platform_connections enable row level security;
revoke all on site_admin_pilot.site_platform_connections from public, anon, authenticated;
grant select, insert, update, delete on site_admin_pilot.site_platform_connections to service_role;
comment on table site_admin_pilot.site_platform_connections is 'Server-only fleet credentials. Routes additionally require the actor and active establishment to be iNrCy administrators.';


-- SOURCE 20261207145735_site_wordpress_changes.sql; SHA256 3771ed08747fb4baa392419ac9fe86788d40a5646c5c03e90eac66bfbd26eb13
-- Server-only reviewable changes and encrypted snapshots for each establishment/site.
create table site_admin_pilot.site_wordpress_changes (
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
  restored_from_id uuid references site_admin_pilot.site_wordpress_changes(id) on delete set null,
  last_error_code text check (last_error_code is null or last_error_code ~ '^SITE_[A-Z0-9_]{1,80}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  applied_at timestamptz
);
create index site_wordpress_changes_history_idx on site_admin_pilot.site_wordpress_changes(account_id,site_url,content_kind,content_id,created_at desc);
-- A provider result that is uncertain must be reconciled before another app write to the same content.
create unique index site_wordpress_changes_active_write_idx on site_admin_pilot.site_wordpress_changes(account_id,site_url,content_kind,content_id) where status in ('applying','reconcile_required');
create index site_wordpress_changes_created_by_idx on site_admin_pilot.site_wordpress_changes(created_by);
create index site_wordpress_changes_applied_by_idx on site_admin_pilot.site_wordpress_changes(applied_by);
create index site_wordpress_changes_restored_from_idx on site_admin_pilot.site_wordpress_changes(restored_from_id);
alter table site_admin_pilot.site_wordpress_changes enable row level security;
revoke all on site_admin_pilot.site_wordpress_changes from public, anon, authenticated;
grant select,insert,update,delete on site_admin_pilot.site_wordpress_changes to service_role;
comment on table site_admin_pilot.site_wordpress_changes is 'Server-only WordPress proposals, encrypted before snapshots, verified outcomes and restoration history. Credentials remain in the separate connection record.';


-- SOURCE 20261207204710_site_wordpress_pool.sql; SHA256 2fe4d30c5fe72c0322dce019f66c5f5a99ea96e991d78d7f73fe32331e022f86
-- Internal registry of verified WordPress bases. Generated with Supabase CLI.
-- A pool unit is one qualified WordPress installation, not an inferred hosting/SQL capacity.
create table site_admin_pilot.site_wordpress_pool (
  id uuid primary key default gen_random_uuid(),
  display_name text not null unique check (display_name ~ '^Base [1-9][0-9]{0,2}$'),
  resource_key text not null unique check (resource_key ~ '^[a-f0-9]{64}$'),
  technical_url text not null unique check (length(technical_url) between 10 and 2048 and technical_url like 'https://%'),
  qualification_status text not null default 'pending' check (qualification_status in ('pending','ready','blocked')),
  qualification_revision integer not null default 0 check (qualification_revision >= 0),
  qualification_fingerprint text check (qualification_fingerprint ~ '^[a-f0-9]{64}$'),
  qualification_proof jsonb,
  qualified_at timestamptz,
  credential_enc text check (length(credential_enc) between 40 and 16384),
  version integer not null default 1 check (version > 0),
  created_by uuid references auth.users(id) on delete set null,
  qualified_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (qualification_status <> 'ready' or (
    qualification_revision > 0 and qualification_fingerprint is not null and qualified_at is not null
    and credential_enc is not null and qualification_proof is not null and jsonb_typeof(qualification_proof) = 'object'
    and qualification_proof @> '{"version":1,"backupVerified":true,"installationScopeVerified":true,"blankWordPressVerified":true,"exclusiveCredentialsVerified":true,"technicalUrlVerified":true}'::jsonb
    and qualification_proof ? 'proofId' and jsonb_typeof(qualification_proof->'proofId') = 'string'
    and (qualification_proof->>'proofId') ~ '^[a-zA-Z0-9._:-]{1,120}$'
    and qualification_proof - array['version','proofId','backupVerified','installationScopeVerified','blankWordPressVerified','exclusiveCredentialsVerified','technicalUrlVerified'] = '{}'::jsonb
  ))
);
-- This tiny durable journal is also the idempotency record. Do not delete it on release.
create table site_admin_pilot.site_wordpress_pool_assignments (
  id uuid primary key default gen_random_uuid(),
  pool_id uuid not null references site_admin_pilot.site_wordpress_pool(id) on delete restrict,
  account_id uuid not null references public.inrcy_accounts(id) on delete restrict,
  actor_id uuid references auth.users(id) on delete set null,
  idempotency_key uuid not null,
  request_hash text not null check (request_hash ~ '^[a-f0-9]{64}$'),
  status text not null default 'reserved' check (status in ('reserved','assigned','released')),
  qualification_revision integer not null check (qualification_revision > 0),
  pool_version integer not null check (pool_version > 0),
  fence uuid not null default gen_random_uuid(),
  lease_expires_at timestamptz not null,
  connection_id uuid references site_admin_pilot.site_wordpress_connections(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (account_id, idempotency_key),
  check ((status = 'assigned') = (connection_id is not null)),
  check (lease_expires_at > created_at)
);
create unique index site_wordpress_pool_one_active_unit on site_admin_pilot.site_wordpress_pool_assignments(pool_id) where status in ('reserved','assigned');
create unique index site_wordpress_pool_one_active_account on site_admin_pilot.site_wordpress_pool_assignments(account_id) where status in ('reserved','assigned');
create index site_wordpress_pool_ready on site_admin_pilot.site_wordpress_pool(id) where qualification_status = 'ready';
alter table site_admin_pilot.site_wordpress_pool enable row level security;
alter table site_admin_pilot.site_wordpress_pool_assignments enable row level security;
revoke all on site_admin_pilot.site_wordpress_pool, site_admin_pilot.site_wordpress_pool_assignments from public, anon, authenticated, service_role;
grant select,insert,update on site_admin_pilot.site_wordpress_pool, site_admin_pilot.site_wordpress_pool_assignments to service_role;
create function site_admin_pilot.site_wordpress_pool_qualify(
  p_pool_id uuid, p_expected_version integer, p_expected_qualification_revision integer,
  p_technical_url text, p_fingerprint text, p_proof jsonb, p_credential_enc text, p_actor_id uuid
) returns boolean language plpgsql security invoker set search_path = '' set lock_timeout = '2s' as $$
declare v_pool site_admin_pilot.site_wordpress_pool%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,coalesce(p_actor_id,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid));
  select * into v_pool from site_admin_pilot.site_wordpress_pool where id = p_pool_id for update;
  if not found or v_pool.version is distinct from p_expected_version or v_pool.qualification_revision is distinct from p_expected_qualification_revision
    or v_pool.technical_url is distinct from p_technical_url then raise exception 'SITE_POOL_CONFLICT'; end if;
  if exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where pool_id = p_pool_id and status in ('reserved','assigned')) then raise exception 'SITE_POOL_CONFLICT'; end if;
  update site_admin_pilot.site_wordpress_pool set qualification_status = 'ready', qualification_revision = qualification_revision + 1,
    qualification_fingerprint = p_fingerprint, qualification_proof = p_proof, credential_enc = p_credential_enc,
    qualified_at = clock_timestamp(), qualified_by = p_actor_id, updated_at = clock_timestamp(), version = version + 1
    where id = p_pool_id;
  return true;
end;
$$;
create function site_admin_pilot.site_wordpress_pool_reserve(p_account_id uuid, p_actor_id uuid, p_idempotency_key uuid, p_request_hash text)
returns uuid language plpgsql security invoker set search_path = '' set lock_timeout = '2s' as $$
declare v_pool site_admin_pilot.site_wordpress_pool%rowtype; v_previous site_admin_pilot.site_wordpress_pool_assignments%rowtype; v_id uuid;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
  if p_idempotency_key is null or p_request_hash is null or p_request_hash !~ '^[a-f0-9]{64}$' then raise exception 'SITE_POOL_INVALID_REQUEST'; end if;
  -- Serialize operations for one establishment, including two distinct idempotency keys.
  perform 1 from public.inrcy_accounts where id = p_account_id for update;
  if not found then raise exception 'SITE_POOL_CONFLICT'; end if;
  perform 1 from public.inrcy_account_members where account_id = p_account_id and auth_user_id = p_actor_id for key share;
  if not found then raise exception 'SITE_POOL_CONFLICT'; end if;
  select * into v_previous from site_admin_pilot.site_wordpress_pool_assignments where account_id = p_account_id and idempotency_key = p_idempotency_key;
  if found then
    if v_previous.request_hash <> p_request_hash then raise exception 'SITE_POOL_CONFLICT'; end if;
    return v_previous.id;
  end if;
  if exists(select 1 from site_admin_pilot.site_wordpress_connections where account_id = p_account_id)
    or exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where account_id = p_account_id and status in ('reserved','assigned')) then raise exception 'SITE_POOL_CONFLICT'; end if;
  select u.* into v_pool from site_admin_pilot.site_wordpress_pool u
    where u.qualification_status = 'ready'
      and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments a where a.pool_id = u.id and a.status in ('reserved','assigned'))
    order by u.id limit 1 for update of u skip locked;
  if not found then raise exception 'SITE_POOL_UNAVAILABLE'; end if;
  update site_admin_pilot.site_wordpress_pool set version = version + 1, updated_at = clock_timestamp() where id = v_pool.id returning * into v_pool;
  insert into site_admin_pilot.site_wordpress_pool_assignments(pool_id,account_id,actor_id,idempotency_key,request_hash,qualification_revision,pool_version,lease_expires_at)
    values(v_pool.id,p_account_id,p_actor_id,p_idempotency_key,p_request_hash,v_pool.qualification_revision,v_pool.version,clock_timestamp() + interval '2 minutes') returning id into v_id;
  return v_id;
end;
$$;
create function site_admin_pilot.site_wordpress_pool_assign(
  p_assignment_id uuid, p_account_id uuid, p_actor_id uuid, p_fence uuid,
  p_connection_id uuid, p_credential_enc text, p_snapshot jsonb
) returns uuid language plpgsql security invoker set search_path = '' set lock_timeout = '2s' as $$
declare v_pool site_admin_pilot.site_wordpress_pool%rowtype; v_assignment site_admin_pilot.site_wordpress_pool_assignments%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
  perform 1 from public.inrcy_accounts where id = p_account_id for update;
  if not found then raise exception 'SITE_POOL_CONFLICT'; end if;
  perform 1 from public.inrcy_account_members where account_id = p_account_id and auth_user_id = p_actor_id for key share;
  if not found then raise exception 'SITE_POOL_CONFLICT'; end if;
  -- Pool before assignment is the common lock order for qualify/reserve/assign/release.
  select u.* into v_pool from site_admin_pilot.site_wordpress_pool u join site_admin_pilot.site_wordpress_pool_assignments a on a.pool_id = u.id
    where a.id = p_assignment_id and a.account_id = p_account_id for update of u;
  if not found then raise exception 'SITE_POOL_CONFLICT'; end if;
  select * into v_assignment from site_admin_pilot.site_wordpress_pool_assignments where id = p_assignment_id and account_id = p_account_id for update;
  if v_assignment.status = 'assigned' then return v_assignment.connection_id; end if;
  if v_assignment.status <> 'reserved' or v_assignment.actor_id is distinct from p_actor_id or v_assignment.fence is distinct from p_fence then raise exception 'SITE_POOL_CONFLICT'; end if;
  if v_assignment.lease_expires_at <= clock_timestamp() then raise exception 'SITE_POOL_RESERVATION_EXPIRED'; end if;
  if v_pool.qualification_status <> 'ready' or v_pool.qualification_revision <> v_assignment.qualification_revision
    or v_pool.version <> v_assignment.pool_version then raise exception 'SITE_POOL_NOT_READY'; end if;
  if jsonb_typeof(p_snapshot) is distinct from 'object' or p_snapshot->>'siteUrl' is distinct from v_pool.technical_url
    or p_snapshot->>'authentication' is distinct from 'application-password' or p_connection_id is null or p_credential_enc is null then raise exception 'SITE_POOL_INVALID_REQUEST'; end if;
  -- An account's pre-existing/manual connection is never overwritten. The UNIQUE(account_id)
  -- constraint also catches a concurrent manual connection created outside these functions.
  insert into site_admin_pilot.site_wordpress_connections(id,account_id,credential_enc,snapshot,version,created_by)
    values(p_connection_id,p_account_id,p_credential_enc,p_snapshot,1,p_actor_id);
  update site_admin_pilot.site_wordpress_pool_assignments set status = 'assigned', connection_id = p_connection_id,
    updated_at = clock_timestamp(), completed_at = clock_timestamp() where id = v_assignment.id;
  return p_connection_id;
end;
$$;
create function site_admin_pilot.site_wordpress_pool_release(p_assignment_id uuid, p_account_id uuid, p_actor_id uuid, p_fence uuid)
returns boolean language plpgsql security invoker set search_path = '' set lock_timeout = '2s' as $$
declare v_assignment site_admin_pilot.site_wordpress_pool_assignments%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
  perform 1 from public.inrcy_accounts where id = p_account_id for update;
  if not found then raise exception 'SITE_POOL_CONFLICT'; end if;
  perform 1 from public.inrcy_account_members where account_id = p_account_id and auth_user_id = p_actor_id for key share;
  if not found then raise exception 'SITE_POOL_CONFLICT'; end if;
  perform 1 from site_admin_pilot.site_wordpress_pool u join site_admin_pilot.site_wordpress_pool_assignments a on a.pool_id = u.id
    where a.id = p_assignment_id and a.account_id = p_account_id for update of u;
  select * into v_assignment from site_admin_pilot.site_wordpress_pool_assignments where id = p_assignment_id and account_id = p_account_id for update;
  if not found or v_assignment.actor_id is distinct from p_actor_id or v_assignment.fence is distinct from p_fence then raise exception 'SITE_POOL_CONFLICT'; end if;
  if v_assignment.status = 'released' then return true; end if;
  if v_assignment.status <> 'reserved' then raise exception 'SITE_POOL_RECONCILIATION_REQUIRED'; end if;
  -- Safe only because this phase NEVER writes to WordPress. Assigned bases cannot be released.
  update site_admin_pilot.site_wordpress_pool_assignments set status = 'released', updated_at = clock_timestamp(), completed_at = clock_timestamp() where id = v_assignment.id;
  return true;
end;
$$;
-- Current manual DELETE/POST routes must not orphan or silently replace a managed pool connection.
-- Read-only retests keep the ciphertext identical and can continue updating the safe snapshot/version.
create function site_admin_pilot.site_wordpress_pool_guard_connection() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
  if exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where connection_id = old.id and status = 'assigned') then
    if new.id is distinct from old.id or new.account_id is distinct from old.account_id
      or new.credential_enc is distinct from old.credential_enc or new.snapshot->>'siteUrl' is distinct from old.snapshot->>'siteUrl'
      then raise exception 'SITE_POOL_CONFLICT'; end if;
  end if;
  return new;
end;
$$;
create trigger site_wordpress_pool_managed_connection_guard before update on site_admin_pilot.site_wordpress_connections
for each row execute function site_admin_pilot.site_wordpress_pool_guard_connection();
revoke all on function site_admin_pilot.site_wordpress_pool_qualify(uuid,integer,integer,text,text,jsonb,text,uuid),
  site_admin_pilot.site_wordpress_pool_reserve(uuid,uuid,uuid,text), site_admin_pilot.site_wordpress_pool_assign(uuid,uuid,uuid,uuid,uuid,text,jsonb),
  site_admin_pilot.site_wordpress_pool_release(uuid,uuid,uuid,uuid), site_admin_pilot.site_wordpress_pool_guard_connection() from public,anon,authenticated;
grant execute on function site_admin_pilot.site_wordpress_pool_qualify(uuid,integer,integer,text,text,jsonb,text,uuid),
  site_admin_pilot.site_wordpress_pool_reserve(uuid,uuid,uuid,text), site_admin_pilot.site_wordpress_pool_assign(uuid,uuid,uuid,uuid,uuid,text,jsonb),
  site_admin_pilot.site_wordpress_pool_release(uuid,uuid,uuid,uuid), site_admin_pilot.site_wordpress_pool_guard_connection() to service_role;
comment on table site_admin_pilot.site_wordpress_pool is 'Server-only whitelist of qualified blank WordPress installations. No candidate is seeded or made ready by this migration.';
comment on table site_admin_pilot.site_wordpress_pool_assignments is 'Durable reservation/idempotency journal. Expired reservations remain held until explicit reconciliation/release; assignment is DB-only and never publishes or changes domains.';


-- SOURCE 20261207204716_site_creation_publications.sql; SHA256 a6fe8ebb4a57673f23ae567868cb52075c0a5ea96ea1f0384297bc121f26e73c
-- Server-only, immutable publishing intents. Network calls remain outside transactions.
create table site_admin_pilot.site_creation_publications (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.inrcy_accounts(id) on delete restrict,
  assignment_id uuid not null references site_admin_pilot.site_wordpress_pool_assignments(id) on delete restrict,
  actor_id uuid references auth.users(id) on delete set null,
  idempotency_key uuid not null,
  project_hash text not null check (project_hash ~ '^[a-f0-9]{64}$'),
  project jsonb not null check (jsonb_typeof(project) = 'object' and octet_length(project::text) <= 262144),
  expected_remote_version integer not null check (expected_remote_version >= 0),
  status text not null default 'pending' check (status in ('pending','applied','needs_attention')),
  receipt jsonb check (receipt is null or jsonb_typeof(receipt) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(account_id,idempotency_key),
  check ((status = 'applied') = (receipt is not null))
);
create unique index site_creation_one_pending_publication on site_admin_pilot.site_creation_publications(account_id) where status in ('pending','needs_attention');
create index site_creation_publications_recent on site_admin_pilot.site_creation_publications(account_id,created_at desc);
alter table site_admin_pilot.site_creation_publications enable row level security;
revoke all on site_admin_pilot.site_creation_publications from public,anon,authenticated,service_role;
grant select,insert,update on site_admin_pilot.site_creation_publications to service_role;
create function site_admin_pilot.site_creation_publication_begin(
  p_account_id uuid, p_actor_id uuid, p_idempotency_key uuid,
  p_project_hash text, p_project jsonb, p_expected_remote_version integer
) returns uuid language plpgsql security invoker set search_path = '' set lock_timeout = '2s' as $$
declare v_previous site_admin_pilot.site_creation_publications%rowtype; v_assignment uuid; v_id uuid;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
  if p_idempotency_key is null or p_project_hash is null or p_project_hash !~ '^[a-f0-9]{64}$'
    or p_expected_remote_version is null or p_expected_remote_version < 0 or jsonb_typeof(p_project) is distinct from 'object'
    then raise exception 'SITE_PUBLISH_INVALID_REQUEST'; end if;
  perform 1 from public.inrcy_accounts where id=p_account_id for update;
  if not found then raise exception 'SITE_PUBLISH_CONFLICT'; end if;
  perform 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id for key share;
  if not found then raise exception 'SITE_PUBLISH_CONFLICT'; end if;
  select * into v_previous from site_admin_pilot.site_creation_publications where account_id=p_account_id and idempotency_key=p_idempotency_key;
  if found then
    if v_previous.project_hash <> p_project_hash or v_previous.project <> p_project or v_previous.expected_remote_version <> p_expected_remote_version
      then raise exception 'SITE_PUBLISH_CONFLICT'; end if;
    return v_previous.id;
  end if;
  select id into v_assignment from site_admin_pilot.site_wordpress_pool_assignments where account_id=p_account_id and status='assigned' for key share;
  if not found then raise exception 'SITE_PUBLISH_NOT_PREPARED'; end if;
  if exists(select 1 from site_admin_pilot.site_creation_publications where account_id=p_account_id and status in ('pending','needs_attention'))
    then raise exception 'SITE_PUBLISH_RECONCILIATION_REQUIRED'; end if;
  insert into site_admin_pilot.site_creation_publications(account_id,assignment_id,actor_id,idempotency_key,project_hash,project,expected_remote_version)
    values(p_account_id,v_assignment,p_actor_id,p_idempotency_key,p_project_hash,p_project,p_expected_remote_version) returning id into v_id;
  return v_id;
end;
$$;
create function site_admin_pilot.site_creation_publication_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
  if (new.id,new.account_id,new.assignment_id,new.idempotency_key,new.project_hash,new.project,new.expected_remote_version,new.created_at)
    is distinct from (old.id,old.account_id,old.assignment_id,old.idempotency_key,old.project_hash,old.project,old.expected_remote_version,old.created_at)
    -- Preserve the FK's ON DELETE SET NULL referential action. A direct UPDATE
    -- cannot anonymize or replace the actor; the FK action is a nested trigger.
    or (new.actor_id is distinct from old.actor_id and not (
      old.actor_id is not null and new.actor_id is null and pg_trigger_depth() > 1
    ))
    or (old.status='applied' and (new.status,new.receipt) is distinct from (old.status,old.receipt))
    then raise exception 'SITE_PUBLISH_CONFLICT'; end if;
  return new;
end;
$$;
create trigger site_creation_publication_immutable before update on site_admin_pilot.site_creation_publications for each row execute function site_admin_pilot.site_creation_publication_guard();
revoke all on function site_admin_pilot.site_creation_publication_begin(uuid,uuid,uuid,text,jsonb,integer),site_admin_pilot.site_creation_publication_guard() from public,anon,authenticated;
grant execute on function site_admin_pilot.site_creation_publication_begin(uuid,uuid,uuid,text,jsonb,integer),site_admin_pilot.site_creation_publication_guard() to service_role;
comment on table site_admin_pilot.site_creation_publications is 'Immutable structured projects and idempotent WordPress publication receipts. Technical URLs remain noindex. No DNS or domain purchase.';


-- SOURCE 20261208095527_site_domain_launch.sql; SHA256 1ba468277a4e95417251dc196702dcfdcf53c35d85f977b8229355940541bc9c
-- Server-only domain launch journal. No existing pool, credential, site or DNS is modified.
create table site_admin_pilot.site_wordpress_pool_routes (
  pool_id uuid primary key references site_admin_pilot.site_wordpress_pool(id) on delete restrict,
  technical_url text not null check (technical_url like 'https://%' and length(technical_url) between 10 and 2048),
  qualification_revision integer not null check (qualification_revision > 0),
  ovh_service_name text not null check (ovh_service_name ~ '^[a-zA-Z0-9][a-zA-Z0-9.-]{2,253}$'),
  document_root text not null check (document_root ~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$'),
  base_identity text not null check (base_identity ~ '^[a-f0-9]{64}$'),
  installation_fingerprint text not null check (installation_fingerprint ~ '^[a-f0-9]{64}$'),
  verified_at timestamptz not null,
  unique(ovh_service_name,document_root)
);
create table site_admin_pilot.site_domain_launches (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.inrcy_accounts(id) on delete restrict,
  actor_id uuid references auth.users(id) on delete set null,
  assignment_id uuid not null references site_admin_pilot.site_wordpress_pool_assignments(id) on delete restrict,
  pool_id uuid not null references site_admin_pilot.site_wordpress_pool_routes(pool_id) on delete restrict,
  connection_id uuid not null references site_admin_pilot.site_wordpress_connections(id) on delete restrict,
  publication_id uuid not null references site_admin_pilot.site_creation_publications(id) on delete restrict,
  idempotency_key uuid not null,
  domain text not null check (domain ~ '^[a-z0-9][a-z0-9.-]{1,251}[a-z0-9]$'),
  mode text not null check (mode in ('existing','choose','ai')),
  technical_url text not null,
  public_url text not null check (public_url = 'https://' || domain || '/'),
  expected_remote_version integer not null check (expected_remote_version > 0),
  project_hash text not null check (project_hash ~ '^[a-f0-9]{64}$'),
  challenge_name text not null check (challenge_name = '_inrcy-verification.' || domain),
  challenge_value text not null check (challenge_value ~ '^inrcy-v1=[a-f0-9]{64}$'),
  phase text not null default 'prepared' check (phase in ('prepared','ownership_verified','routing_requested','routing_verified','wordpress_staging','wordpress_staged','activation_requested','live','needs_attention','cancelled')),
  ownership_verified_at timestamptz,
  route_plan jsonb check (route_plan is null or jsonb_typeof(route_plan)='object' and octet_length(route_plan::text)<=32768),
  routing_steps jsonb not null default '[]'::jsonb check (jsonb_typeof(routing_steps)='array' and jsonb_array_length(routing_steps)<=8),
  proof_hash text check (proof_hash ~ '^[a-f0-9]{64}$'),
  verification_hash text check (verification_hash ~ '^[a-f0-9]{64}$'),
  safe_status text not null default 'needs_verification' check (safe_status in ('needs_verification','needs_registration','needs_configuration','waiting_dns','waiting_tls','preparing','live','needs_attention')),
  instructions jsonb not null default '[]'::jsonb check (jsonb_typeof(instructions)='array' and jsonb_array_length(instructions)<=4),
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(account_id,idempotency_key),
  check (technical_url <> public_url),
  check ((phase='live') = (safe_status='live')),
  check (phase not in ('wordpress_staging','wordpress_staged','activation_requested','live') or (ownership_verified_at is not null and proof_hash is not null)),
  check (phase not in ('activation_requested','live') or verification_hash is not null)
);
create unique index site_domain_verified_host on site_admin_pilot.site_domain_launches(domain) where ownership_verified_at is not null;
create unique index site_domain_active_assignment on site_admin_pilot.site_domain_launches(assignment_id) where phase <> 'cancelled';
create index site_domain_launch_recent on site_admin_pilot.site_domain_launches(account_id,created_at desc);
alter table site_admin_pilot.site_wordpress_pool_routes enable row level security;
alter table site_admin_pilot.site_domain_launches enable row level security;
revoke all on site_admin_pilot.site_wordpress_pool_routes,site_admin_pilot.site_domain_launches from public,anon,authenticated,service_role;
grant select,insert,update on site_admin_pilot.site_wordpress_pool_routes,site_admin_pilot.site_domain_launches to service_role;
create function site_admin_pilot.site_domain_launch_begin(p_id uuid,p_account_id uuid,p_actor_id uuid,p_idempotency_key uuid,p_domain text,p_mode text,p_challenge_value text)
returns uuid language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare v_old site_admin_pilot.site_domain_launches%rowtype; v_assignment site_admin_pilot.site_wordpress_pool_assignments%rowtype; v_publication site_admin_pilot.site_creation_publications%rowtype; v_route site_admin_pilot.site_wordpress_pool_routes%rowtype; v_id uuid;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
  if p_id is null or p_idempotency_key is null or p_domain is null or p_domain !~ '^[a-z0-9][a-z0-9.-]{1,251}[a-z0-9]$'
    or p_mode is null or p_mode not in ('existing','choose','ai') or p_challenge_value is null or p_challenge_value !~ '^inrcy-v1=[a-f0-9]{64}$' then raise exception 'SITE_DOMAIN_INVALID_REQUEST'; end if;
  perform 1 from public.inrcy_accounts where id=p_account_id for update;
  if not found then raise exception 'SITE_DOMAIN_CONFLICT'; end if;
  perform 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id for key share;
  if not found then raise exception 'SITE_DOMAIN_CONFLICT'; end if;
  select * into v_old from site_admin_pilot.site_domain_launches where account_id=p_account_id and idempotency_key=p_idempotency_key;
  if found then
    if v_old.phase='cancelled' or v_old.domain<>p_domain or v_old.mode<>p_mode then raise exception 'SITE_DOMAIN_CONFLICT'; end if;
    return v_old.id;
  end if;
  select * into v_assignment from site_admin_pilot.site_wordpress_pool_assignments where account_id=p_account_id and status='assigned' for key share;
  if not found then raise exception 'SITE_DOMAIN_NOT_PREPARED'; end if;
  select r.* into v_route from site_admin_pilot.site_wordpress_pool_routes r join site_admin_pilot.site_wordpress_pool u on u.id=r.pool_id
    where r.pool_id=v_assignment.pool_id and u.qualification_revision=r.qualification_revision and u.technical_url=r.technical_url for key share of r;
  if not found then raise exception 'SITE_DOMAIN_CONFIGURATION_REQUIRED'; end if;
  select * into v_publication from site_admin_pilot.site_creation_publications where account_id=p_account_id and assignment_id=v_assignment.id
    order by created_at desc,id desc limit 1 for key share;
  if not found or v_publication.status<>'applied' or v_publication.receipt->>'noindex' is distinct from 'true'
    or (v_publication.receipt->>'version')::integer <> v_publication.expected_remote_version+1 then raise exception 'SITE_DOMAIN_NOT_PREPARED'; end if;
  if v_route.technical_url='https://' || p_domain || '/' then raise exception 'SITE_DOMAIN_INVALID_REQUEST'; end if;
  select * into v_old from site_admin_pilot.site_domain_launches where assignment_id=v_assignment.id and phase<>'cancelled' for update;
  if found then
    if v_old.phase<>'prepared' or v_old.ownership_verified_at is not null then raise exception 'SITE_DOMAIN_CONFLICT'; end if;
    update site_admin_pilot.site_domain_launches set phase='cancelled',version=version+1,updated_at=clock_timestamp() where id=v_old.id;
  end if;
  insert into site_admin_pilot.site_domain_launches(id,account_id,actor_id,assignment_id,pool_id,connection_id,publication_id,idempotency_key,domain,mode,technical_url,public_url,
    expected_remote_version,project_hash,challenge_name,challenge_value)
    values(p_id,p_account_id,p_actor_id,v_assignment.id,v_route.pool_id,v_assignment.connection_id,v_publication.id,p_idempotency_key,p_domain,p_mode,v_route.technical_url,'https://' || p_domain || '/',
      v_publication.expected_remote_version+1,v_publication.project_hash,'_inrcy-verification.' || p_domain,p_challenge_value) returning id into v_id;
  return v_id;
end; $$;
create function site_admin_pilot.site_domain_launch_guard() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
  if (new.id,new.account_id,new.assignment_id,new.pool_id,new.connection_id,new.publication_id,new.idempotency_key,new.domain,new.mode,new.technical_url,new.public_url,new.expected_remote_version,new.project_hash,new.challenge_name,new.challenge_value,new.created_at)
    is distinct from (old.id,old.account_id,old.assignment_id,old.pool_id,old.connection_id,old.publication_id,old.idempotency_key,old.domain,old.mode,old.technical_url,old.public_url,old.expected_remote_version,old.project_hash,old.challenge_name,old.challenge_value,old.created_at)
    or new.actor_id is distinct from old.actor_id and not(old.actor_id is not null and new.actor_id is null and pg_trigger_depth()>1)
    or new.version<>old.version+1 or old.phase='live'
    or old.proof_hash is not null and new.proof_hash is distinct from old.proof_hash
    or old.verification_hash is not null and new.verification_hash is distinct from old.verification_hash
    or old.ownership_verified_at is not null and new.ownership_verified_at is distinct from old.ownership_verified_at
    or old.route_plan is not null and new.route_plan is distinct from old.route_plan
    or old.phase='cancelled'
    or new.phase<>old.phase and not (
      old.phase='prepared' and new.phase in ('ownership_verified','cancelled')
      or old.phase='ownership_verified' and new.phase='routing_requested'
      or old.phase='routing_requested' and new.phase='routing_verified'
      or old.phase='routing_verified' and new.phase in ('wordpress_staging','wordpress_staged')
      or old.phase='wordpress_staging' and new.phase='wordpress_staged'
      or old.phase='wordpress_staged' and new.phase='activation_requested'
      or old.phase='activation_requested' and new.phase='live'
    )
    then raise exception 'SITE_DOMAIN_CONFLICT'; end if;
  return new;
end; $$;
create trigger site_domain_launch_immutable before update on site_admin_pilot.site_domain_launches for each row execute function site_admin_pilot.site_domain_launch_guard();
create function site_admin_pilot.site_domain_route_guard() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
  if exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where pool_id=old.pool_id and status in ('reserved','assigned')) then raise exception 'SITE_DOMAIN_CONFLICT'; end if;
  return new;
end; $$;
create trigger site_domain_pool_route_guard before update on site_admin_pilot.site_wordpress_pool_routes for each row execute function site_admin_pilot.site_domain_route_guard();
revoke all on function site_admin_pilot.site_domain_launch_begin(uuid,uuid,uuid,uuid,text,text,text),site_admin_pilot.site_domain_launch_guard(),site_admin_pilot.site_domain_route_guard() from public,anon,authenticated;
grant execute on function site_admin_pilot.site_domain_launch_begin(uuid,uuid,uuid,uuid,text,text,text),site_admin_pilot.site_domain_launch_guard(),site_admin_pilot.site_domain_route_guard() to service_role;
comment on table site_admin_pilot.site_domain_launches is 'Account-scoped immutable domain activation journal. Availability and local choice do not prove ownership. No purchase occurs in these functions.';
-- Never allocate a V3-only base to the domain launch flow. Same lock order and idempotency as the original reservation.
create or replace function site_admin_pilot.site_wordpress_pool_reserve(p_account_id uuid, p_actor_id uuid, p_idempotency_key uuid, p_request_hash text)
returns uuid language plpgsql security invoker set search_path = '' set lock_timeout = '2s' as $$
declare v_pool site_admin_pilot.site_wordpress_pool%rowtype; v_previous site_admin_pilot.site_wordpress_pool_assignments%rowtype; v_id uuid;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
  if p_idempotency_key is null or p_request_hash is null or p_request_hash !~ '^[a-f0-9]{64}$' then raise exception 'SITE_POOL_INVALID_REQUEST'; end if;
  -- Serialize operations for one establishment, including two distinct idempotency keys.
  perform 1 from public.inrcy_accounts where id = p_account_id for update;
  if not found then raise exception 'SITE_POOL_CONFLICT'; end if;
  perform 1 from public.inrcy_account_members where account_id = p_account_id and auth_user_id = p_actor_id for key share;
  if not found then raise exception 'SITE_POOL_CONFLICT'; end if;
  select * into v_previous from site_admin_pilot.site_wordpress_pool_assignments where account_id = p_account_id and idempotency_key = p_idempotency_key;
  if found then
    if v_previous.request_hash <> p_request_hash then raise exception 'SITE_POOL_CONFLICT'; end if;
    return v_previous.id;
  end if;
  if exists(select 1 from site_admin_pilot.site_wordpress_connections where account_id = p_account_id)
    or exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where account_id = p_account_id and status in ('reserved','assigned')) then raise exception 'SITE_POOL_CONFLICT'; end if;
  select u.* into v_pool from site_admin_pilot.site_wordpress_pool u
    where u.qualification_status = 'ready'
      and exists(select 1 from site_admin_pilot.site_wordpress_pool_routes r where r.pool_id=u.id and r.technical_url=u.technical_url and r.qualification_revision=u.qualification_revision and r.verified_at>=u.qualified_at)
      and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments a where a.pool_id = u.id and a.status in ('reserved','assigned'))
    order by u.id limit 1 for update of u skip locked;
  if not found then raise exception 'SITE_POOL_UNAVAILABLE'; end if;
  update site_admin_pilot.site_wordpress_pool set version = version + 1, updated_at = clock_timestamp() where id = v_pool.id returning * into v_pool;
  insert into site_admin_pilot.site_wordpress_pool_assignments(pool_id,account_id,actor_id,idempotency_key,request_hash,qualification_revision,pool_version,lease_expires_at)
    values(v_pool.id,p_account_id,p_actor_id,p_idempotency_key,p_request_hash,v_pool.qualification_revision,v_pool.version,clock_timestamp() + interval '2 minutes') returning id into v_id;
  return v_id;
end;
$$;
revoke all on function site_admin_pilot.site_wordpress_pool_reserve(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function site_admin_pilot.site_wordpress_pool_reserve(uuid,uuid,uuid,text) to service_role;
create function site_admin_pilot.site_wordpress_pool_domain_launch_allowed(p_account_id uuid,p_actor_id uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(select 1 from public.inrcy_account_members m where m.account_id=p_account_id and m.auth_user_id=p_actor_id)
    and (
      exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments a join site_admin_pilot.site_wordpress_pool u on u.id=a.pool_id
        join site_admin_pilot.site_wordpress_pool_routes r on r.pool_id=u.id and r.technical_url=u.technical_url and r.qualification_revision=u.qualification_revision and r.verified_at>=u.qualified_at
        where a.account_id=p_account_id and a.status='assigned' and u.qualification_status='ready' and a.qualification_revision=u.qualification_revision)
      or (not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments a where a.account_id=p_account_id and a.status in ('reserved','assigned'))
        and exists(select 1 from site_admin_pilot.site_wordpress_pool u join site_admin_pilot.site_wordpress_pool_routes r
          on r.pool_id=u.id and r.technical_url=u.technical_url and r.qualification_revision=u.qualification_revision and r.verified_at>=u.qualified_at
          where u.qualification_status='ready' and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments a where a.pool_id=u.id and a.status in ('reserved','assigned'))))
    );
$$;
revoke all on function site_admin_pilot.site_wordpress_pool_domain_launch_allowed(uuid,uuid) from public,anon,authenticated;
grant execute on function site_admin_pilot.site_wordpress_pool_domain_launch_allowed(uuid,uuid) to service_role;


-- SOURCE 20261208095906_site_wordpress_pool_publisher_maintenance.sql; SHA256 f5bb845e5023ad237d3751a32c7e40f9a1220df8f26a53919e3d0d2642d646dd
-- Offline draft: root reviews/applies the separately generated migration.
-- A maintenance fence holds a blank unit out of reserve while its assets change.
-- No credential is decrypted here; its ciphertext digest binds the preflight.
create function site_admin_pilot.site_wordpress_pool_begin_publisher_maintenance(
  p_pool_id uuid, p_expected_version integer, p_expected_qualification_revision integer,
  p_technical_url text, p_expected_fingerprint text, p_expected_proof jsonb,
  p_credential_sha256 text, p_operation_id uuid, p_old_manifest_sha256 text,
  p_manifest_sha256 text, p_maintenance_fingerprint text
) returns boolean language plpgsql security invoker set search_path = '' set lock_timeout = '2s' as $$
declare
  v_pool site_admin_pilot.site_wordpress_pool%rowtype;
  v_fingerprint text;
  v_marker jsonb;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
  if p_pool_id is null or p_operation_id is null
    or p_operation_id::text !~ '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
    or p_expected_version is null or p_expected_version not between 1 and 2147483645
    or p_expected_qualification_revision is null or p_expected_qualification_revision not between 1 and 2147483645
    or p_technical_url is null or length(p_technical_url) not between 10 and 2048
    or p_technical_url !~ '^https://[^[:space:]]+/$'
    or p_expected_fingerprint is null or p_expected_fingerprint !~ '^[a-f0-9]{64}$'
    or p_credential_sha256 is null or p_credential_sha256 !~ '^[a-f0-9]{64}$'
    or p_old_manifest_sha256 is null or p_old_manifest_sha256 !~ '^[a-f0-9]{64}$'
    or p_manifest_sha256 is null or p_manifest_sha256 !~ '^[a-f0-9]{64}$'
    or p_manifest_sha256 = p_old_manifest_sha256
    or p_maintenance_fingerprint is null or p_maintenance_fingerprint !~ '^[a-f0-9]{64}$'
    or p_expected_proof is null or jsonb_typeof(p_expected_proof) <> 'object'
    or length(p_expected_proof::text) > 4096
    or not (p_expected_proof @> '{"version":1,"backupVerified":true,"installationScopeVerified":true,"blankWordPressVerified":true,"exclusiveCredentialsVerified":true,"technicalUrlVerified":true}'::jsonb)
    or jsonb_typeof(p_expected_proof->'proofId') is distinct from 'string'
    or (p_expected_proof->>'proofId') !~ '^[a-zA-Z0-9._:-]{1,120}$'
    or p_expected_proof - array['version','proofId','backupVerified','installationScopeVerified','blankWordPressVerified','exclusiveCredentialsVerified','technicalUrlVerified'] <> '{}'::jsonb
  then raise exception 'SITE_POOL_INVALID_REQUEST'; end if;

  -- This exact newline-delimited profile is shared with the offline controller.
  -- Every variable component above is bounded and excludes line breaks.
  v_fingerprint := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.array_to_string(array[
    'inrcy-pool-publisher-maintenance-v1', p_pool_id::text, p_operation_id::text,
    p_technical_url, p_expected_version::text, p_expected_qualification_revision::text,
    p_expected_fingerprint, p_credential_sha256, p_old_manifest_sha256, p_manifest_sha256
  ], E'\n'), 'UTF8')), 'hex');
  if v_fingerprint is distinct from p_maintenance_fingerprint then raise exception 'SITE_POOL_INVALID_REQUEST'; end if;
  v_marker := jsonb_build_object(
    'version', 1, 'purpose', 'publisher_maintenance', 'operationId', p_operation_id::text,
    'poolId', p_pool_id::text, 'technicalUrl', p_technical_url,
    'expectedVersion', p_expected_version, 'expectedQualificationRevision', p_expected_qualification_revision,
    'previousFingerprint', p_expected_fingerprint, 'previousProof', p_expected_proof,
    'credentialCipherSha256', p_credential_sha256, 'oldManifestSha256', p_old_manifest_sha256,
    'manifestSha256', p_manifest_sha256, 'maintenanceFingerprint', v_fingerprint
  );

  -- Pool first is also reserve/assign/qualify/release's common lock order.
  -- reserve uses FOR UPDATE SKIP LOCKED, so it cannot allocate this unit here.
  select * into v_pool from site_admin_pilot.site_wordpress_pool where id = p_pool_id for update;
  if not found or v_pool.technical_url is distinct from p_technical_url
    or v_pool.qualification_revision is distinct from p_expected_qualification_revision
    or pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_pool.credential_enc, 'UTF8')), 'hex') is distinct from p_credential_sha256
  then raise exception 'SITE_POOL_CONFLICT'; end if;
  -- This controlled upgrade accepts no current or historical assignment.
  if exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where pool_id = p_pool_id)
  then raise exception 'SITE_POOL_CONFLICT'; end if;

  -- A lost reply is read/reconciled against the exact durable marker, not retried as a fresh operation.
  if v_pool.qualification_status = 'blocked' and v_pool.version = p_expected_version + 1
    and v_pool.qualification_fingerprint = v_fingerprint and v_pool.qualification_proof = v_marker
  then return true; end if;
  if v_pool.qualification_status <> 'ready' or v_pool.version is distinct from p_expected_version
    or v_pool.qualification_fingerprint is distinct from p_expected_fingerprint
    or v_pool.qualification_proof is distinct from p_expected_proof
  then raise exception 'SITE_POOL_CONFLICT'; end if;
  update site_admin_pilot.site_wordpress_pool set qualification_status = 'blocked',
    qualification_fingerprint = v_fingerprint, qualification_proof = v_marker,
    version = version + 1, updated_at = clock_timestamp() where id = p_pool_id;
  return true;
end;
$$;
revoke all on function site_admin_pilot.site_wordpress_pool_begin_publisher_maintenance(uuid,integer,integer,text,text,jsonb,text,uuid,text,text,text)
  from public, anon, authenticated, service_role;
grant execute on function site_admin_pilot.site_wordpress_pool_begin_publisher_maintenance(uuid,integer,integer,text,text,jsonb,text,uuid,text,text,text)
  to service_role;


-- SOURCE 20261208115753_site_shared_sql_pool.sql; SHA256 b1d4fd9845488e042f0c020e2cbee2dae55829fb6b5b1c1df021bca3d03af5ff
-- LOCAL ONLY. Control-plane state; no OVH/MySQL/DNS operation is executed by this SQL.
create table site_admin_pilot.site_sql_authorities (
 id uuid primary key default gen_random_uuid(), provider text not null check(provider='ovh-web-cloud-databases'),
 resource_key text not null unique, host text not null check(host~'^[a-z0-9.-]+$'), port integer not null check(port between 1 and 65535),
 namespace_mode text not null default 'unconfirmed' check(namespace_mode in('unconfirmed','database_per_site')),
 control_principal_hash text not null check(control_principal_hash~'^[a-f0-9]{64}$'),
 identity_fingerprint text not null check(identity_fingerprint~'^[a-f0-9]{64}$'),
 control_secret_ref text not null check(control_secret_ref='INRCY_WCD_CONTROL_CREDENTIALS'),
 state text not null default 'pending' check(state in('pending','verified','paused')),
 ownership_proof_hash text check(ownership_proof_hash~'^[a-f0-9]{64}$'), tls_verified boolean not null default false,
 target_free_slots integer not null default 14 check(target_free_slots between 1 and 100),
 max_parallel integer not null default 2 check(max_parallel between 1 and 2), max_slots integer not null check(max_slots>=target_free_slots and max_slots<=999),
 schema_budget_bytes bigint not null check(schema_budget_bytes>0), provider_quota_bytes bigint not null check(provider_quota_bytes>=schema_budget_bytes),
 schema_headroom_bytes bigint not null check(schema_headroom_bytes>=0 and schema_headroom_bytes<schema_budget_bytes),
 server_headroom_bytes bigint not null check(server_headroom_bytes>=0 and server_headroom_bytes<provider_quota_bytes),
 slot_budget_bytes bigint not null check(slot_budget_bytes>0), slot_table_budget integer not null check(slot_table_budget between 12 and 200),
 schema_table_limit integer not null check(schema_table_limit>=slot_table_budget),
 observed_schema_bytes bigint check(observed_schema_bytes>=0), observed_server_bytes bigint check(observed_server_bytes>=observed_schema_bytes),
 observed_tables integer check(observed_tables>=0), observed_at timestamptz, observation_proof_hash text check(observation_proof_hash~'^[a-f0-9]{64}$'),
 max_observation_age_seconds integer not null default 300 check(max_observation_age_seconds between 30 and 3600),
 version integer not null default 1, created_at timestamptz not null default now(),
 check(state<>'verified' or (ownership_proof_hash is not null and tls_verified and namespace_mode='database_per_site'))
);
create unique index site_sql_one_verified_authority on site_admin_pilot.site_sql_authorities((state)) where state='verified';
create table site_admin_pilot.site_sql_pool_slots (
 id uuid primary key default gen_random_uuid(), authority_id uuid not null references site_admin_pilot.site_sql_authorities(id) on delete restrict,
 operation_id uuid not null unique default gen_random_uuid(), prefix text not null check(prefix~'^inrcy_pool_[a-f0-9]{10}_$'), schema_name text not null check(schema_name~'^[A-Za-z0-9_]{1,48}$'),
 database_user text not null check(database_user~'^[A-Za-z0-9_]{1,48}$'),
 pool_id uuid unique references site_admin_pilot.site_wordpress_pool(id) on delete restrict,
 kind text not null default 'provision_blank' check(kind in('provision_blank','migrate_blank')),
 phase text not null default 'queued' check(phase in('queued','provisioning','verifying','reconciling','ready','blocked')),
 placement jsonb, native_proof jsonb, qualification_revision integer,
 budget_bytes bigint not null check(budget_bytes>0), table_budget integer not null check(table_budget>0),
 epoch integer not null default 0 check(epoch>=0), fence uuid, worker_id uuid, lease_expires_at timestamptz,
 version integer not null default 1, last_error_code text check(last_error_code~'^[A-Z_]{3,80}$'),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(authority_id,schema_name),unique(authority_id,database_user), unique(authority_id,schema_name,prefix),
 check((phase='queued') or (pool_id is not null) or phase in('provisioning','reconciling','blocked')),
 check(phase<>'ready' or(native_proof is not null and placement is not null and qualification_revision>0)),
 check(phase not in('provisioning','verifying','reconciling') or (fence is not null and worker_id is not null and lease_expires_at is not null))
);
create index site_sql_pool_work on site_admin_pilot.site_sql_pool_slots(authority_id,created_at,id) where phase in('queued','provisioning','verifying','reconciling');
create unique index site_sql_editor_identity_unique on site_admin_pilot.site_sql_pool_slots((native_proof->>'editorIdentityHash')) where native_proof is not null;
create unique index site_sql_editor_secret_unique on site_admin_pilot.site_sql_pool_slots((native_proof->>'editorApplicationPasswordHash')) where native_proof is not null;
create unique index site_sql_runtime_principal_unique on site_admin_pilot.site_sql_pool_slots((native_proof->>'sqlPrincipalIdentityHash')) where native_proof is not null;
create unique index site_sql_runtime_secret_unique on site_admin_pilot.site_sql_pool_slots((native_proof->>'sqlPasswordHash')) where native_proof is not null;
create table site_admin_pilot.site_sql_pool_refills (
 authority_id uuid not null references site_admin_pilot.site_sql_authorities(id), request_id uuid not null, result jsonb not null,
 created_at timestamptz not null default now(), primary key(authority_id,request_id)
);
create table site_admin_pilot.site_sql_pool_claims (
 worker_id uuid primary key, slot_id uuid not null references site_admin_pilot.site_sql_pool_slots(id), epoch integer not null,
 fence uuid not null, created_at timestamptz not null default now()
);
create table site_admin_pilot.site_sql_pool_demands (
 id uuid primary key default gen_random_uuid(), account_id uuid not null references public.inrcy_accounts(id), actor_id uuid references auth.users(id),
 idempotency_key uuid not null, request_hash text not null check(request_hash~'^[a-f0-9]{64}$'), project_hash text not null check(project_hash~'^[a-f0-9]{64}$'),
 status text not null default 'waiting' check(status in('waiting','reserved')), assignment_id uuid references site_admin_pilot.site_wordpress_pool_assignments(id),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(account_id,idempotency_key), check((status='reserved')=(assignment_id is not null))
);
create index site_sql_pool_waiting_demands on site_admin_pilot.site_sql_pool_demands(created_at,id) where status='waiting';
alter table site_admin_pilot.site_sql_authorities enable row level security;
alter table site_admin_pilot.site_sql_pool_slots enable row level security;
alter table site_admin_pilot.site_sql_pool_refills enable row level security;
alter table site_admin_pilot.site_sql_pool_demands enable row level security;
alter table site_admin_pilot.site_sql_pool_claims enable row level security;
revoke all on site_admin_pilot.site_sql_authorities,site_admin_pilot.site_sql_pool_slots,site_admin_pilot.site_sql_pool_refills,site_admin_pilot.site_sql_pool_demands,site_admin_pilot.site_sql_pool_claims from public,anon,authenticated,service_role;
grant select,insert,update on site_admin_pilot.site_sql_authorities,site_admin_pilot.site_sql_pool_slots,site_admin_pilot.site_sql_pool_refills,site_admin_pilot.site_sql_pool_demands,site_admin_pilot.site_sql_pool_claims to service_role;
create function site_admin_pilot.site_sql_pool_capacity(p_authority_id uuid,p_add_slots integer default 0) returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce((select a.state='verified' and a.tls_verified and a.observation_proof_hash is not null
  and a.observed_at<=now()+interval '5 seconds' and a.observed_at>now()-make_interval(secs=>a.max_observation_age_seconds)
  and p_add_slots>=0 and b.n+p_add_slots<=a.max_slots
  and greatest(a.observed_schema_bytes,b.bytes+p_add_slots*a.slot_budget_bytes)<=a.schema_budget_bytes-a.schema_headroom_bytes
  and a.observed_server_bytes+greatest(0,b.bytes+p_add_slots*a.slot_budget_bytes-a.observed_schema_bytes)<=a.provider_quota_bytes-a.server_headroom_bytes
  and greatest(a.observed_tables,b.tables+p_add_slots*a.slot_table_budget)<=a.schema_table_limit
 from site_admin_pilot.site_sql_authorities a cross join lateral(select count(*) n,coalesce(sum(s.budget_bytes),0) bytes,coalesce(sum(s.table_budget),0) tables from site_admin_pilot.site_sql_pool_slots s where s.authority_id=a.id)b
 where a.id=p_authority_id),false);
$$;
create function site_admin_pilot.site_sql_pool_slot_dto(p_slot site_admin_pilot.site_sql_pool_slots) returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('slotId',p_slot.id,'authorityId',p_slot.authority_id,'authorityFingerprint',a.identity_fingerprint,'operationId',p_slot.operation_id,
 'prefix',p_slot.prefix,'schemaName',p_slot.schema_name,'databaseUser',p_slot.database_user,'namespaceMode',a.namespace_mode,'poolId',p_slot.pool_id,'kind',p_slot.kind,'phase',p_slot.phase,'placement',p_slot.placement,'nativeProof',p_slot.native_proof,
 'epoch',p_slot.epoch,'fence',p_slot.fence,'leaseExpiresAt',p_slot.lease_expires_at,'version',p_slot.version)
 from site_admin_pilot.site_sql_authorities a where a.id=p_slot.authority_id;
$$;
create function site_admin_pilot.site_sql_pool_record_observation(p_authority_id uuid,p_expected_version integer,p_authority_fingerprint text,p_managed_bytes bigint,p_server_bytes bigint,p_tables integer,p_observed_at timestamptz,p_proof_hash text,p_tls_verified boolean)returns jsonb language plpgsql security invoker set search_path='' as $$
declare a site_admin_pilot.site_sql_authorities%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id for update;
 if not found or a.version is distinct from p_expected_version or a.identity_fingerprint is distinct from p_authority_fingerprint or p_tls_verified is distinct from true
  or p_managed_bytes is null or p_managed_bytes<0 or p_server_bytes is null or p_server_bytes<p_managed_bytes or p_tables is null or p_tables<0
  or p_observed_at is null or p_observed_at>clock_timestamp()+interval '5 seconds' or p_observed_at<clock_timestamp()-interval '60 seconds'
  or (a.observed_at is not null and p_observed_at<a.observed_at) or coalesce(p_proof_hash,'')!~'^[a-f0-9]{64}$' then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end if;
 update site_admin_pilot.site_sql_authorities set observed_schema_bytes=p_managed_bytes,observed_server_bytes=p_server_bytes,observed_tables=p_tables,observed_at=p_observed_at,observation_proof_hash=p_proof_hash,version=version+1 where id=a.id returning * into a;
 return jsonb_build_object('authorityId',a.id,'version',a.version,'observedAt',a.observed_at);
end;$$;
create function site_admin_pilot.site_sql_pool_slot_guard()returns trigger language plpgsql security invoker set search_path='' as $$
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if (new.id,new.authority_id,new.operation_id,new.prefix,new.schema_name,new.database_user,new.kind,new.budget_bytes,new.table_budget,new.created_at)
  is distinct from (old.id,old.authority_id,old.operation_id,old.prefix,old.schema_name,old.database_user,old.kind,old.budget_bytes,old.table_budget,old.created_at)
  or old.pool_id is not null and new.pool_id is distinct from old.pool_id or old.placement is not null and new.placement is distinct from old.placement
  or old.native_proof is not null and new.native_proof is distinct from old.native_proof or new.version<>old.version+1
  then raise exception 'SITE_SQL_CONFLICT';end if;
 return new;
end;$$;
create trigger site_sql_pool_scope_immutable before update on site_admin_pilot.site_sql_pool_slots for each row execute function site_admin_pilot.site_sql_pool_slot_guard();
create function site_admin_pilot.site_sql_pool_common_eligible(p_pool_id uuid,p_fresh_capacity boolean default true) returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from site_admin_pilot.site_sql_pool_slots s join site_admin_pilot.site_sql_authorities a on a.id=s.authority_id join site_admin_pilot.site_wordpress_pool u on u.id=s.pool_id
  join site_admin_pilot.site_wordpress_pool_routes r on r.pool_id=u.id and r.technical_url=u.technical_url and r.qualification_revision=u.qualification_revision and r.verified_at>=u.qualified_at
  where u.id=p_pool_id and s.phase='ready' and a.state='verified' and a.tls_verified and u.qualification_status='ready'
    and s.qualification_revision=u.qualification_revision and s.native_proof->>'authorityFingerprint'=a.identity_fingerprint
    and s.native_proof->>'prefix'=s.prefix and s.native_proof->>'schemaName'=s.schema_name and (not p_fresh_capacity or site_admin_pilot.site_sql_pool_capacity(a.id,0)));
$$;
create function site_admin_pilot.site_sql_pool_ensure(p_authority_id uuid,p_request_id uuid) returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare a site_admin_pilot.site_sql_authorities%rowtype; previous jsonb; free_count integer; inflight integer; desired integer; queued jsonb='[]'::jsonb; sid uuid; result jsonb; blocked boolean=false;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if p_request_id is null then raise exception 'SITE_SQL_INVALID_REQUEST'; end if;
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id for update;
 if not found then raise exception 'SITE_SQL_AUTHORITY_REQUIRED'; end if;
 select r.result into previous from site_admin_pilot.site_sql_pool_refills r where r.authority_id=a.id and request_id=p_request_id;
 if found then return previous; end if;
 select count(*) into free_count from site_admin_pilot.site_sql_pool_slots s where s.authority_id=a.id and site_admin_pilot.site_sql_pool_common_eligible(s.pool_id,false)
   and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.pool_id=s.pool_id and x.status in('reserved','assigned'));
 select count(*) into inflight from site_admin_pilot.site_sql_pool_slots s where s.authority_id=a.id and s.phase in('queued','provisioning','verifying','reconciling');
 desired=greatest(0,a.target_free_slots-free_count-inflight);
 for i in 1..desired loop
  if not site_admin_pilot.site_sql_pool_capacity(a.id,1) then blocked=true;exit; end if;
  sid=gen_random_uuid();
  insert into site_admin_pilot.site_sql_pool_slots(id,authority_id,prefix,schema_name,database_user,budget_bytes,table_budget) values(sid,a.id,'inrcy_pool_'||substr(replace(sid::text,'-',''),1,10)||'_','inrcy_site_'||substr(replace(sid::text,'-',''),1,10),'inrcy_s_'||substr(replace(sid::text,'-',''),1,10),a.slot_budget_bytes,a.slot_table_budget);
  queued=queued||jsonb_build_array(sid);
 end loop;
 result=jsonb_build_object('authorityId',a.id,'requestId',p_request_id,'readyFree',free_count,'inFlight',inflight,'targetFreeSlots',a.target_free_slots,'queuedSlotIds',queued,'capacityBlocked',blocked,'capacityFresh',site_admin_pilot.site_sql_pool_capacity(a.id,0));
 insert into site_admin_pilot.site_sql_pool_refills(authority_id,request_id,result)values(a.id,p_request_id,result);return result;
end;$$;
create function site_admin_pilot.site_sql_pool_claim(p_authority_id uuid,p_worker_id uuid) returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare a site_admin_pilot.site_sql_authorities%rowtype;s site_admin_pilot.site_sql_pool_slots%rowtype;c site_admin_pilot.site_sql_pool_claims%rowtype;n integer;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if p_worker_id is null then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id for update;
 if not found or not site_admin_pilot.site_sql_pool_capacity(a.id,0) then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
 select * into c from site_admin_pilot.site_sql_pool_claims where worker_id=p_worker_id;
 if found then
  select * into s from site_admin_pilot.site_sql_pool_slots where id=c.slot_id;
  if s.authority_id<>a.id or s.epoch<>c.epoch or s.fence<>c.fence or (s.phase<>'ready' and s.lease_expires_at<=clock_timestamp()) then raise exception 'SITE_SQL_LEASE_CONFLICT';end if;
  return site_admin_pilot.site_sql_pool_slot_dto(s);
 end if;
 select count(*) into n from site_admin_pilot.site_sql_pool_slots where authority_id=a.id and lease_expires_at>clock_timestamp() and phase in('provisioning','verifying','reconciling');
 if n>=a.max_parallel then return null;end if;
 select * into s from site_admin_pilot.site_sql_pool_slots where authority_id=a.id and (phase='queued' or (phase in('provisioning','verifying','reconciling') and lease_expires_at<=clock_timestamp())) order by case when phase='queued' then 1 else 0 end,created_at,id limit 1 for update skip locked;
 if not found then return null;end if;
 update site_admin_pilot.site_sql_pool_slots set phase=case when s.phase='queued' then 'provisioning' else 'reconciling' end,epoch=epoch+1,fence=gen_random_uuid(),worker_id=p_worker_id,lease_expires_at=clock_timestamp()+interval '2 minutes',version=version+1,updated_at=clock_timestamp() where id=s.id returning * into s;
 insert into site_admin_pilot.site_sql_pool_claims(worker_id,slot_id,epoch,fence)values(p_worker_id,s.id,s.epoch,s.fence);
 return site_admin_pilot.site_sql_pool_slot_dto(s);
end;$$;
create function site_admin_pilot.site_sql_pool_assert_lease(p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer) returns site_admin_pilot.site_sql_pool_slots language plpgsql security invoker set search_path='' as $$
declare s site_admin_pilot.site_sql_pool_slots%rowtype;aid uuid;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 select authority_id into aid from site_admin_pilot.site_sql_pool_slots where id=p_slot_id;
 perform 1 from site_admin_pilot.site_sql_authorities where id=aid for update;
 select * into s from site_admin_pilot.site_sql_pool_slots where id=p_slot_id for update;
 if not found or s.epoch is distinct from p_epoch or s.fence is distinct from p_fence or s.version is distinct from p_expected_version or s.lease_expires_at is null or s.lease_expires_at<=clock_timestamp() or s.phase not in('provisioning','verifying','reconciling') then raise exception 'SITE_SQL_LEASE_CONFLICT';end if;
 return s;
end;$$;
create function site_admin_pilot.site_sql_pool_renew(p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer) returns jsonb language plpgsql security invoker set search_path='' as $$
declare s site_admin_pilot.site_sql_pool_slots%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 s=site_admin_pilot.site_sql_pool_assert_lease(p_slot_id,p_epoch,p_fence,p_expected_version);
 update site_admin_pilot.site_sql_pool_slots set lease_expires_at=clock_timestamp()+interval '2 minutes',version=version+1,updated_at=clock_timestamp() where id=s.id returning * into s;return site_admin_pilot.site_sql_pool_slot_dto(s);
end;$$;
create function site_admin_pilot.site_sql_pool_bind_placement(p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer,p_placement jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare s site_admin_pilot.site_sql_pool_slots%rowtype;pid uuid;num integer;u site_admin_pilot.site_wordpress_pool%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 s=site_admin_pilot.site_sql_pool_assert_lease(p_slot_id,p_epoch,p_fence,p_expected_version);
 if s.kind='provision_blank' and (p_placement->>'hostingKey' is distinct from 'inrcyew.cluster100.hosting.ovh.net' or p_placement->>'root' is distinct from '/home/inrcyew/inrcy-site-'||s.id::text or p_placement->>'technicalUrl' is distinct from 'https://s-'||replace(s.id::text,'-','')||'.inrcy.fr/')then raise exception 'SITE_SQL_PLACEMENT_REQUIRED';end if;
 if jsonb_typeof(p_placement) is distinct from 'object' or p_placement-array['root','technicalUrl','hostingKey','proofHash','resourceKey']<>'{}'::jsonb
  or not(p_placement ?& array['root','technicalUrl','hostingKey','proofHash','resourceKey'])
  or coalesce(p_placement->>'root','')!~'^/home/[a-z0-9]+/[a-zA-Z0-9_/-]+$' or position('..' in p_placement->>'root')>0
  or coalesce(p_placement->>'technicalUrl','')!~'^https://[a-z0-9.-]+/$' or coalesce(p_placement->>'hostingKey','')!~'^[a-z0-9.-]+$'
  or coalesce(p_placement->>'proofHash','')!~'^[a-f0-9]{64}$' or coalesce(p_placement->>'resourceKey','')!~'^[a-f0-9]{64}$' then raise exception 'SITE_SQL_PLACEMENT_REQUIRED';end if;
 if s.placement is not null then if s.placement<>p_placement then raise exception 'SITE_SQL_CONFLICT';end if;return site_admin_pilot.site_sql_pool_slot_dto(s);end if;
 if s.pool_id is null then
  select coalesce(max(substring(display_name from 6)::integer),0)+1 into num from site_admin_pilot.site_wordpress_pool;
  if num>999 then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
  insert into site_admin_pilot.site_wordpress_pool(display_name,resource_key,technical_url)values('Base '||num,p_placement->>'resourceKey',p_placement->>'technicalUrl')returning id into pid;
 else
  select * into u from site_admin_pilot.site_wordpress_pool where id=s.pool_id for update;
  if not found or u.technical_url<>p_placement->>'technicalUrl' or u.resource_key<>p_placement->>'resourceKey' or u.qualification_status='ready' or exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where pool_id=u.id) then raise exception 'SITE_SQL_CONFLICT';end if;pid=s.pool_id;
 end if;
 update site_admin_pilot.site_sql_pool_slots set pool_id=pid,placement=p_placement,version=version+1,updated_at=clock_timestamp() where id=s.id returning * into s;return site_admin_pilot.site_sql_pool_slot_dto(s);
end;$$;
create function site_admin_pilot.site_sql_pool_transition(p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer,p_next text,p_proof jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare s site_admin_pilot.site_sql_pool_slots%rowtype;a site_admin_pilot.site_sql_authorities%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 s=site_admin_pilot.site_sql_pool_assert_lease(p_slot_id,p_epoch,p_fence,p_expected_version);select * into a from site_admin_pilot.site_sql_authorities where id=s.authority_id;
 if p_next is null or p_next not in('provisioning','verifying','reconciling','blocked') or jsonb_typeof(p_proof) is distinct from 'object' then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 if not(s.phase='provisioning' and p_next in('verifying','reconciling','blocked') or s.phase='verifying' and p_next in('reconciling','blocked') or s.phase='reconciling' and p_next in('provisioning','verifying','blocked')) then raise exception 'SITE_SQL_CONFLICT';end if;
 if p_next='provisioning' and (coalesce(p_proof->>'inspection','')not in('absent','resumable') or p_proof->>'operationId' is distinct from s.operation_id::text or coalesce(p_proof->>'proofHash','')!~'^[a-f0-9]{64}$'
  or p_proof->>'inspection'='resumable' and (coalesce(p_proof->>'nativeRevision','')!~'^[1-9][0-9]{0,8}$' or coalesce(p_proof->>'installationHash','')!~'^[a-f0-9]{64}$')) then raise exception 'SITE_SQL_RECONCILIATION_REQUIRED';end if;
 if p_next='verifying' and (s.pool_id is null or s.placement is null or p_proof->>'authorityFingerprint' is distinct from a.identity_fingerprint or p_proof->>'prefix' is distinct from s.prefix or p_proof->>'schemaName' is distinct from s.schema_name or p_proof->>'databaseUser' is distinct from s.database_user or p_proof->>'operationId' is distinct from s.operation_id::text or coalesce(p_proof->>'proofHash','')!~'^[a-f0-9]{64}$' or coalesce(p_proof->>'installationHash','')!~'^[a-f0-9]{64}$'
  or not(p_proof @> '{"blankVerified":true,"namespaceVerified":true,"tlsVerified":true,"publisherV4Verified":true,"exclusiveCredentialsVerified":true,"databaseCredentialsScopedVerified":true}'::jsonb)
  or coalesce(p_proof->>'sqlPrincipalIdentityHash','')!~'^[a-f0-9]{64}$' or p_proof->>'sqlPrincipalIdentityHash'=a.control_principal_hash or coalesce(p_proof->>'sqlPasswordHash','')!~'^[a-f0-9]{64}$'
  or coalesce(p_proof->>'editorIdentityHash','')!~'^[a-f0-9]{64}$' or coalesce(p_proof->>'editorApplicationPasswordHash','')!~'^[a-f0-9]{64}$') then raise exception 'SITE_SQL_NATIVE_PROOF_REQUIRED';end if;
 update site_admin_pilot.site_sql_pool_slots set phase=p_next,native_proof=case when p_next='verifying' then p_proof else native_proof end,version=version+1,updated_at=clock_timestamp() where id=s.id returning * into s;return site_admin_pilot.site_sql_pool_slot_dto(s);
end;$$;
create function site_admin_pilot.site_sql_pool_publish_ready(p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer,p_qualification_revision integer) returns jsonb language plpgsql security invoker set search_path='' as $$
declare s site_admin_pilot.site_sql_pool_slots%rowtype;u site_admin_pilot.site_wordpress_pool%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 s=site_admin_pilot.site_sql_pool_assert_lease(p_slot_id,p_epoch,p_fence,p_expected_version);
 select * into u from site_admin_pilot.site_wordpress_pool where id=s.pool_id for update;
 if s.phase<>'verifying' or s.native_proof is null or u.qualification_status<>'ready' or u.qualification_revision is distinct from p_qualification_revision
  or u.qualification_fingerprint is distinct from s.native_proof->>'proofHash' or u.technical_url is distinct from s.placement->>'technicalUrl'
  or exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where pool_id=u.id)
  or not exists(select 1 from site_admin_pilot.site_wordpress_pool_routes r where r.pool_id=u.id and r.technical_url=u.technical_url and r.qualification_revision=u.qualification_revision and r.verified_at>=u.qualified_at)
  or not site_admin_pilot.site_sql_pool_capacity(s.authority_id,0) then raise exception 'SITE_SQL_NOT_READY';end if;
 update site_admin_pilot.site_sql_pool_slots set phase='ready',qualification_revision=u.qualification_revision,lease_expires_at=null,version=version+1,updated_at=clock_timestamp() where id=s.id returning * into s;return site_admin_pilot.site_sql_pool_slot_dto(s);
end;$$;
create function site_admin_pilot.site_sql_pool_record_route(p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer,p_base_identity text) returns boolean language plpgsql security invoker set search_path='' as $$
declare s site_admin_pilot.site_sql_pool_slots%rowtype;u site_admin_pilot.site_wordpress_pool%rowtype;root_name text;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 s=site_admin_pilot.site_sql_pool_assert_lease(p_slot_id,p_epoch,p_fence,p_expected_version);select * into u from site_admin_pilot.site_wordpress_pool where id=s.pool_id for update;
 root_name=regexp_replace(s.placement->>'root','^/home/[^/]+/','');
 if s.phase<>'verifying' or s.native_proof is null or u.qualification_status<>'ready' or u.qualification_fingerprint is distinct from s.native_proof->>'proofHash'
  or coalesce(p_base_identity,'')!~'^[a-f0-9]{64}$' or root_name!~'^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$'
  or exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where pool_id=u.id) then raise exception 'SITE_SQL_NOT_READY';end if;
 insert into site_admin_pilot.site_wordpress_pool_routes(pool_id,technical_url,qualification_revision,ovh_service_name,document_root,base_identity,installation_fingerprint,verified_at)
 values(u.id,u.technical_url,u.qualification_revision,s.placement->>'hostingKey',root_name,p_base_identity,s.native_proof->>'installationHash',clock_timestamp())
 on conflict(pool_id) do update set technical_url=excluded.technical_url,qualification_revision=excluded.qualification_revision,ovh_service_name=excluded.ovh_service_name,document_root=excluded.document_root,base_identity=excluded.base_identity,installation_fingerprint=excluded.installation_fingerprint,verified_at=excluded.verified_at;
 return true;
end;$$;
-- Approved migration candidates are limited to the fourteen blank installations and zero assignment history.
create function site_admin_pilot.site_sql_pool_import_candidate(p_authority_id uuid,p_pool_id uuid,p_prefix text,p_schema_name text,p_database_user text) returns uuid language plpgsql security invoker set search_path='' as $$
declare a site_admin_pilot.site_sql_authorities%rowtype;u site_admin_pilot.site_wordpress_pool%rowtype;sid uuid;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id for update;
 select * into u from site_admin_pilot.site_wordpress_pool where id=p_pool_id for update;
 if not found or u.display_name!~'^Base ([1-9]|1[0-4])$' or coalesce(p_prefix,'')!~'^inrcy_pool_[a-f0-9]{10}_$' or coalesce(p_schema_name,'')!~'^[A-Za-z0-9_]{1,48}$' or coalesce(p_database_user,'')!~'^[A-Za-z0-9_]{1,48}$' or exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where pool_id=u.id) then raise exception 'SITE_SQL_MIGRATION_SCOPE_REQUIRED';end if;
 select id into sid from site_admin_pilot.site_sql_pool_slots where pool_id=p_pool_id;
 if found then if not exists(select 1 from site_admin_pilot.site_sql_pool_slots where id=sid and authority_id=a.id and prefix=p_prefix and schema_name=p_schema_name and database_user=p_database_user)then raise exception 'SITE_SQL_CONFLICT';end if;return sid;end if;
 if not site_admin_pilot.site_sql_pool_capacity(a.id,1) then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
 update site_admin_pilot.site_wordpress_pool set qualification_status='blocked',version=version+1,updated_at=clock_timestamp() where id=u.id;
 insert into site_admin_pilot.site_sql_pool_slots(authority_id,pool_id,prefix,schema_name,database_user,kind,budget_bytes,table_budget)values(a.id,u.id,p_prefix,p_schema_name,p_database_user,'migrate_blank',a.slot_budget_bytes,a.slot_table_budget)returning id into sid;return sid;
end;$$;
-- Same reserve RPC, strengthened to the common SQL authority. Lock authority BEFORE account/pool to match provisioning.
create or replace function site_admin_pilot.site_wordpress_pool_reserve(p_account_id uuid,p_actor_id uuid,p_idempotency_key uuid,p_request_hash text)returns uuid language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare u site_admin_pilot.site_wordpress_pool%rowtype;old site_admin_pilot.site_wordpress_pool_assignments%rowtype;sid uuid;aid uuid;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 select id into aid from site_admin_pilot.site_sql_authorities where state='verified' for update;
 if p_idempotency_key is null or coalesce(p_request_hash,'')!~'^[a-f0-9]{64}$' then raise exception 'SITE_POOL_INVALID_REQUEST';end if;
 perform 1 from public.inrcy_accounts where id=p_account_id for update;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 perform 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id for key share;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 select * into old from site_admin_pilot.site_wordpress_pool_assignments where account_id=p_account_id and idempotency_key=p_idempotency_key;
 if found then if old.request_hash<>p_request_hash then raise exception 'SITE_POOL_CONFLICT';end if;return old.id;end if;
 if exists(select 1 from site_admin_pilot.site_wordpress_connections where account_id=p_account_id) or exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where account_id=p_account_id and status in('reserved','assigned')) then raise exception 'SITE_POOL_CONFLICT';end if;
 select p.* into u from site_admin_pilot.site_wordpress_pool p where site_admin_pilot.site_sql_pool_common_eligible(p.id,true) and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments a where a.pool_id=p.id and a.status in('reserved','assigned')) order by p.id limit 1 for update of p skip locked;
 if not found then raise exception 'SITE_POOL_UNAVAILABLE';end if;
 update site_admin_pilot.site_wordpress_pool set version=version+1,updated_at=clock_timestamp() where id=u.id returning * into u;
 insert into site_admin_pilot.site_wordpress_pool_assignments(pool_id,account_id,actor_id,idempotency_key,request_hash,qualification_revision,pool_version,lease_expires_at)values(u.id,p_account_id,p_actor_id,p_idempotency_key,p_request_hash,u.qualification_revision,u.version,clock_timestamp()+interval '2 minutes')returning id into sid;return sid;
end;$$;
create function site_admin_pilot.site_sql_pool_refill_on_reservation()returns trigger language plpgsql security invoker set search_path='' as $$
declare aid uuid;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 select authority_id into aid from site_admin_pilot.site_sql_pool_slots where pool_id=new.pool_id;
 if aid is not null then perform site_admin_pilot.site_sql_pool_ensure(aid,new.id);end if;return new;
end;$$;
create trigger site_sql_pool_refill_consumed after insert on site_admin_pilot.site_wordpress_pool_assignments for each row when(new.status in('reserved','assigned')) execute function site_admin_pilot.site_sql_pool_refill_on_reservation();
create function site_admin_pilot.site_sql_pool_request(p_account_id uuid,p_actor_id uuid,p_idempotency_key uuid,p_request_hash text,p_project_hash text)returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare d site_admin_pilot.site_sql_pool_demands%rowtype;aid uuid;sid uuid;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 select id into aid from site_admin_pilot.site_sql_authorities where state='verified' for update;
 perform 1 from public.inrcy_accounts where id=p_account_id for update;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 perform 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id for key share;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 if p_idempotency_key is null or coalesce(p_request_hash,'')!~'^[a-f0-9]{64}$' or coalesce(p_project_hash,'')!~'^[a-f0-9]{64}$' then raise exception 'SITE_POOL_INVALID_REQUEST';end if;
 select * into d from site_admin_pilot.site_sql_pool_demands where account_id=p_account_id and idempotency_key=p_idempotency_key for update;
 if found then if d.request_hash<>p_request_hash or d.project_hash<>p_project_hash then raise exception 'SITE_POOL_CONFLICT';end if;
 else insert into site_admin_pilot.site_sql_pool_demands(account_id,actor_id,idempotency_key,request_hash,project_hash)values(p_account_id,p_actor_id,p_idempotency_key,p_request_hash,p_project_hash)returning * into d;end if;
 if d.status='waiting' then
  begin sid=site_admin_pilot.site_wordpress_pool_reserve(p_account_id,p_actor_id,p_idempotency_key,p_request_hash);
   update site_admin_pilot.site_sql_pool_demands set status='reserved',assignment_id=sid,updated_at=clock_timestamp() where id=d.id returning * into d;
  exception when raise_exception then if sqlerrm<>'SITE_POOL_UNAVAILABLE' then raise;end if;end;
  if aid is not null then perform site_admin_pilot.site_sql_pool_ensure(aid,d.id);end if;
 end if;
 return jsonb_build_object('id',d.id,'status',d.status,'projectHash',d.project_hash,'assignmentId',d.assignment_id);
end;$$;
create or replace function site_admin_pilot.site_wordpress_pool_domain_launch_allowed(p_account_id uuid,p_actor_id uuid)returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id) and (
 exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments a where a.account_id=p_account_id and a.status='assigned' and site_admin_pilot.site_sql_pool_common_eligible(a.pool_id,false))
 or (not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where account_id=p_account_id and status in('reserved','assigned')) and exists(select 1 from site_admin_pilot.site_sql_authorities a where a.state='verified' and site_admin_pilot.site_sql_pool_capacity(a.id,0) and (
  site_admin_pilot.site_sql_pool_capacity(a.id,1) or exists(select 1 from site_admin_pilot.site_sql_pool_slots s where s.authority_id=a.id and s.phase in('queued','provisioning','verifying','reconciling'))
  or exists(select 1 from site_admin_pilot.site_wordpress_pool u where site_admin_pilot.site_sql_pool_common_eligible(u.id,true) and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.pool_id=u.id and x.status in('reserved','assigned')))))));
$$;
-- All newly created RPCs are private internal functions, never a browser configuration surface.
do $$declare f record;begin
 for f in select p.oid::regprocedure name from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='site_admin_pilot' and p.proname like 'site_sql_pool_%' loop
  execute 'revoke all on function '||f.name||' from public,anon,authenticated';execute 'grant execute on function '||f.name||' to service_role';
 end loop;
end;$$;
revoke all on function site_admin_pilot.site_wordpress_pool_reserve(uuid,uuid,uuid,text),site_admin_pilot.site_wordpress_pool_domain_launch_allowed(uuid,uuid) from public,anon,authenticated;
grant execute on function site_admin_pilot.site_wordpress_pool_reserve(uuid,uuid,uuid,text),site_admin_pilot.site_wordpress_pool_domain_launch_allowed(uuid,uuid) to service_role;
comment on table site_admin_pilot.site_sql_authorities is 'One internal WCD instance/subscription, separate SQL database and SQL runtime principal per site. Database schemas incur no per-site subscription. Existing clients migrate only under a separate reviewed manifest, never via blank pool import. Server capacity includes all legacy databases.';


-- SOURCE 20261208143026_site_sql_credential_policy_v2.sql; SHA256 d1a6b7963ae49eb1ce9b3dfe6f26e655d55ea1a12e25c80b16261d524c63498a
-- Proposal only. No secret, installation or hosted migration is executed by this file.
-- Old rows remain policy1 with their original identities/proofs; only newly ensured slots use policy2.
alter table site_admin_pilot.site_sql_pool_slots add column sql_credential_policy_version smallint not null default 1;
alter table site_admin_pilot.site_sql_pool_slots alter column sql_credential_policy_version set default 2;
alter table site_admin_pilot.site_sql_pool_slots add column sql_namespace_binding_hash text check(sql_namespace_binding_hash ~ '^[a-f0-9]{64}$');
create function site_admin_pilot.site_sql_namespace_binding_v2(p_slot uuid,p_authority uuid,p_operation uuid,p_schema text,p_user text,p_prefix text,p_root text,p_url text,p_hosting text,p_resource text)
returns text language sql immutable strict security invoker set search_path='' as $$
 select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
  'inrcy-sql-namespace-v2'||chr(10)||p_authority::text||chr(10)||p_slot::text||chr(10)||p_operation::text||chr(10)||p_schema||chr(10)||p_user||chr(10)||p_prefix||chr(10)||p_root||chr(10)||p_url||chr(10)||p_hosting||chr(10)||p_resource,'UTF8')),'hex');
$$;
revoke all on function site_admin_pilot.site_sql_namespace_binding_v2(uuid,uuid,uuid,text,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function site_admin_pilot.site_sql_namespace_binding_v2(uuid,uuid,uuid,text,text,text,text,text,text,text) to service_role;
alter table site_admin_pilot.site_sql_pool_slots add constraint site_sql_slot_credential_policy_v2 check(
 (sql_credential_policy_version=1 and sql_namespace_binding_hash is null)
 or (sql_credential_policy_version=2 and kind='provision_blank' and database_user ~ '^inrcy_s_[a-f0-9]{8}$'
  and database_user='inrcy_s_'||substr(prefix,12,8) and schema_name='inrcy_site_'||substr(prefix,12,10)
  and ((placement is null and sql_namespace_binding_hash is null)
   or (placement is not null and sql_namespace_binding_hash is not null and sql_namespace_binding_hash is not distinct from site_admin_pilot.site_sql_namespace_binding_v2(id,authority_id,operation_id,schema_name,database_user,prefix,placement->>'root',placement->>'technicalUrl',placement->>'hostingKey',placement->>'resourceKey'))))
);
create or replace function site_admin_pilot.site_sql_pool_slot_dto(p_slot site_admin_pilot.site_sql_pool_slots) returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('slotId',p_slot.id,'authorityId',p_slot.authority_id,'authorityFingerprint',a.identity_fingerprint,'operationId',p_slot.operation_id,
 'prefix',p_slot.prefix,'schemaName',p_slot.schema_name,'databaseUser',p_slot.database_user,'namespaceMode',a.namespace_mode,'poolId',p_slot.pool_id,'kind',p_slot.kind,'phase',p_slot.phase,'placement',p_slot.placement,'nativeProof',p_slot.native_proof,
 'sqlCredentialPolicyVersion',p_slot.sql_credential_policy_version,'sqlNamespaceBindingHash',p_slot.sql_namespace_binding_hash,'epoch',p_slot.epoch,'fence',p_slot.fence,'leaseExpiresAt',p_slot.lease_expires_at,'version',p_slot.version)
 from site_admin_pilot.site_sql_authorities a where a.id=p_slot.authority_id;
$$;
create or replace function site_admin_pilot.site_sql_pool_slot_guard()returns trigger language plpgsql security invoker set search_path='' as $$
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if (new.id,new.authority_id,new.operation_id,new.prefix,new.schema_name,new.database_user,new.kind,new.budget_bytes,new.table_budget,new.created_at)
  is distinct from (old.id,old.authority_id,old.operation_id,old.prefix,old.schema_name,old.database_user,old.kind,old.budget_bytes,old.table_budget,old.created_at)
  or new.sql_credential_policy_version is distinct from old.sql_credential_policy_version or old.sql_namespace_binding_hash is not null and new.sql_namespace_binding_hash is distinct from old.sql_namespace_binding_hash
  or old.pool_id is not null and new.pool_id is distinct from old.pool_id or old.placement is not null and new.placement is distinct from old.placement
  or old.native_proof is not null and new.native_proof is distinct from old.native_proof or new.version<>old.version+1
  then raise exception 'SITE_SQL_CONFLICT';end if;
 return new;
end;$$;
create or replace function site_admin_pilot.site_sql_pool_ensure(p_authority_id uuid,p_request_id uuid) returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare a site_admin_pilot.site_sql_authorities%rowtype; previous jsonb; free_count integer; inflight integer; desired integer; queued jsonb='[]'::jsonb; sid uuid; result jsonb; blocked boolean=false;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if p_request_id is null then raise exception 'SITE_SQL_INVALID_REQUEST'; end if;
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id for update;
 if not found then raise exception 'SITE_SQL_AUTHORITY_REQUIRED'; end if;
 select r.result into previous from site_admin_pilot.site_sql_pool_refills r where r.authority_id=a.id and request_id=p_request_id;
 if found then return previous; end if;
 select count(*) into free_count from site_admin_pilot.site_sql_pool_slots s where s.authority_id=a.id and site_admin_pilot.site_sql_pool_common_eligible(s.pool_id,false)
   and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.pool_id=s.pool_id and x.status in('reserved','assigned'));
 select count(*) into inflight from site_admin_pilot.site_sql_pool_slots s where s.authority_id=a.id and s.phase in('queued','provisioning','verifying','reconciling');
 desired=greatest(0,a.target_free_slots-free_count-inflight);
 for i in 1..desired loop
  if not site_admin_pilot.site_sql_pool_capacity(a.id,1) then blocked=true;exit; end if;
  sid=gen_random_uuid();
  if exists(select 1 from site_admin_pilot.site_sql_pool_slots where authority_id=a.id and database_user='inrcy_s_'||substr(replace(sid::text,'-',''),1,8))then raise exception 'SITE_SQL_NAMESPACE_COLLISION';end if;
  insert into site_admin_pilot.site_sql_pool_slots(id,authority_id,prefix,schema_name,database_user,sql_credential_policy_version,budget_bytes,table_budget) values(sid,a.id,'inrcy_pool_'||substr(replace(sid::text,'-',''),1,10)||'_','inrcy_site_'||substr(replace(sid::text,'-',''),1,10),'inrcy_s_'||substr(replace(sid::text,'-',''),1,8),2,a.slot_budget_bytes,a.slot_table_budget);
  queued=queued||jsonb_build_array(sid);
 end loop;
 result=jsonb_build_object('authorityId',a.id,'requestId',p_request_id,'readyFree',free_count,'inFlight',inflight,'targetFreeSlots',a.target_free_slots,'queuedSlotIds',queued,'capacityBlocked',blocked,'capacityFresh',site_admin_pilot.site_sql_pool_capacity(a.id,0));
 insert into site_admin_pilot.site_sql_pool_refills(authority_id,request_id,result)values(a.id,p_request_id,result);return result;
end;$$;
create or replace function site_admin_pilot.site_sql_pool_bind_placement(p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer,p_placement jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare s site_admin_pilot.site_sql_pool_slots%rowtype;pid uuid;num integer;u site_admin_pilot.site_wordpress_pool%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 s=site_admin_pilot.site_sql_pool_assert_lease(p_slot_id,p_epoch,p_fence,p_expected_version);
 if s.kind='provision_blank' and (p_placement->>'hostingKey' is distinct from 'inrcyew.cluster100.hosting.ovh.net' or p_placement->>'root' is distinct from '/home/inrcyew/inrcy-site-'||s.id::text or p_placement->>'technicalUrl' is distinct from 'https://s-'||replace(s.id::text,'-','')||'.inrcy.fr/')then raise exception 'SITE_SQL_PLACEMENT_REQUIRED';end if;
 if jsonb_typeof(p_placement) is distinct from 'object' or p_placement-array['root','technicalUrl','hostingKey','proofHash','resourceKey']<>'{}'::jsonb
  or not(p_placement ?& array['root','technicalUrl','hostingKey','proofHash','resourceKey'])
  or coalesce(p_placement->>'root','')!~'^/home/[a-z0-9]+/[a-zA-Z0-9_/-]+$' or position('..' in p_placement->>'root')>0
  or coalesce(p_placement->>'technicalUrl','')!~'^https://[a-z0-9.-]+/$' or coalesce(p_placement->>'hostingKey','')!~'^[a-z0-9.-]+$'
  or coalesce(p_placement->>'proofHash','')!~'^[a-f0-9]{64}$' or coalesce(p_placement->>'resourceKey','')!~'^[a-f0-9]{64}$' then raise exception 'SITE_SQL_PLACEMENT_REQUIRED';end if;
 if s.placement is not null then if s.placement<>p_placement then raise exception 'SITE_SQL_CONFLICT';end if;return site_admin_pilot.site_sql_pool_slot_dto(s);end if;
 if s.pool_id is null then
  select coalesce(max(substring(display_name from 6)::integer),0)+1 into num from site_admin_pilot.site_wordpress_pool;
  if num>999 then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
  insert into site_admin_pilot.site_wordpress_pool(display_name,resource_key,technical_url)values('Base '||num,p_placement->>'resourceKey',p_placement->>'technicalUrl')returning id into pid;
 else
  select * into u from site_admin_pilot.site_wordpress_pool where id=s.pool_id for update;
  if not found or u.technical_url<>p_placement->>'technicalUrl' or u.resource_key<>p_placement->>'resourceKey' or u.qualification_status='ready' or exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where pool_id=u.id) then raise exception 'SITE_SQL_CONFLICT';end if;pid=s.pool_id;
 end if;
 update site_admin_pilot.site_sql_pool_slots set pool_id=pid,placement=p_placement,sql_namespace_binding_hash=case when s.sql_credential_policy_version=2 then site_admin_pilot.site_sql_namespace_binding_v2(s.id,s.authority_id,s.operation_id,s.schema_name,s.database_user,s.prefix,p_placement->>'root',p_placement->>'technicalUrl',p_placement->>'hostingKey',p_placement->>'resourceKey')else null end,version=version+1,updated_at=clock_timestamp() where id=s.id returning * into s;return site_admin_pilot.site_sql_pool_slot_dto(s);
end;$$;
create or replace function site_admin_pilot.site_sql_pool_transition(p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer,p_next text,p_proof jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare s site_admin_pilot.site_sql_pool_slots%rowtype;a site_admin_pilot.site_sql_authorities%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 s=site_admin_pilot.site_sql_pool_assert_lease(p_slot_id,p_epoch,p_fence,p_expected_version);select * into a from site_admin_pilot.site_sql_authorities where id=s.authority_id;
 if p_next is null or p_next not in('provisioning','verifying','reconciling','blocked') or jsonb_typeof(p_proof) is distinct from 'object' then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 if not(s.phase='provisioning' and p_next in('verifying','reconciling','blocked') or s.phase='verifying' and p_next in('reconciling','blocked') or s.phase='reconciling' and p_next in('provisioning','verifying','blocked')) then raise exception 'SITE_SQL_CONFLICT';end if;
 if p_next='provisioning' and (coalesce(p_proof->>'inspection','')not in('absent','resumable') or p_proof->>'operationId' is distinct from s.operation_id::text or coalesce(p_proof->>'proofHash','')!~'^[a-f0-9]{64}$'
  or p_proof->>'inspection'='resumable' and (coalesce(p_proof->>'nativeRevision','')!~'^[1-9][0-9]{0,8}$' or coalesce(p_proof->>'installationHash','')!~'^[a-f0-9]{64}$')) then raise exception 'SITE_SQL_RECONCILIATION_REQUIRED';end if;
 if p_next='verifying' and s.sql_credential_policy_version=2 and (p_proof->'sqlCredentialPolicyVersion' is distinct from '2'::jsonb or p_proof->>'sqlNamespaceBindingHash' is distinct from s.sql_namespace_binding_hash or s.sql_namespace_binding_hash is null)then raise exception 'SITE_SQL_NATIVE_PROOF_REQUIRED';end if;
 if p_next='verifying' and (s.pool_id is null or s.placement is null or p_proof->>'authorityFingerprint' is distinct from a.identity_fingerprint or p_proof->>'prefix' is distinct from s.prefix or p_proof->>'schemaName' is distinct from s.schema_name or p_proof->>'databaseUser' is distinct from s.database_user or p_proof->>'operationId' is distinct from s.operation_id::text or coalesce(p_proof->>'proofHash','')!~'^[a-f0-9]{64}$' or coalesce(p_proof->>'installationHash','')!~'^[a-f0-9]{64}$'
  or not(p_proof @> '{"blankVerified":true,"namespaceVerified":true,"tlsVerified":true,"publisherV4Verified":true,"exclusiveCredentialsVerified":true,"databaseCredentialsScopedVerified":true}'::jsonb)
  or coalesce(p_proof->>'sqlPrincipalIdentityHash','')!~'^[a-f0-9]{64}$' or p_proof->>'sqlPrincipalIdentityHash'=a.control_principal_hash or coalesce(p_proof->>'sqlPasswordHash','')!~'^[a-f0-9]{64}$'
  or coalesce(p_proof->>'editorIdentityHash','')!~'^[a-f0-9]{64}$' or coalesce(p_proof->>'editorApplicationPasswordHash','')!~'^[a-f0-9]{64}$') then raise exception 'SITE_SQL_NATIVE_PROOF_REQUIRED';end if;
 update site_admin_pilot.site_sql_pool_slots set phase=p_next,native_proof=case when p_next='verifying' then p_proof else native_proof end,version=version+1,updated_at=clock_timestamp() where id=s.id returning * into s;return site_admin_pilot.site_sql_pool_slot_dto(s);
end;$$;
create or replace function site_admin_pilot.site_sql_pool_common_eligible(p_pool_id uuid,p_fresh_capacity boolean default true) returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from site_admin_pilot.site_sql_pool_slots s join site_admin_pilot.site_sql_authorities a on a.id=s.authority_id join site_admin_pilot.site_wordpress_pool u on u.id=s.pool_id
  join site_admin_pilot.site_wordpress_pool_routes r on r.pool_id=u.id and r.technical_url=u.technical_url and r.qualification_revision=u.qualification_revision and r.verified_at>=u.qualified_at
  where u.id=p_pool_id and (s.sql_credential_policy_version=1 or (s.sql_credential_policy_version=2 and s.sql_namespace_binding_hash is not null and s.native_proof->'sqlCredentialPolicyVersion'='2'::jsonb and s.native_proof->>'sqlNamespaceBindingHash'=s.sql_namespace_binding_hash)) and s.phase='ready' and a.state='verified' and a.tls_verified and u.qualification_status='ready'
    and s.qualification_revision=u.qualification_revision and s.native_proof->>'authorityFingerprint'=a.identity_fingerprint
    and s.native_proof->>'prefix'=s.prefix and s.native_proof->>'schemaName'=s.schema_name and (not p_fresh_capacity or site_admin_pilot.site_sql_pool_capacity(a.id,0)));
$$;
create or replace function site_admin_pilot.site_sql_pool_import_candidate(p_authority_id uuid,p_pool_id uuid,p_prefix text,p_schema_name text,p_database_user text) returns uuid language plpgsql security invoker set search_path='' as $$
declare a site_admin_pilot.site_sql_authorities%rowtype;u site_admin_pilot.site_wordpress_pool%rowtype;sid uuid;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id for update;
 select * into u from site_admin_pilot.site_wordpress_pool where id=p_pool_id for update;
 if not found or u.display_name!~'^Base ([1-9]|1[0-4])$' or coalesce(p_prefix,'')!~'^inrcy_pool_[a-f0-9]{10}_$' or coalesce(p_schema_name,'')!~'^[A-Za-z0-9_]{1,48}$' or coalesce(p_database_user,'')!~'^[A-Za-z0-9_]{1,48}$' or exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where pool_id=u.id) then raise exception 'SITE_SQL_MIGRATION_SCOPE_REQUIRED';end if;
 select id into sid from site_admin_pilot.site_sql_pool_slots where pool_id=p_pool_id;
 if found then if not exists(select 1 from site_admin_pilot.site_sql_pool_slots where id=sid and authority_id=a.id and prefix=p_prefix and schema_name=p_schema_name and database_user=p_database_user)then raise exception 'SITE_SQL_CONFLICT';end if;return sid;end if;
 if not site_admin_pilot.site_sql_pool_capacity(a.id,1) then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
 update site_admin_pilot.site_wordpress_pool set qualification_status='blocked',version=version+1,updated_at=clock_timestamp() where id=u.id;
 insert into site_admin_pilot.site_sql_pool_slots(authority_id,pool_id,prefix,schema_name,database_user,kind,sql_credential_policy_version,budget_bytes,table_budget)values(a.id,u.id,p_prefix,p_schema_name,p_database_user,'migrate_blank',1,a.slot_budget_bytes,a.slot_table_budget)returning id into sid;return sid;
end;$$;


-- SOURCE 20261208204541_site_dual_wcd_global_stock.sql; SHA256 cb79d22955624b1c12299e9d45c6eba803874aa3c47b16f9f17f232cfee1ffa5
-- Global reserve policy, paired hosting/WCD capacity and durable recovery.
-- This migration does not seed an authority, manufacture qualification evidence,
-- move a site, delete an existing reserve or order paid infrastructure.
drop index site_admin_pilot.site_sql_one_verified_authority;
create table site_admin_pilot.site_sql_pool_policy (
 id smallint primary key default 1 check(id=1),
 target_free_slots integer not null default 5 check(target_free_slots between 5 and 1000),
 global_max_parallel integer not null default 2 check(global_max_parallel between 1 and 8),
 max_enqueue_per_pass integer not null default 100 check(max_enqueue_per_pass between 1 and 250),
 version integer not null default 1 check(version>0),
 monitoring_last_seen_at timestamptz, updated_at timestamptz not null default now()
);
insert into site_admin_pilot.site_sql_pool_policy(id) values(1);
create table site_admin_pilot.site_sql_hosting_resources (
 hosting_key text primary key check(hosting_key ~ '^[a-z0-9][a-z0-9.-]{2,253}$'),
 home_root text not null check(home_root ~ '^/home/[a-z0-9]+$'),
 technical_domain text not null check(technical_domain ~ '^[a-z0-9][a-z0-9.-]{1,251}[a-z0-9]$'),
 state text not null default 'pending' check(state in('pending','verified','paused')),
 max_slots integer not null check(max_slots between 1 and 9999),
 quota_bytes bigint not null check(quota_bytes>0),
 headroom_bytes bigint not null check(headroom_bytes>=0 and headroom_bytes<quota_bytes),
 slot_budget_bytes bigint not null check(slot_budget_bytes>0),
 observed_bytes bigint check(observed_bytes>=0), observed_slots integer check(observed_slots>=0),
 observed_managed_bytes bigint check(observed_managed_bytes>=0 and observed_managed_bytes<=observed_bytes),
 observed_managed_slots integer check(observed_managed_slots>=0 and observed_managed_slots<=observed_slots),
 observed_at timestamptz, observation_proof_hash text check(observation_proof_hash ~ '^[a-f0-9]{64}$'),
 max_observation_age_seconds integer not null default 300 check(max_observation_age_seconds between 30 and 3600),
 version integer not null default 1 check(version>0), created_at timestamptz not null default now()
);
alter table site_admin_pilot.site_sql_authorities add column hosting_key text references site_admin_pilot.site_sql_hosting_resources(hosting_key) on delete restrict;
alter table site_admin_pilot.site_sql_authorities add column health_state text not null default 'unknown' check(health_state in('unknown','healthy','degraded','unavailable'));
alter table site_admin_pilot.site_sql_authorities add column health_observed_at timestamptz;
alter table site_admin_pilot.site_sql_authorities add column health_proof_hash text check(health_proof_hash ~ '^[a-f0-9]{64}$');
alter table site_admin_pilot.site_sql_authorities alter column target_free_slots set default 5;
comment on column site_admin_pilot.site_sql_authorities.target_free_slots is 'Deprecated local hint. The singleton global policy is authoritative; never multiply the reserve target by the WCD count.';
alter table site_admin_pilot.site_sql_pool_demands add column reservation_key uuid;
update site_admin_pilot.site_sql_pool_demands set reservation_key=idempotency_key;
alter table site_admin_pilot.site_sql_pool_demands alter column reservation_key set not null;
alter table site_admin_pilot.site_sql_pool_demands add column retry_generation integer not null default 0 check(retry_generation>=0);
alter table site_admin_pilot.site_sql_pool_demands add column project_serialized text check(project_serialized is null or octet_length(project_serialized)<=262144);
alter table site_admin_pilot.site_sql_pool_demands add column project jsonb check(project is null or jsonb_typeof(project)='object');
alter table site_admin_pilot.site_sql_pool_demands add column publication_idempotency_key uuid;
alter table site_admin_pilot.site_sql_pool_demands add column publish_requested_at timestamptz;
alter table site_admin_pilot.site_sql_pool_demands add column publication_expected_version integer check(publication_expected_version>=0);
alter table site_admin_pilot.site_sql_pool_demands add column publication_intent_hash text check(publication_intent_hash ~ '^[a-f0-9]{64}$');
create function site_admin_pilot.site_sql_pool_publication_intent_hash(p_prepare_key uuid,p_project_hash text,p_publication_key uuid,p_expected_version integer)returns text language sql immutable strict security invoker set search_path=''as $$
 select encode(sha256(convert_to(jsonb_build_object('prepareKey',p_prepare_key,'projectHash',p_project_hash,'publicationKey',p_publication_key,'expectedVersion',p_expected_version)::text,'UTF8')),'hex');
$$;
alter table site_admin_pilot.site_sql_pool_demands add constraint site_sql_demand_snapshot check(
 (project_serialized is null and project is null) or
 (project_serialized is not null and project is not null and project_serialized::jsonb=project
  and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(project_serialized,'UTF8')),'hex')=project_hash)
);
alter table site_admin_pilot.site_sql_pool_demands add constraint site_sql_demand_publish_intent check(
 (publication_idempotency_key is null)=(publish_requested_at is null)
 and ((publication_idempotency_key is null and publication_expected_version is null and publication_intent_hash is null)
  or(publication_idempotency_key is not null and project is not null and publication_expected_version is not null and publication_intent_hash is not null
   and publication_intent_hash=site_admin_pilot.site_sql_pool_publication_intent_hash(idempotency_key,project_hash,publication_idempotency_key,publication_expected_version)))
);
create table site_admin_pilot.site_sql_pool_quarantines (
 assignment_id uuid primary key references site_admin_pilot.site_wordpress_pool_assignments(id) on delete restrict,
 demand_id uuid not null references site_admin_pilot.site_sql_pool_demands(id) on delete restrict,
 pool_id uuid not null references site_admin_pilot.site_wordpress_pool(id) on delete restrict,
 reason text not null check(reason ~ '^[A-Z_]{3,80}$'),
 evidence_hash text not null check(evidence_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz not null default now()
);
create table site_admin_pilot.site_sql_pool_incidents (
 id uuid primary key default gen_random_uuid(), incident_key text not null unique check(length(incident_key) between 3 and 256),
 code text not null check(code ~ '^[a-z_]{3,80}$'), resource_key text not null check(length(resource_key) between 1 and 256),
 severity text not null check(severity in('warning','critical')),
 state text not null default 'open' check(state in('open','resolved')), episode integer not null default 1 check(episode>0),
 opened_at timestamptz not null default now(), last_seen_at timestamptz not null default now(), resolved_at timestamptz,
 times_seen integer not null default 1 check(times_seen>0),
 details jsonb not null default '{}'::jsonb check(jsonb_typeof(details)='object' and octet_length(details::text)<=8192),
 check((state='resolved')=(resolved_at is not null))
);
create index site_sql_pool_open_incidents on site_admin_pilot.site_sql_pool_incidents(last_seen_at,id) where state='open';
alter table site_admin_pilot.site_sql_pool_policy enable row level security;
alter table site_admin_pilot.site_sql_hosting_resources enable row level security;
alter table site_admin_pilot.site_sql_pool_quarantines enable row level security;
alter table site_admin_pilot.site_sql_pool_incidents enable row level security;
revoke all on site_admin_pilot.site_sql_pool_policy,site_admin_pilot.site_sql_hosting_resources,site_admin_pilot.site_sql_pool_quarantines,site_admin_pilot.site_sql_pool_incidents from public,anon,authenticated,service_role;
grant select,insert,update on site_admin_pilot.site_sql_pool_policy,site_admin_pilot.site_sql_hosting_resources,site_admin_pilot.site_sql_pool_quarantines,site_admin_pilot.site_sql_pool_incidents to service_role;
-- Fail closed until the separately reviewed commercial migration installs the
-- authoritative plan/paid-option resolver. A saved project remains durable.
create function site_admin_pilot.site_sql_pool_demand_eligible(p_account_id uuid,p_actor_id uuid)returns boolean language sql stable security invoker set search_path='' as $$select false;$$;
create function site_admin_pilot.site_sql_pool_hosting_fresh(p_hosting_key text) returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce((select h.state='verified' and h.observation_proof_hash is not null and h.observed_bytes is not null and h.observed_slots is not null
  and h.observed_at<=now()+interval '5 seconds' and h.observed_at>now()-make_interval(secs=>h.max_observation_age_seconds)
  from site_admin_pilot.site_sql_hosting_resources h where h.hosting_key=p_hosting_key),false);
$$;
create function site_admin_pilot.site_sql_pool_authority_fresh(p_authority_id uuid) returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce((select a.state='verified' and a.tls_verified and a.namespace_mode='database_per_site' and a.observation_proof_hash is not null
  and a.observed_schema_bytes is not null and a.observed_server_bytes is not null and a.observed_tables is not null
  and a.observed_at<=now()+interval '5 seconds' and a.observed_at>now()-make_interval(secs=>a.max_observation_age_seconds)
  and a.health_state='healthy' and a.health_proof_hash is not null and a.health_observed_at<=now()+interval '5 seconds'
  and a.health_observed_at>now()-make_interval(secs=>a.max_observation_age_seconds)
  and site_admin_pilot.site_sql_pool_hosting_fresh(a.hosting_key)
  from site_admin_pilot.site_sql_authorities a where a.id=p_authority_id),false);
$$;
create function site_admin_pilot.site_sql_pool_hosting_capacity(p_hosting_key text,p_add_slots integer default 0) returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce((select site_admin_pilot.site_sql_pool_hosting_fresh(h.hosting_key) and p_add_slots>=0
  and h.observed_slots+greatest(0,b.n+p_add_slots-coalesce(h.observed_managed_slots,0))<=h.max_slots
  and h.observed_bytes+greatest(0,(b.n+p_add_slots)*h.slot_budget_bytes-coalesce(h.observed_managed_bytes,0))<=h.quota_bytes-h.headroom_bytes
  from site_admin_pilot.site_sql_hosting_resources h cross join lateral(
   select count(*) n from site_admin_pilot.site_sql_pool_slots s join site_admin_pilot.site_sql_authorities a on a.id=s.authority_id where a.hosting_key=h.hosting_key
  )b where h.hosting_key=p_hosting_key),false);
$$;
create or replace function site_admin_pilot.site_sql_pool_capacity(p_authority_id uuid,p_add_slots integer default 0) returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce((select site_admin_pilot.site_sql_pool_authority_fresh(a.id) and p_add_slots>=0
  and b.n+p_add_slots<=a.max_slots
  and greatest(a.observed_schema_bytes,b.bytes+p_add_slots*a.slot_budget_bytes)<=a.schema_budget_bytes-a.schema_headroom_bytes
  and a.observed_server_bytes+greatest(0,b.bytes+p_add_slots*a.slot_budget_bytes-a.observed_schema_bytes)<=a.provider_quota_bytes-a.server_headroom_bytes
  and greatest(a.observed_tables,b.tables+p_add_slots*a.slot_table_budget)<=a.schema_table_limit
  and site_admin_pilot.site_sql_pool_hosting_capacity(a.hosting_key,p_add_slots)
 from site_admin_pilot.site_sql_authorities a cross join lateral(
  select count(*) n,coalesce(sum(s.budget_bytes),0) bytes,coalesce(sum(s.table_budget),0) tables from site_admin_pilot.site_sql_pool_slots s where s.authority_id=a.id
 )b where a.id=p_authority_id),false);
$$;
create function site_admin_pilot.site_sql_pool_can_supply(p_authority_id uuid)returns boolean language sql stable security invoker set search_path=''as $$
 select site_admin_pilot.site_sql_pool_capacity(p_authority_id,0);
$$;
create function site_admin_pilot.site_sql_pool_metadata_fresh(p_authority_id uuid)returns boolean language sql stable security invoker set search_path=''as $$
 select site_admin_pilot.site_sql_pool_authority_fresh(p_authority_id);
$$;
create function site_admin_pilot.site_sql_pool_record_health(p_authority_id uuid,p_health_state text,p_observed_at timestamptz,p_proof_hash text) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a site_admin_pilot.site_sql_authorities%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id for update;
 if not found or p_health_state not in('unknown','healthy','degraded','unavailable') or p_health_state is null
  or p_observed_at is null or p_observed_at>clock_timestamp()+interval '5 seconds' or p_observed_at<clock_timestamp()-interval '60 seconds'
  or a.health_observed_at is not null and p_observed_at<a.health_observed_at or coalesce(p_proof_hash,'')!~'^[a-f0-9]{64}$'
  then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end if;
 update site_admin_pilot.site_sql_authorities set health_state=p_health_state,health_observed_at=p_observed_at,health_proof_hash=p_proof_hash,version=version+1 where id=a.id returning * into a;
 return jsonb_build_object('authorityId',a.id,'healthState',a.health_state,'version',a.version,'observedAt',a.health_observed_at);
end;$$;
-- Compatibility SQL observation stays private; without a hosting observation it
-- cannot make an unobserved hosting eligible. Native workers use atomic capacity.
create function site_admin_pilot.site_sql_pool_record_capacity(p_authority_id uuid,p_expected_version integer,p_authority_fingerprint text,p_managed_bytes bigint,p_server_bytes bigint,p_tables integer,p_observed_at timestamptz,p_proof_hash text,p_tls_verified boolean,p_hosting jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a site_admin_pilot.site_sql_authorities%rowtype;h site_admin_pilot.site_sql_hosting_resources%rowtype;r jsonb;ht timestamptz;hb bigint;hs integer;hm bigint;hn integer;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id for update;
 if not found or a.hosting_key is null or jsonb_typeof(p_hosting) is distinct from 'object'
  or p_hosting->>'hostingKey' is distinct from a.hosting_key
  or coalesce(p_hosting->>'observedBytes','')!~'^[0-9]{1,16}$' or coalesce(p_hosting->>'observedSlots','')!~'^[0-9]{1,8}$'
  or coalesce(p_hosting->>'proofHash','')!~'^[a-f0-9]{64}$'
  then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end if;
 begin ht=(p_hosting->>'observedAt')::timestamptz;hb=(p_hosting->>'observedBytes')::bigint;hs=(p_hosting->>'observedSlots')::integer;
  hm=(p_hosting->>'observedManagedBytes')::bigint;hn=(p_hosting->>'observedManagedSlots')::integer;
 exception when others then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end;
 select * into h from site_admin_pilot.site_sql_hosting_resources where hosting_key=a.hosting_key for update;
 if not found or ht is null or ht>clock_timestamp()+interval '5 seconds' or ht<clock_timestamp()-interval '60 seconds'
  or h.observed_at is not null and ht<h.observed_at or a.health_observed_at is not null and p_observed_at<a.health_observed_at
  or hm<0 or hm>hb or hn<0 or hn>hs
  then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end if;
 r=site_admin_pilot.site_sql_pool_record_observation(p_authority_id,p_expected_version,p_authority_fingerprint,p_managed_bytes,p_server_bytes,p_tables,p_observed_at,p_proof_hash,p_tls_verified);
 update site_admin_pilot.site_sql_hosting_resources set observed_bytes=hb,observed_slots=hs,observed_managed_bytes=hm,observed_managed_slots=hn,observed_at=ht,observation_proof_hash=p_hosting->>'proofHash',version=version+1 where hosting_key=h.hosting_key;
 update site_admin_pilot.site_sql_authorities set health_state='healthy',health_observed_at=p_observed_at,health_proof_hash=p_proof_hash where id=a.id;
 return r;
end;$$;
create function site_admin_pilot.site_sql_pool_set_policy(p_expected_version integer,p_target_free_slots integer,p_global_max_parallel integer) returns jsonb language plpgsql security invoker set search_path='' as $$
declare p site_admin_pilot.site_sql_pool_policy%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 select * into p from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 if p.version is distinct from p_expected_version then raise exception 'SITE_SQL_CONFLICT';end if;
 if p_target_free_slots is null or p_target_free_slots not between 5 and 1000 or p_global_max_parallel is null or p_global_max_parallel not between 1 and 8 then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 update site_admin_pilot.site_sql_pool_policy set target_free_slots=p_target_free_slots,global_max_parallel=p_global_max_parallel,version=version+1,updated_at=clock_timestamp() where id=1 returning * into p;
 return jsonb_build_object('version',p.version,'targetFreeSlots',p.target_free_slots,'globalMaxParallel',p.global_max_parallel);
end;$$;
create or replace function site_admin_pilot.site_sql_pool_ensure(p_authority_id uuid,p_request_id uuid) returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare p site_admin_pilot.site_sql_pool_policy%rowtype;a site_admin_pilot.site_sql_authorities%rowtype;previous jsonb;free_count integer;inflight integer;waiting_count integer;
 healthy_count integer;min_each integer;desired integer;candidate uuid;sid uuid;queued jsonb='[]'::jsonb;result jsonb;blocked boolean=false;diversity_deficit boolean;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if p_request_id is null then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 select * into p from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 if not exists(select 1 from site_admin_pilot.site_sql_authorities where id=p_authority_id) then raise exception 'SITE_SQL_AUTHORITY_REQUIRED';end if;
 select r.result into previous from site_admin_pilot.site_sql_pool_refills r where r.authority_id=p_authority_id and r.request_id=p_request_id;
 if found then return previous;end if;
 -- One policy row serializes budgets across every WCD and every hosting.
 perform 1 from site_admin_pilot.site_sql_authorities order by id for update;
 perform 1 from site_admin_pilot.site_sql_hosting_resources order by hosting_key for update;
 select count(*) into free_count from site_admin_pilot.site_sql_pool_slots s where site_admin_pilot.site_sql_pool_common_eligible(s.pool_id,true)
  and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.pool_id=s.pool_id and x.status in('reserved','assigned'));
 select count(*) into inflight from site_admin_pilot.site_sql_pool_slots s where s.phase in('queued','provisioning','verifying','reconciling') and site_admin_pilot.site_sql_pool_can_supply(s.authority_id);
 select count(distinct d.account_id) into waiting_count from site_admin_pilot.site_sql_pool_demands d where d.status='waiting'
  and site_admin_pilot.site_sql_pool_demand_eligible(d.account_id,d.actor_id)
  and not exists(select 1 from site_admin_pilot.site_wordpress_connections c where c.account_id=d.account_id)
  and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.account_id=d.account_id and x.status in('reserved','assigned'));
 select count(*) into healthy_count from site_admin_pilot.site_sql_authorities where site_admin_pilot.site_sql_pool_capacity(id,0);
 min_each=case when healthy_count=0 then 0 else p.target_free_slots/healthy_count end;
 desired=greatest(0,p.target_free_slots+waiting_count-free_count-inflight);
 for i in 1..p.max_enqueue_per_pass loop
  select exists(select 1 from site_admin_pilot.site_sql_authorities aa where site_admin_pilot.site_sql_pool_capacity(aa.id,1) and (
   select count(*) from site_admin_pilot.site_sql_pool_slots s where s.authority_id=aa.id and (
    s.phase in('queued','provisioning','verifying','reconciling') or site_admin_pilot.site_sql_pool_common_eligible(s.pool_id,true)
    and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.pool_id=s.pool_id and x.status in('reserved','assigned'))
   ))<min_each) into diversity_deficit;
  if desired=0 and not diversity_deficit then exit;end if;
  select aa.id into candidate from site_admin_pilot.site_sql_authorities aa where site_admin_pilot.site_sql_pool_capacity(aa.id,1)
   order by (select count(*) from site_admin_pilot.site_sql_pool_slots s where s.authority_id=aa.id and (
    s.phase in('queued','provisioning','verifying','reconciling') or site_admin_pilot.site_sql_pool_common_eligible(s.pool_id,true)
    and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.pool_id=s.pool_id and x.status in('reserved','assigned')))),aa.resource_key,aa.id limit 1;
  if candidate is null then blocked=true;exit;end if;
  select * into a from site_admin_pilot.site_sql_authorities where id=candidate;
  sid=gen_random_uuid();
  if exists(select 1 from site_admin_pilot.site_sql_pool_slots where authority_id=a.id and database_user='inrcy_s_'||substr(replace(sid::text,'-',''),1,8))then raise exception 'SITE_SQL_NAMESPACE_COLLISION';end if;
  insert into site_admin_pilot.site_sql_pool_slots(id,authority_id,prefix,schema_name,database_user,sql_credential_policy_version,budget_bytes,table_budget)
   values(sid,a.id,'inrcy_pool_'||substr(replace(sid::text,'-',''),1,10)||'_','inrcy_site_'||substr(replace(sid::text,'-',''),1,10),'inrcy_s_'||substr(replace(sid::text,'-',''),1,8),2,a.slot_budget_bytes,a.slot_table_budget);
  queued=queued||jsonb_build_array(sid);desired=greatest(0,desired-1);
 end loop;
 result=jsonb_build_object('authorityId',p_authority_id,'requestId',p_request_id,'readyFree',free_count,'inFlight',inflight,
  'targetFreeSlots',p.target_free_slots,'waiting',waiting_count,'queuedSlotIds',queued,'capacityBlocked',blocked or desired>0,
  'capacityFresh',exists(select 1 from site_admin_pilot.site_sql_authorities aa where site_admin_pilot.site_sql_pool_capacity(aa.id,0)),'global',true);
 insert into site_admin_pilot.site_sql_pool_refills(authority_id,request_id,result)values(p_authority_id,p_request_id,result);return result;
end;$$;
create or replace function site_admin_pilot.site_sql_pool_claim(p_authority_id uuid,p_worker_id uuid) returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare p site_admin_pilot.site_sql_pool_policy%rowtype;a site_admin_pilot.site_sql_authorities%rowtype;s site_admin_pilot.site_sql_pool_slots%rowtype;c site_admin_pilot.site_sql_pool_claims%rowtype;n integer;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if p_worker_id is null then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 select * into p from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id for update;
 if not found then raise exception 'SITE_SQL_AUTHORITY_REQUIRED';end if;
 select * into c from site_admin_pilot.site_sql_pool_claims where worker_id=p_worker_id;
 if found then
  select * into s from site_admin_pilot.site_sql_pool_slots where id=c.slot_id;
  if s.authority_id<>a.id or s.epoch<>c.epoch or s.fence<>c.fence or s.phase='blocked'
   or s.phase<>'ready' and s.lease_expires_at<=clock_timestamp() then raise exception 'SITE_SQL_LEASE_CONFLICT';end if;
  return site_admin_pilot.site_sql_pool_slot_dto(s);
 end if;
 if not site_admin_pilot.site_sql_pool_capacity(a.id,0) then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
 select count(*) into n from site_admin_pilot.site_sql_pool_slots where lease_expires_at>clock_timestamp() and phase in('provisioning','verifying','reconciling');
 if n>=p.global_max_parallel then return null;end if;
 select count(*) into n from site_admin_pilot.site_sql_pool_slots where authority_id=a.id and lease_expires_at>clock_timestamp() and phase in('provisioning','verifying','reconciling');
 if n>=a.max_parallel then return null;end if;
 select * into s from site_admin_pilot.site_sql_pool_slots where authority_id=a.id and (phase='queued' or phase in('provisioning','verifying','reconciling') and lease_expires_at<=clock_timestamp())
  order by case when phase='queued' then 1 else 0 end,created_at,id limit 1 for update skip locked;
 if not found then return null;end if;
 update site_admin_pilot.site_sql_pool_slots set phase=case when s.phase='queued' then 'provisioning' else 'reconciling' end,epoch=epoch+1,fence=gen_random_uuid(),worker_id=p_worker_id,
  lease_expires_at=clock_timestamp()+interval '2 minutes',version=version+1,updated_at=clock_timestamp() where id=s.id returning * into s;
 insert into site_admin_pilot.site_sql_pool_claims(worker_id,slot_id,epoch,fence)values(p_worker_id,s.id,s.epoch,s.fence);
 return site_admin_pilot.site_sql_pool_slot_dto(s);
end;$$;
create or replace function site_admin_pilot.site_sql_pool_assert_lease(p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer) returns site_admin_pilot.site_sql_pool_slots language plpgsql security invoker set search_path='' as $$
declare s site_admin_pilot.site_sql_pool_slots%rowtype;aid uuid;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select authority_id into aid from site_admin_pilot.site_sql_pool_slots where id=p_slot_id;
 perform 1 from site_admin_pilot.site_sql_authorities where id=aid for update;
 select * into s from site_admin_pilot.site_sql_pool_slots where id=p_slot_id for update;
 if not found or s.epoch is distinct from p_epoch or s.fence is distinct from p_fence or s.version is distinct from p_expected_version
  or s.lease_expires_at is null or s.lease_expires_at<=clock_timestamp() or s.phase not in('provisioning','verifying','reconciling')then raise exception 'SITE_SQL_LEASE_CONFLICT';end if;
 return s;
end;$$;
create or replace function site_admin_pilot.site_sql_pool_renew(p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer)returns jsonb language plpgsql security invoker set search_path='' as $$
declare s site_admin_pilot.site_sql_pool_slots%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 s=site_admin_pilot.site_sql_pool_assert_lease(p_slot_id,p_epoch,p_fence,p_expected_version);
 if not site_admin_pilot.site_sql_pool_capacity(s.authority_id,0)then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
 update site_admin_pilot.site_sql_pool_slots set lease_expires_at=clock_timestamp()+interval '2 minutes',version=version+1,updated_at=clock_timestamp()where id=s.id returning * into s;
 return site_admin_pilot.site_sql_pool_slot_dto(s);
end;$$;
create or replace function site_admin_pilot.site_sql_pool_bind_placement(p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer,p_placement jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare s site_admin_pilot.site_sql_pool_slots%rowtype;h site_admin_pilot.site_sql_hosting_resources%rowtype;pid uuid;num integer;u site_admin_pilot.site_wordpress_pool%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 s=site_admin_pilot.site_sql_pool_assert_lease(p_slot_id,p_epoch,p_fence,p_expected_version);
 select hh.* into h from site_admin_pilot.site_sql_hosting_resources hh join site_admin_pilot.site_sql_authorities a on a.hosting_key=hh.hosting_key where a.id=s.authority_id for update of hh;
 if not found or not site_admin_pilot.site_sql_pool_capacity(s.authority_id,0) then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
 if s.kind='provision_blank' and (p_placement->>'hostingKey' is distinct from h.hosting_key
  or p_placement->>'root' is distinct from h.home_root||'/inrcy-site-'||s.id::text
  or p_placement->>'technicalUrl' is distinct from 'https://s-'||replace(s.id::text,'-','')||'.'||h.technical_domain||'/')then raise exception 'SITE_SQL_PLACEMENT_REQUIRED';end if;
 if jsonb_typeof(p_placement) is distinct from 'object' or p_placement-array['root','technicalUrl','hostingKey','proofHash','resourceKey']<>'{}'::jsonb
  or not(p_placement ?& array['root','technicalUrl','hostingKey','proofHash','resourceKey'])
  or coalesce(p_placement->>'root','')!~'^/home/[a-z0-9]+/[a-zA-Z0-9_/-]+$' or position('..' in p_placement->>'root')>0
  or coalesce(p_placement->>'technicalUrl','')!~'^https://[a-z0-9.-]+/$' or coalesce(p_placement->>'hostingKey','')!~'^[a-z0-9.-]+$'
  or coalesce(p_placement->>'proofHash','')!~'^[a-f0-9]{64}$' or coalesce(p_placement->>'resourceKey','')!~'^[a-f0-9]{64}$' then raise exception 'SITE_SQL_PLACEMENT_REQUIRED';end if;
 if s.placement is not null then if s.placement<>p_placement then raise exception 'SITE_SQL_CONFLICT';end if;return site_admin_pilot.site_sql_pool_slot_dto(s);end if;
 if s.pool_id is null then
  select coalesce(max(substring(display_name from 6)::integer),0)+1 into num from site_admin_pilot.site_wordpress_pool;
  if num>999 then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
  insert into site_admin_pilot.site_wordpress_pool(display_name,resource_key,technical_url)values('Base '||num,p_placement->>'resourceKey',p_placement->>'technicalUrl')returning id into pid;
 else
  select * into u from site_admin_pilot.site_wordpress_pool where id=s.pool_id for update;
  if not found or u.technical_url<>p_placement->>'technicalUrl' or u.resource_key<>p_placement->>'resourceKey' or u.qualification_status='ready'
   or exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where pool_id=u.id)then raise exception 'SITE_SQL_CONFLICT';end if;pid=s.pool_id;
 end if;
 update site_admin_pilot.site_sql_pool_slots set pool_id=pid,placement=p_placement,
  sql_namespace_binding_hash=case when s.sql_credential_policy_version=2 then site_admin_pilot.site_sql_namespace_binding_v2(s.id,s.authority_id,s.operation_id,s.schema_name,s.database_user,s.prefix,p_placement->>'root',p_placement->>'technicalUrl',p_placement->>'hostingKey',p_placement->>'resourceKey')else null end,
  version=version+1,updated_at=clock_timestamp() where id=s.id returning * into s;return site_admin_pilot.site_sql_pool_slot_dto(s);
end;$$;
create or replace function site_admin_pilot.site_wordpress_pool_reserve(p_account_id uuid,p_actor_id uuid,p_idempotency_key uuid,p_request_hash text) returns uuid language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare u site_admin_pilot.site_wordpress_pool%rowtype;old site_admin_pilot.site_wordpress_pool_assignments%rowtype;sid uuid;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 if p_idempotency_key is null or coalesce(p_request_hash,'')!~'^[a-f0-9]{64}$' then raise exception 'SITE_POOL_INVALID_REQUEST';end if;
 perform 1 from public.inrcy_accounts where id=p_account_id for update;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 perform 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id for key share;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 if not site_admin_pilot.site_sql_pool_demand_eligible(p_account_id,p_actor_id)then raise exception 'SITE_POOL_UNAVAILABLE';end if;
 select * into old from site_admin_pilot.site_wordpress_pool_assignments where account_id=p_account_id and idempotency_key=p_idempotency_key;
 if found then if old.request_hash<>p_request_hash or old.status='released' then raise exception 'SITE_POOL_CONFLICT';end if;return old.id;end if;
 if exists(select 1 from site_admin_pilot.site_wordpress_connections where account_id=p_account_id)
  or exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where account_id=p_account_id and status in('reserved','assigned'))then raise exception 'SITE_POOL_CONFLICT';end if;
 select pp.* into u from site_admin_pilot.site_wordpress_pool pp join site_admin_pilot.site_sql_pool_slots ss on ss.pool_id=pp.id
  where site_admin_pilot.site_sql_pool_common_eligible(pp.id,true)
   and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.pool_id=pp.id and x.status in('reserved','assigned'))
  -- Consume from the best supplied healthy authority to preserve diversity.
  order by (select count(*) from site_admin_pilot.site_sql_pool_slots s where s.authority_id=ss.authority_id and site_admin_pilot.site_sql_pool_common_eligible(s.pool_id,true)
   and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.pool_id=s.pool_id and x.status in('reserved','assigned')))desc,pp.id
  limit 1 for update of pp skip locked;
 if not found then raise exception 'SITE_POOL_UNAVAILABLE';end if;
 update site_admin_pilot.site_wordpress_pool set version=version+1,updated_at=clock_timestamp() where id=u.id returning * into u;
 insert into site_admin_pilot.site_wordpress_pool_assignments(pool_id,account_id,actor_id,idempotency_key,request_hash,qualification_revision,pool_version,lease_expires_at)
  values(u.id,p_account_id,p_actor_id,p_idempotency_key,p_request_hash,u.qualification_revision,u.version,clock_timestamp()+interval '2 minutes')returning id into sid;return sid;
end;$$;
drop function site_admin_pilot.site_sql_pool_request(uuid,uuid,uuid,text,text);
create function site_admin_pilot.site_sql_pool_request(p_account_id uuid,p_actor_id uuid,p_idempotency_key uuid,p_request_hash text,p_project_hash text,p_project_serialized text default null,p_publication_idempotency_key uuid default null,p_publication_expected_version integer default null) returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare d site_admin_pilot.site_sql_pool_demands%rowtype;aid uuid;sid uuid;project_value jsonb;expected_version integer;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 perform 1 from public.inrcy_accounts where id=p_account_id for update;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 perform 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id for key share;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 if p_idempotency_key is null or coalesce(p_request_hash,'')!~'^[a-f0-9]{64}$' or coalesce(p_project_hash,'')!~'^[a-f0-9]{64}$'then raise exception 'SITE_POOL_INVALID_REQUEST';end if;
 if p_publication_expected_version<0 or p_publication_expected_version is not null and p_publication_idempotency_key is null then raise exception 'SITE_POOL_INVALID_REQUEST';end if;
 if p_project_serialized is not null then
  if octet_length(p_project_serialized)>262144 or pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_project_serialized,'UTF8')),'hex')<>p_project_hash then raise exception 'SITE_POOL_INVALID_REQUEST';end if;
  begin project_value=p_project_serialized::jsonb;exception when others then raise exception 'SITE_POOL_INVALID_REQUEST';end;
  if jsonb_typeof(project_value) is distinct from 'object' then raise exception 'SITE_POOL_INVALID_REQUEST';end if;
 elsif p_publication_idempotency_key is not null then raise exception 'SITE_POOL_INVALID_REQUEST';end if;
 select * into d from site_admin_pilot.site_sql_pool_demands where account_id=p_account_id and idempotency_key=p_idempotency_key for update;
 if found then
  if d.request_hash<>p_request_hash or d.project_hash<>p_project_hash
   or d.project_serialized is not null and p_project_serialized is not null and d.project_serialized<>p_project_serialized
   or d.publication_idempotency_key is not null and p_publication_idempotency_key is not null and d.publication_idempotency_key<>p_publication_idempotency_key
   or d.publication_expected_version is not null and p_publication_expected_version is not null and d.publication_expected_version<>p_publication_expected_version then raise exception 'SITE_POOL_CONFLICT';end if;
  expected_version=d.publication_expected_version;
  if d.publication_idempotency_key is null and p_publication_idempotency_key is not null then
   expected_version=p_publication_expected_version;
   if expected_version is null then
    if exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where account_id=p_account_id and status='assigned')then raise exception 'SITE_POOL_INVALID_REQUEST';end if;expected_version=0;
   end if;
  end if;
  if d.project_serialized is null and p_project_serialized is not null or d.publication_idempotency_key is null and p_publication_idempotency_key is not null then
   update site_admin_pilot.site_sql_pool_demands set project_serialized=coalesce(project_serialized,p_project_serialized),project=coalesce(project,project_value),
    publication_idempotency_key=coalesce(publication_idempotency_key,p_publication_idempotency_key),
    publication_expected_version=expected_version,
    publication_intent_hash=case when publication_idempotency_key is null and p_publication_idempotency_key is not null then site_admin_pilot.site_sql_pool_publication_intent_hash(idempotency_key,project_hash,p_publication_idempotency_key,expected_version)else publication_intent_hash end,
    publish_requested_at=case when publication_idempotency_key is null and p_publication_idempotency_key is not null then clock_timestamp()else publish_requested_at end,
    updated_at=clock_timestamp() where id=d.id returning * into d;
  end if;
 else
  select id into sid from site_admin_pilot.site_wordpress_pool_assignments where account_id=p_account_id and status='assigned';
  if p_publication_idempotency_key is not null then
   expected_version=p_publication_expected_version;if expected_version is null then if sid is not null then raise exception 'SITE_POOL_INVALID_REQUEST';end if;expected_version=0;end if;
  end if;
  insert into site_admin_pilot.site_sql_pool_demands(account_id,actor_id,idempotency_key,reservation_key,request_hash,project_hash,status,assignment_id,project_serialized,project,publication_idempotency_key,publish_requested_at,publication_expected_version,publication_intent_hash)
   values(p_account_id,p_actor_id,p_idempotency_key,p_idempotency_key,p_request_hash,p_project_hash,case when sid is null then 'waiting'else 'reserved'end,sid,p_project_serialized,project_value,p_publication_idempotency_key,case when p_publication_idempotency_key is not null then clock_timestamp()end,expected_version,site_admin_pilot.site_sql_pool_publication_intent_hash(p_idempotency_key,p_project_hash,p_publication_idempotency_key,expected_version))returning * into d;
 end if;
 if d.status='waiting' and site_admin_pilot.site_sql_pool_demand_eligible(p_account_id,p_actor_id)then
  begin
   select id into sid from site_admin_pilot.site_wordpress_pool_assignments where account_id=p_account_id and status='assigned';
   if sid is null then sid=site_admin_pilot.site_wordpress_pool_reserve(p_account_id,p_actor_id,d.reservation_key,p_request_hash);end if;
   update site_admin_pilot.site_sql_pool_demands set status='reserved',assignment_id=sid,updated_at=clock_timestamp() where id=d.id returning * into d;
  exception when raise_exception then if sqlerrm<>'SITE_POOL_UNAVAILABLE' then raise;end if;end;
  select id into aid from site_admin_pilot.site_sql_authorities order by resource_key,id limit 1;
  if aid is not null then perform site_admin_pilot.site_sql_pool_ensure(aid,gen_random_uuid());end if;
 end if;
 return jsonb_build_object('id',d.id,'status',d.status,'projectHash',d.project_hash,'assignmentId',d.assignment_id,'project',d.project,'idempotencyKey',d.idempotency_key,'publicationKey',d.publication_idempotency_key,'publicationExpectedVersion',d.publication_expected_version);
end;$$;
create function site_admin_pilot.site_sql_pool_resume_waiting(p_limit integer default 20) returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare d site_admin_pilot.site_sql_pool_demands%rowtype;r jsonb;n integer=0;reserved integer=0;waiting integer=0;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if p_limit is null or p_limit not between 1 and 100 then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 for d in select dd.* from site_admin_pilot.site_sql_pool_demands dd where dd.status='waiting'
  and site_admin_pilot.site_sql_pool_demand_eligible(dd.account_id,dd.actor_id)
  and (exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments a where a.account_id=dd.account_id and a.status='assigned')
   or not exists(select 1 from site_admin_pilot.site_wordpress_connections c where c.account_id=dd.account_id)
    and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments a where a.account_id=dd.account_id and a.status='reserved'))
  order by dd.created_at,dd.id limit p_limit for update skip locked loop
  -- The cursor may contain several projects for the same establishment. A
  -- reservation made earlier in this pass must be rechecked before each call.
  if exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments a where a.account_id=d.account_id and a.status='reserved')then continue;end if;
  if not site_admin_pilot.site_sql_pool_demand_eligible(d.account_id,d.actor_id)then continue;end if;
  r=site_admin_pilot.site_sql_pool_request(d.account_id,d.actor_id,d.idempotency_key,d.request_hash,d.project_hash,d.project_serialized,d.publication_idempotency_key,d.publication_expected_version);n=n+1;
  if r->>'status'='reserved' then reserved=reserved+1;end if;
 end loop;
 select count(*) into waiting from site_admin_pilot.site_sql_pool_demands where status='waiting';
 return jsonb_build_object('processed',n,'reserved',reserved,'waiting',waiting);
end;$$;
create function site_admin_pilot.site_sql_pool_reconcile_reservation(p_assignment_id uuid,p_account_id uuid,p_actor_id uuid,p_fence uuid) returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare a site_admin_pilot.site_wordpress_pool_assignments%rowtype;u site_admin_pilot.site_wordpress_pool%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 perform 1 from public.inrcy_accounts where id=p_account_id for update;
 perform 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id for key share;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 select pp.* into u from site_admin_pilot.site_wordpress_pool pp join site_admin_pilot.site_wordpress_pool_assignments aa on aa.pool_id=pp.id where aa.id=p_assignment_id and aa.account_id=p_account_id for update of pp;
 if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 select * into a from site_admin_pilot.site_wordpress_pool_assignments where id=p_assignment_id for update;
 if a.actor_id is distinct from p_actor_id or a.fence is distinct from p_fence then raise exception 'SITE_POOL_CONFLICT';end if;
 if a.status='assigned' then
  return jsonb_build_object('assignmentId',a.id,'status',a.status,'leaseExpiresAt',a.lease_expires_at,'poolVersion',a.pool_version,'connectionId',a.connection_id);
 end if;
 if a.status<>'reserved' or a.connection_id is not null or exists(select 1 from site_admin_pilot.site_wordpress_connections where account_id=a.account_id)
  or exists(select 1 from site_admin_pilot.site_creation_publications where assignment_id=a.id)
  or exists(select 1 from site_admin_pilot.site_domain_launches where assignment_id=a.id)
  or u.version is distinct from a.pool_version or u.qualification_revision is distinct from a.qualification_revision
  or not site_admin_pilot.site_sql_pool_common_eligible(u.id,false)then raise exception 'SITE_SQL_RECONCILIATION_REQUIRED';end if;
 -- Renew the same fenced candidate. Expiration never releases or reallocates it.
 update site_admin_pilot.site_wordpress_pool_assignments set lease_expires_at=greatest(lease_expires_at,clock_timestamp()+interval '2 minutes'),updated_at=clock_timestamp() where id=a.id returning * into a;
 return jsonb_build_object('assignmentId',a.id,'status',a.status,'leaseExpiresAt',a.lease_expires_at,'poolVersion',a.pool_version,'connectionId',null);
end;$$;
create function site_admin_pilot.site_sql_pool_quarantine_assignment(p_assignment_id uuid,p_account_id uuid,p_actor_id uuid,p_fence uuid,p_expected_pool_version integer,p_qualification_revision integer,p_reason text,p_evidence_hash text,p_outcome text) returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare a site_admin_pilot.site_wordpress_pool_assignments%rowtype;u site_admin_pilot.site_wordpress_pool%rowtype;d site_admin_pilot.site_sql_pool_demands%rowtype;q site_admin_pilot.site_sql_pool_quarantines%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 if p_outcome is distinct from 'known_invalid' or coalesce(p_reason,'')!~'^[A-Z_]{3,80}$' or coalesce(p_evidence_hash,'')!~'^[a-f0-9]{64}$'then raise exception 'SITE_SQL_RECONCILIATION_REQUIRED';end if;
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 perform 1 from public.inrcy_accounts where id=p_account_id for update;
 perform 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id for key share;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 select pp.* into u from site_admin_pilot.site_wordpress_pool pp join site_admin_pilot.site_wordpress_pool_assignments aa on aa.pool_id=pp.id where aa.id=p_assignment_id and aa.account_id=p_account_id for update of pp;
 if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 select * into a from site_admin_pilot.site_wordpress_pool_assignments where id=p_assignment_id for update;
 if a.actor_id is distinct from p_actor_id or a.fence is distinct from p_fence or a.pool_version is distinct from p_expected_pool_version
  or a.qualification_revision is distinct from p_qualification_revision then raise exception 'SITE_POOL_CONFLICT';end if;
 select * into q from site_admin_pilot.site_sql_pool_quarantines where assignment_id=a.id;
 if found then
  if q.reason<>p_reason or q.evidence_hash<>p_evidence_hash then raise exception 'SITE_POOL_CONFLICT';end if;
  select * into d from site_admin_pilot.site_sql_pool_demands where id=q.demand_id;
  return jsonb_build_object('demandId',d.id,'status',d.status,'quarantinedPoolId',q.pool_id,'replacementAssignmentId',d.assignment_id);
 end if;
 if a.status<>'reserved' or a.connection_id is not null or exists(select 1 from site_admin_pilot.site_wordpress_connections where account_id=a.account_id)
  or exists(select 1 from site_admin_pilot.site_creation_publications where assignment_id=a.id)
  or exists(select 1 from site_admin_pilot.site_domain_launches where assignment_id=a.id)
  or u.version is distinct from a.pool_version or u.qualification_revision is distinct from a.qualification_revision
  then raise exception 'SITE_SQL_RECONCILIATION_REQUIRED';end if;
 select * into d from site_admin_pilot.site_sql_pool_demands where assignment_id=a.id and account_id=a.account_id for update;
 if not found or d.status<>'reserved' then raise exception 'SITE_POOL_CONFLICT';end if;
 update site_admin_pilot.site_wordpress_pool set qualification_status='blocked',version=version+1,updated_at=clock_timestamp() where id=u.id;
 update site_admin_pilot.site_sql_pool_slots set phase='blocked',last_error_code=p_reason,version=version+1,updated_at=clock_timestamp() where pool_id=u.id;
 update site_admin_pilot.site_wordpress_pool_assignments set status='released',completed_at=clock_timestamp(),updated_at=clock_timestamp() where id=a.id;
 insert into site_admin_pilot.site_sql_pool_quarantines(assignment_id,demand_id,pool_id,reason,evidence_hash)values(a.id,d.id,u.id,p_reason,p_evidence_hash);
 update site_admin_pilot.site_sql_pool_demands set status='waiting',assignment_id=null,reservation_key=gen_random_uuid(),retry_generation=retry_generation+1,updated_at=clock_timestamp() where id=d.id returning * into d;
 return jsonb_build_object('demandId',d.id,'status',d.status,'quarantinedPoolId',u.id,'replacementAssignmentId',null);
end;$$;
create function site_admin_pilot.site_sql_pool_demand_guard() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if (new.id,new.account_id,new.actor_id,new.idempotency_key,new.request_hash,new.project_hash,new.created_at)
  is distinct from (old.id,old.account_id,old.actor_id,old.idempotency_key,old.request_hash,old.project_hash,old.created_at)
  or old.project_serialized is not null and (new.project_serialized,new.project)is distinct from(old.project_serialized,old.project)
  or old.publication_idempotency_key is not null and (new.publication_idempotency_key,new.publish_requested_at,new.publication_expected_version,new.publication_intent_hash)is distinct from(old.publication_idempotency_key,old.publish_requested_at,old.publication_expected_version,old.publication_intent_hash)
  or new.retry_generation not in(old.retry_generation,old.retry_generation+1)
  or new.reservation_key is distinct from old.reservation_key and not(new.retry_generation=old.retry_generation+1 and old.status='reserved' and new.status='waiting' and new.assignment_id is null)
  then raise exception 'SITE_SQL_CONFLICT';end if;
 return new;
end;$$;
create trigger site_sql_pool_demand_immutable before update on site_admin_pilot.site_sql_pool_demands for each row execute function site_admin_pilot.site_sql_pool_demand_guard();
create function site_admin_pilot.site_sql_pool_incident_observe(p_key text,p_code text,p_resource_key text,p_severity text,p_active boolean,p_details jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare v site_admin_pilot.site_sql_pool_incidents%rowtype;t text='unchanged';
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if p_key is null or length(p_key) not between 3 and 256 or coalesce(p_code,'')!~'^[a-z_]{3,80}$'
  or p_resource_key is null or length(p_resource_key) not between 1 and 256 or p_severity is null or p_severity not in('warning','critical')
  or p_active is null or jsonb_typeof(p_details) is distinct from 'object' or octet_length(p_details::text)>8192 then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into v from site_admin_pilot.site_sql_pool_incidents where incident_key=p_key for update;
 if not found then
  if not p_active then return null;end if;
  insert into site_admin_pilot.site_sql_pool_incidents(incident_key,code,resource_key,severity,details)values(p_key,p_code,p_resource_key,p_severity,p_details)returning * into v;t='opened';
 else
  if v.code<>p_code or v.resource_key<>p_resource_key then raise exception 'SITE_SQL_CONFLICT';end if;
  if p_active and v.state='resolved' then
   update site_admin_pilot.site_sql_pool_incidents set state='open',severity=p_severity,episode=episode+1,opened_at=clock_timestamp(),resolved_at=null,last_seen_at=clock_timestamp(),times_seen=times_seen+1,details=p_details where id=v.id returning * into v;t='opened';
  elsif p_active then
   if v.severity='warning' and p_severity='critical' then t='escalated';end if;
   update site_admin_pilot.site_sql_pool_incidents set severity=case when severity='critical' then severity else p_severity end,last_seen_at=clock_timestamp(),times_seen=times_seen+1,details=p_details where id=v.id returning * into v;
  elsif v.state='open' then
   update site_admin_pilot.site_sql_pool_incidents set state='resolved',resolved_at=clock_timestamp(),last_seen_at=clock_timestamp(),times_seen=times_seen+1,details=p_details where id=v.id returning * into v;t='resolved';
  else
   update site_admin_pilot.site_sql_pool_incidents set last_seen_at=clock_timestamp(),times_seen=times_seen+1 where id=v.id returning * into v;
  end if;
 end if;
 return jsonb_build_object('id',v.id,'episode',v.episode,'state',v.state,'severity',v.severity,'transition',t);
end;$$;
create function site_admin_pilot.site_sql_pool_monitor_heartbeat() returns jsonb language plpgsql security invoker set search_path='' as $$
declare t timestamptz=clock_timestamp();
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 update site_admin_pilot.site_sql_pool_policy set monitoring_last_seen_at=t where id=1;
 return jsonb_build_object('observedAt',t);
end;$$;
create function site_admin_pilot.site_sql_pool_available_hosting_slots(p_hosting_key text) returns bigint language sql stable security invoker set search_path='' as $$
 select case when site_admin_pilot.site_sql_pool_hosting_fresh(h.hosting_key)then greatest(0,least(
  h.max_slots-h.observed_slots-greatest(0,b.n-coalesce(h.observed_managed_slots,0)),
  (h.quota_bytes-h.headroom_bytes-h.observed_bytes-greatest(0,b.n*h.slot_budget_bytes-coalesce(h.observed_managed_bytes,0)))/h.slot_budget_bytes
 ))else null end
 from site_admin_pilot.site_sql_hosting_resources h cross join lateral(
  select count(*) n from site_admin_pilot.site_sql_pool_slots s join site_admin_pilot.site_sql_authorities a on a.id=s.authority_id where a.hosting_key=h.hosting_key
 )b where h.hosting_key=p_hosting_key;
$$;
create function site_admin_pilot.site_sql_pool_status() returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('observedAt',statement_timestamp(),'monitoringLastSeenAt',p.monitoring_last_seen_at,'global',jsonb_build_object(
  'targetFreeSlots',p.target_free_slots,'policyVersion',p.version,'globalMaxParallel',p.global_max_parallel,
  'readyFree',(select count(*) from site_admin_pilot.site_sql_pool_slots s where site_admin_pilot.site_sql_pool_common_eligible(s.pool_id,true) and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.pool_id=s.pool_id and x.status in('reserved','assigned'))),
  'inFlight',(select count(*) from site_admin_pilot.site_sql_pool_slots s where s.phase in('queued','provisioning','verifying','reconciling') and site_admin_pilot.site_sql_pool_can_supply(s.authority_id)),
  'waiting',(select count(*) from site_admin_pilot.site_sql_pool_demands d where status='waiting'and site_admin_pilot.site_sql_pool_demand_eligible(d.account_id,d.actor_id)),
  'waitingTotal',(select count(*) from site_admin_pilot.site_sql_pool_demands where status='waiting'),
  'waitingIneligible',(select count(*) from site_admin_pilot.site_sql_pool_demands d where status='waiting'and not site_admin_pilot.site_sql_pool_demand_eligible(d.account_id,d.actor_id)),
  'waitingOldestAt',(select min(created_at) from site_admin_pilot.site_sql_pool_demands d where status='waiting'and site_admin_pilot.site_sql_pool_demand_eligible(d.account_id,d.actor_id)),
  'blocked',(select count(*) from site_admin_pilot.site_sql_pool_slots where phase='blocked'),
  'reconciling',(select count(*) from site_admin_pilot.site_sql_pool_slots where phase='reconciling'),
  'reconcilingOldestAt',(select min(updated_at) from site_admin_pilot.site_sql_pool_slots where phase='reconciling')
 ),'authorities',coalesce((select jsonb_agg(jsonb_build_object(
  'id',a.id,'resourceKey',a.resource_key,'hostingKey',a.hosting_key,'state',a.state,'healthState',a.health_state,'healthObservedAt',a.health_observed_at,
  'observedAt',a.observed_at,'maxObservationAgeSeconds',a.max_observation_age_seconds,
  'observedServerBytes',a.observed_server_bytes,'providerQuotaBytes',a.provider_quota_bytes,'serverHeadroomBytes',a.server_headroom_bytes,'slotBudgetBytes',a.slot_budget_bytes,
  'maxSlots',a.max_slots,'activeSlots',(select count(*) from site_admin_pilot.site_sql_pool_slots s where s.authority_id=a.id),
  'readyFree',(select count(*) from site_admin_pilot.site_sql_pool_slots s where s.authority_id=a.id and site_admin_pilot.site_sql_pool_common_eligible(s.pool_id,true) and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.pool_id=s.pool_id and x.status in('reserved','assigned'))),
  'inFlight',(select count(*) from site_admin_pilot.site_sql_pool_slots s where s.authority_id=a.id and s.phase in('queued','provisioning','verifying','reconciling')),
  'capacityFresh',site_admin_pilot.site_sql_pool_authority_fresh(a.id),'canProvision',site_admin_pilot.site_sql_pool_capacity(a.id,1),
  'availableSlots',case when site_admin_pilot.site_sql_pool_authority_fresh(a.id) then greatest(0,least(
   site_admin_pilot.site_sql_pool_available_hosting_slots(a.hosting_key),
   a.max_slots-(select count(*) from site_admin_pilot.site_sql_pool_slots s where s.authority_id=a.id),
   (a.schema_budget_bytes-a.schema_headroom_bytes-greatest(a.observed_schema_bytes,(select coalesce(sum(s.budget_bytes),0) from site_admin_pilot.site_sql_pool_slots s where s.authority_id=a.id)))/a.slot_budget_bytes,
   (a.provider_quota_bytes-a.server_headroom_bytes-a.observed_server_bytes-greatest(0,(select coalesce(sum(s.budget_bytes),0) from site_admin_pilot.site_sql_pool_slots s where s.authority_id=a.id)-a.observed_schema_bytes))/a.slot_budget_bytes,
   (a.schema_table_limit-greatest(a.observed_tables,(select coalesce(sum(s.table_budget),0) from site_admin_pilot.site_sql_pool_slots s where s.authority_id=a.id)))/a.slot_table_budget
  )) else null end
 )order by a.resource_key,a.id) from site_admin_pilot.site_sql_authorities a),'[]'::jsonb),
 'hostings',coalesce((select jsonb_agg(jsonb_build_object(
  'hostingKey',h.hosting_key,'state',h.state,'observedAt',h.observed_at,'maxObservationAgeSeconds',h.max_observation_age_seconds,
  'observedBytes',h.observed_bytes,'observedSlots',h.observed_slots,'observedManagedBytes',h.observed_managed_bytes,'observedManagedSlots',h.observed_managed_slots,'quotaBytes',h.quota_bytes,'headroomBytes',h.headroom_bytes,'slotBudgetBytes',h.slot_budget_bytes,
  'maxSlots',h.max_slots,'activeSlots',(select count(*) from site_admin_pilot.site_sql_pool_slots s join site_admin_pilot.site_sql_authorities a on a.id=s.authority_id where a.hosting_key=h.hosting_key),
  'capacityFresh',site_admin_pilot.site_sql_pool_hosting_fresh(h.hosting_key),
  'availableSlots',site_admin_pilot.site_sql_pool_available_hosting_slots(h.hosting_key)
 )order by h.hosting_key) from site_admin_pilot.site_sql_hosting_resources h),'[]'::jsonb)) from site_admin_pilot.site_sql_pool_policy p where p.id=1;
$$;
-- Import scope excludes the private Base14 staging installation. Import remains
-- blocked pending real V4 qualification and does not create ready proof.
create or replace function site_admin_pilot.site_sql_pool_import_candidate(p_authority_id uuid,p_pool_id uuid,p_prefix text,p_schema_name text,p_database_user text) returns uuid language plpgsql security invoker set search_path='' as $$
declare a site_admin_pilot.site_sql_authorities%rowtype;u site_admin_pilot.site_wordpress_pool%rowtype;sid uuid;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id for update;
 if not found then raise exception 'SITE_SQL_AUTHORITY_REQUIRED';end if;
 select * into u from site_admin_pilot.site_wordpress_pool where id=p_pool_id for update;
 if not found or u.display_name!~'^Base ([1-9]|1[0-3])$' or coalesce(p_prefix,'')!~'^inrcy_pool_[a-f0-9]{10}_$'
  or coalesce(p_schema_name,'')!~'^[A-Za-z0-9_]{1,48}$' or coalesce(p_database_user,'')!~'^inrcy_[ms]_[a-f0-9]{8}$'
  or exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where pool_id=u.id)then raise exception 'SITE_SQL_MIGRATION_SCOPE_REQUIRED';end if;
 select id into sid from site_admin_pilot.site_sql_pool_slots where pool_id=p_pool_id;
 if found then if not exists(select 1 from site_admin_pilot.site_sql_pool_slots where id=sid and authority_id=a.id and prefix=p_prefix and schema_name=p_schema_name and database_user=p_database_user)then raise exception 'SITE_SQL_CONFLICT';end if;return sid;end if;
 if not site_admin_pilot.site_sql_pool_capacity(a.id,1)then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
 update site_admin_pilot.site_wordpress_pool set qualification_status='blocked',version=version+1,updated_at=clock_timestamp() where id=u.id;
 insert into site_admin_pilot.site_sql_pool_slots(authority_id,pool_id,prefix,schema_name,database_user,kind,sql_credential_policy_version,budget_bytes,table_budget)
  values(a.id,u.id,p_prefix,p_schema_name,p_database_user,'migrate_blank',1,a.slot_budget_bytes,a.slot_table_budget)returning id into sid;return sid;
end;$$;
do $$declare f record;begin
 for f in select p.oid::regprocedure name from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='site_admin_pilot' and p.proname like 'site_sql_pool_%' loop
  execute 'revoke all on function '||f.name||' from public,anon,authenticated';
  execute 'grant execute on function '||f.name||' to service_role';
 end loop;
end;$$;
revoke all on function site_admin_pilot.site_wordpress_pool_reserve(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function site_admin_pilot.site_wordpress_pool_reserve(uuid,uuid,uuid,text) to service_role;
comment on table site_admin_pilot.site_sql_pool_policy is 'Global free reserve target (minimum five) plus durable waiting demand. Worker budget is global; changing this policy never orders infrastructure.';
comment on table site_admin_pilot.site_sql_hosting_resources is 'Verified physical hosting headroom independent from WCD SQL headroom. Unknown or stale observations prevent new allocation and preparation, while customer demand stays durable.';


-- SOURCE 20261208210201_site_pool_publication_recovery.sql; SHA256 8dbf5c44265d02c1f61c2db858fbe754fa843839a8638765da47ee8efd393322
-- Durable final publication intents. No request without an explicit final
-- publication key can enter this worker queue. No WordPress call runs in SQL.
alter table site_admin_pilot.site_sql_pool_policy add column publication_max_parallel integer not null default 2 check(publication_max_parallel between 1 and 2);
alter table site_admin_pilot.site_sql_pool_demands add constraint site_sql_pool_demand_account_scope unique(id,account_id);
create table site_admin_pilot.site_sql_pool_publication_jobs (
 demand_id uuid primary key references site_admin_pilot.site_sql_pool_demands(id) on delete restrict,
 account_id uuid not null references public.inrcy_accounts(id) on delete restrict,
 status text not null default 'waiting' check(status in('waiting','processing','completed','needs_attention')),
 epoch integer not null default 0 check(epoch>=0), fence uuid, worker_id uuid, lease_expires_at timestamptz,
 attempts integer not null default 0 check(attempts>=0), next_attempt_at timestamptz not null default now(),
 last_error_code text check(last_error_code ~ '^[A-Z_]{3,80}$'), completed_at timestamptz,
 last_settled_epoch integer, last_settled_fence uuid, last_settled_outcome text, last_settled_result jsonb,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 foreign key(demand_id,account_id)references site_admin_pilot.site_sql_pool_demands(id,account_id)on delete restrict,
 check((status='completed')=(completed_at is not null)),
 check(status<>'processing' or(fence is not null and worker_id is not null and lease_expires_at is not null and epoch>0))
);
create index site_sql_publication_work on site_admin_pilot.site_sql_pool_publication_jobs(next_attempt_at,created_at,demand_id) where status in('waiting','processing');
create unique index site_sql_publication_one_active_account on site_admin_pilot.site_sql_pool_publication_jobs(account_id)where status in('waiting','processing','needs_attention');
create table site_admin_pilot.site_sql_pool_publication_claims (
 worker_id uuid primary key, jobs jsonb not null check(jsonb_typeof(jobs)='array' and jsonb_array_length(jobs)<=2),
 created_at timestamptz not null default now()
);
alter table site_admin_pilot.site_sql_pool_publication_jobs enable row level security;
alter table site_admin_pilot.site_sql_pool_publication_claims enable row level security;
revoke all on site_admin_pilot.site_sql_pool_publication_jobs,site_admin_pilot.site_sql_pool_publication_claims from public,anon,authenticated,service_role;
grant select,insert,update on site_admin_pilot.site_sql_pool_publication_jobs,site_admin_pilot.site_sql_pool_publication_claims to service_role;
create function site_admin_pilot.site_sql_pool_enqueue_publication() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if new.status='reserved' and new.assignment_id is not null and new.project is not null and new.project_serialized is not null and new.publication_idempotency_key is not null then
  insert into site_admin_pilot.site_sql_pool_publication_jobs(demand_id,account_id)values(new.id,new.account_id)on conflict(demand_id)do nothing;
 end if;
 return new;
end;$$;
create trigger site_sql_pool_publication_intent after insert or update on site_admin_pilot.site_sql_pool_demands for each row execute function site_admin_pilot.site_sql_pool_enqueue_publication();
insert into site_admin_pilot.site_sql_pool_publication_jobs(demand_id,account_id)
 select id,account_id from site_admin_pilot.site_sql_pool_demands where status='reserved' and assignment_id is not null and project is not null and project_serialized is not null and publication_idempotency_key is not null
 on conflict(demand_id)do nothing;
alter function site_admin_pilot.site_sql_pool_request(uuid,uuid,uuid,text,text,text,uuid,integer)rename to site_sql_pool_request_internal;
create function site_admin_pilot.site_sql_pool_request(p_account_id uuid,p_actor_id uuid,p_idempotency_key uuid,p_request_hash text,p_project_hash text,p_project_serialized text default null,p_publication_idempotency_key uuid default null,p_publication_expected_version integer default null)returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 perform 1 from public.inrcy_accounts where id=p_account_id for update;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 perform 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id for key share;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 if p_publication_idempotency_key is not null and exists(
  select 1 from site_admin_pilot.site_sql_pool_demands d where d.account_id=p_account_id and d.idempotency_key<>p_idempotency_key and d.publication_idempotency_key is not null
   and not exists(select 1 from site_admin_pilot.site_sql_pool_publication_jobs j where j.demand_id=d.id and j.status='completed')
 )then raise exception 'SITE_POOL_CONFLICT';end if;
 return site_admin_pilot.site_sql_pool_request_internal(p_account_id,p_actor_id,p_idempotency_key,p_request_hash,p_project_hash,p_project_serialized,p_publication_idempotency_key,p_publication_expected_version);
end;$$;
create function site_admin_pilot.site_sql_pool_publication_dto(p_job site_admin_pilot.site_sql_pool_publication_jobs) returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('demandId',d.id,'accountId',d.account_id,'actorId',d.actor_id,'assignmentId',d.assignment_id,
  'status',d.status,'assignmentStatus',a.status,'jobStatus',p_job.status,'project',d.project,'projectHash',d.project_hash,
  'idempotencyKey',d.idempotency_key,'publicationKey',d.publication_idempotency_key,'publicationExpectedVersion',d.publication_expected_version,
  'epoch',p_job.epoch,'fence',p_job.fence,'leaseExpiresAt',p_job.lease_expires_at,'attempts',p_job.attempts)
 from site_admin_pilot.site_sql_pool_demands d join site_admin_pilot.site_wordpress_pool_assignments a on a.id=d.assignment_id where d.id=p_job.demand_id;
$$;
create function site_admin_pilot.site_sql_pool_publication_claim(p_worker_id uuid,p_limit integer default 2) returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare p site_admin_pilot.site_sql_pool_policy%rowtype;j site_admin_pilot.site_sql_pool_publication_jobs%rowtype;c site_admin_pilot.site_sql_pool_publication_claims%rowtype;
 e jsonb;result jsonb='[]'::jsonb;journal jsonb='[]'::jsonb;n integer;available integer;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if p_worker_id is null or p_limit is null or p_limit not between 1 and 2 then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 select * into p from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into c from site_admin_pilot.site_sql_pool_publication_claims where worker_id=p_worker_id;
 if found then
  for e in select value from jsonb_array_elements(c.jobs)loop
   select * into j from site_admin_pilot.site_sql_pool_publication_jobs where demand_id=(e->>'demandId')::uuid;
   if not found or j.epoch is distinct from(e->>'epoch')::integer or j.fence is distinct from(e->>'fence')::uuid
    or j.status='processing' and j.lease_expires_at<=clock_timestamp()then raise exception 'SITE_SQL_LEASE_CONFLICT';end if;
   if j.status='processing' then result=result||jsonb_build_array(site_admin_pilot.site_sql_pool_publication_dto(j));end if;
  end loop;
  return result;
 end if;
 select count(*) into n from site_admin_pilot.site_sql_pool_publication_jobs where status='processing' and lease_expires_at>clock_timestamp();
 available=least(p_limit,greatest(0,p.publication_max_parallel-n));
 for j in select jj.* from site_admin_pilot.site_sql_pool_publication_jobs jj join site_admin_pilot.site_sql_pool_demands d on d.id=jj.demand_id
  join site_admin_pilot.site_wordpress_pool_assignments a on a.id=d.assignment_id and a.account_id=d.account_id and a.status in('reserved','assigned')
  where d.status='reserved' and d.project is not null and d.project_serialized is not null and d.publication_idempotency_key is not null
   and site_admin_pilot.site_sql_pool_demand_eligible(d.account_id,d.actor_id)
   and(jj.status='waiting' and jj.next_attempt_at<=clock_timestamp() or jj.status='processing' and jj.lease_expires_at<=clock_timestamp())
  order by jj.next_attempt_at,jj.created_at,jj.demand_id limit available for update of jj skip locked loop
  update site_admin_pilot.site_sql_pool_publication_jobs set status='processing',epoch=epoch+1,fence=gen_random_uuid(),worker_id=p_worker_id,
   lease_expires_at=clock_timestamp()+interval '180 seconds',attempts=attempts+1,updated_at=clock_timestamp() where demand_id=j.demand_id returning * into j;
  result=result||jsonb_build_array(site_admin_pilot.site_sql_pool_publication_dto(j));
  journal=journal||jsonb_build_array(jsonb_build_object('demandId',j.demand_id,'epoch',j.epoch,'fence',j.fence));
 end loop;
 insert into site_admin_pilot.site_sql_pool_publication_claims(worker_id,jobs)values(p_worker_id,journal);
 return result;
end;$$;
create function site_admin_pilot.site_sql_pool_publication_renew(p_demand_id uuid,p_epoch integer,p_fence uuid) returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare j site_admin_pilot.site_sql_pool_publication_jobs%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into j from site_admin_pilot.site_sql_pool_publication_jobs where demand_id=p_demand_id for update;
 if not found or j.status<>'processing' or j.epoch is distinct from p_epoch or j.fence is distinct from p_fence or j.lease_expires_at<=clock_timestamp()then raise exception 'SITE_SQL_LEASE_CONFLICT';end if;
 update site_admin_pilot.site_sql_pool_publication_jobs set lease_expires_at=clock_timestamp()+interval '180 seconds',updated_at=clock_timestamp() where demand_id=j.demand_id returning * into j;
 return site_admin_pilot.site_sql_pool_publication_dto(j);
end;$$;
create function site_admin_pilot.site_sql_pool_publication_settle(p_demand_id uuid,p_epoch integer,p_fence uuid,p_outcome text,p_code text default null) returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare j site_admin_pilot.site_sql_pool_publication_jobs%rowtype;d site_admin_pilot.site_sql_pool_demands%rowtype;r jsonb;delay_seconds integer;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if p_outcome is null or p_outcome not in('completed','retry','attention') or p_code is not null and p_code!~'^[A-Z_]{3,80}$'
  or p_outcome<>'completed' and p_code is null then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into j from site_admin_pilot.site_sql_pool_publication_jobs where demand_id=p_demand_id for update;
 if not found then raise exception 'SITE_SQL_LEASE_CONFLICT';end if;
 if j.status='completed'and j.epoch is not distinct from p_epoch and j.fence is not distinct from p_fence and p_outcome='completed'then
  select * into d from site_admin_pilot.site_sql_pool_demands where id=j.demand_id;
  if not exists(select 1 from site_admin_pilot.site_creation_publications pp where pp.account_id=d.account_id and pp.assignment_id=d.assignment_id and pp.idempotency_key=d.publication_idempotency_key and pp.project_hash=d.project_hash and pp.expected_remote_version=d.publication_expected_version and pp.status='applied'and pp.receipt is not null)then raise exception 'SITE_SQL_RECONCILIATION_REQUIRED';end if;
  return jsonb_build_object('demandId',j.demand_id,'status',j.status,'nextAttemptAt',j.next_attempt_at,'completedAt',j.completed_at);
 end if;
 if j.last_settled_epoch is not distinct from p_epoch and j.last_settled_fence is not distinct from p_fence then
  if j.last_settled_outcome is distinct from p_outcome then raise exception 'SITE_SQL_CONFLICT';end if;
  return j.last_settled_result;
 end if;
 if j.status<>'processing' or j.epoch is distinct from p_epoch or j.fence is distinct from p_fence or j.lease_expires_at<=clock_timestamp()then raise exception 'SITE_SQL_LEASE_CONFLICT';end if;
 select * into d from site_admin_pilot.site_sql_pool_demands where id=j.demand_id;
 if p_outcome='completed' and not exists(select 1 from site_admin_pilot.site_creation_publications pp where pp.account_id=d.account_id and pp.assignment_id=d.assignment_id
  and pp.idempotency_key=d.publication_idempotency_key and pp.project_hash=d.project_hash and pp.expected_remote_version=d.publication_expected_version and pp.status='applied' and pp.receipt is not null)then raise exception 'SITE_SQL_RECONCILIATION_REQUIRED';end if;
 delay_seconds=least(3600,(30*power(2,least(greatest(j.attempts-1,0),7)))::integer);
 update site_admin_pilot.site_sql_pool_publication_jobs set status=case p_outcome when 'completed'then'completed'when'attention'then'needs_attention'else'waiting'end,
  completed_at=case when p_outcome='completed'then clock_timestamp()end,
  next_attempt_at=case when p_outcome='retry'then clock_timestamp()+make_interval(secs=>delay_seconds)else next_attempt_at end,
  lease_expires_at=null,last_error_code=p_code,updated_at=clock_timestamp() where demand_id=j.demand_id returning * into j;
 r=jsonb_build_object('demandId',j.demand_id,'status',j.status,'nextAttemptAt',j.next_attempt_at,'completedAt',j.completed_at);
 update site_admin_pilot.site_sql_pool_publication_jobs set last_settled_epoch=p_epoch,last_settled_fence=p_fence,last_settled_outcome=p_outcome,last_settled_result=r where demand_id=j.demand_id;
 return r;
end;$$;
-- Keep the measured infrastructure status and add durable publication visibility.
alter function site_admin_pilot.site_sql_pool_status() rename to site_sql_pool_infrastructure_status;
create function site_admin_pilot.site_sql_pool_status() returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_set(s,'{global}',s->'global'||jsonb_build_object(
  'publicationWaiting',(select count(*) from site_admin_pilot.site_sql_pool_publication_jobs where status='waiting'),
  'publicationProcessing',(select count(*) from site_admin_pilot.site_sql_pool_publication_jobs where status='processing'),
  'publicationNeedsAttention',(select count(*) from site_admin_pilot.site_sql_pool_publication_jobs where status='needs_attention'),
  'publicationOldestAt',(select min(created_at) from site_admin_pilot.site_sql_pool_publication_jobs where status in('waiting','processing','needs_attention'))
 ))from(select site_admin_pilot.site_sql_pool_infrastructure_status() s)t;
$$;
do $$declare f record;begin
 for f in select p.oid::regprocedure name from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='site_admin_pilot' and p.proname like 'site_sql_pool_%' loop
  execute 'revoke all on function '||f.name||' from public,anon,authenticated';execute 'grant execute on function '||f.name||' to service_role';
 end loop;
end;$$;
comment on table site_admin_pilot.site_sql_pool_publication_jobs is 'Final user publication intents only. Expired or uncertain work reconciles the same project/publication key/assigned installation. Completed work is never claimed again.';


-- SOURCE 20261208210506_prestige_site_creation_entitlements.sql; SHA256 598e97fb196c102de9d6a0bd853ebc98622010640f28996527b2a5a70140ad1d
create table site_admin_pilot.site_creation_entitlement_payments (
 id uuid primary key default gen_random_uuid(),account_id uuid not null references public.inrcy_accounts(id) on delete restrict,
 billing_provider text not null check(billing_provider in('stripe','invoice','bank_transfer')),
 billing_reference text not null check(billing_reference ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{1,255}$'),
 amount_ht_cents integer not null check(amount_ht_cents>0),currency text not null default 'EUR'check(currency='EUR'),
 settled_at timestamptz not null,payment_proof_hash text not null check(payment_proof_hash ~ '^[a-f0-9]{64}$'),
 valid_from timestamptz not null,valid_until timestamptz not null check(valid_until>valid_from),
 created_at timestamptz not null default now(),unique(billing_provider,billing_reference)
);
create table site_admin_pilot.site_creation_entitlements (
 account_id uuid primary key references public.inrcy_accounts(id) on delete restrict,id uuid not null unique default gen_random_uuid(),
 state text not null check(state in('active','suspended','revoked')),
 valid_from timestamptz not null,valid_until timestamptz not null check(valid_until>valid_from),
 amount_ht_cents integer not null check(amount_ht_cents>0),currency text not null default 'EUR'check(currency='EUR'),
 billing_provider text not null check(billing_provider in('stripe','invoice','bank_transfer')),
 billing_reference text not null check(billing_reference ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{1,255}$'),
 payment_id uuid not null references site_admin_pilot.site_creation_entitlement_payments(id) on delete restrict,
 approved_by uuid not null references auth.users(id) on delete restrict,approved_at timestamptz not null default now(),
 agreement_proof_hash text not null check(agreement_proof_hash ~ '^[a-f0-9]{64}$'),
 reason text not null check(length(btrim(reason))between 8 and 1000),version integer not null default 1 check(version>0),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create table site_admin_pilot.site_creation_entitlement_events (
 idempotency_key uuid primary key,account_id uuid not null references public.inrcy_accounts(id) on delete restrict,
 approved_by uuid not null references auth.users(id) on delete restrict,
 action text not null check(action in('activate','suspend','revoke')),request_hash text not null check(request_hash ~ '^[a-f0-9]{64}$'),
 previous_version integer not null check(previous_version>=0),next_version integer not null check(next_version=previous_version+1),
 reason text not null check(length(btrim(reason))between 8 and 1000),before_state jsonb,after_state jsonb not null,
 result jsonb not null,created_at timestamptz not null default now()
);
alter table site_admin_pilot.site_creation_entitlements enable row level security;
alter table site_admin_pilot.site_creation_entitlement_payments enable row level security;
alter table site_admin_pilot.site_creation_entitlement_events enable row level security;
revoke all on site_admin_pilot.site_creation_entitlements,site_admin_pilot.site_creation_entitlement_payments,site_admin_pilot.site_creation_entitlement_events from public,anon,authenticated,service_role;
grant select,insert,update on site_admin_pilot.site_creation_entitlements to service_role;
grant select,insert on site_admin_pilot.site_creation_entitlement_payments,site_admin_pilot.site_creation_entitlement_events to service_role;
create function site_admin_pilot.site_creation_entitlement_is_admin(p_actor_id uuid) returns boolean language sql stable security invoker set search_path='' as $$
 select p_actor_id is not null and(p_actor_id='670b527d-5e08-42b4-ba95-e58e812339eb'::uuid
  or exists(select 1 from public.profiles where user_id=p_actor_id and role='admin'));
$$;
create function site_admin_pilot.site_creation_entitlement_founder_active(p_account_id uuid) returns boolean language sql stable security invoker set search_path='' as $$
 with owner as(select min(m.auth_user_id::text)::uuid id from public.inrcy_account_members m where m.account_id=p_account_id and m.role='owner' having count(distinct m.auth_user_id)=1)
 select exists(select 1 from owner o join public.subscriptions s on s.user_id=o.id where s.plan::text='Founder' and s.status::text='active'
  and(s.start_date is null or s.start_date<=current_date)and(s.end_date is null or s.end_date>=current_date)
  and not exists(select 1 from public.inrcy_account_subscriptions c where c.account_id=p_account_id and c.auth_user_id=o.id));
$$;
create function site_admin_pilot.site_creation_entitlement_status(p_account_id uuid) returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('active',e.state='active' and e.valid_from<=now() and e.valid_until>now() and site_admin_pilot.site_creation_entitlement_founder_active(e.account_id),
  'validFrom',e.valid_from,'validUntil',e.valid_until,'approved',e.approved_by is not null and e.approved_at is not null and e.agreement_proof_hash is not null,
  'billed',p.account_id=e.account_id and p.billing_provider=e.billing_provider and p.billing_reference=e.billing_reference and p.amount_ht_cents=e.amount_ht_cents
   and p.currency=e.currency and p.valid_from=e.valid_from and p.valid_until=e.valid_until and p.settled_at<=now() and p.payment_proof_hash is not null,
  'version',e.version)
 from site_admin_pilot.site_creation_entitlements e join site_admin_pilot.site_creation_entitlement_payments p on p.id=e.payment_id where e.account_id=p_account_id;
$$;
create or replace function site_admin_pilot.site_sql_pool_demand_eligible(p_account_id uuid,p_actor_id uuid)returns boolean language plpgsql stable security invoker set search_path='' as $$
declare owner_id uuid;owner_count integer;plan_name text;sub_status text;starts date;ends date;option_status jsonb;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 if not exists(select 1 from public.inrcy_account_members m where m.account_id=p_account_id and m.auth_user_id=p_actor_id and m.role in('owner','admin','member'))then return false;end if;
 if site_admin_pilot.site_creation_entitlement_is_admin(p_actor_id)and site_admin_pilot.site_creation_entitlement_is_admin(p_account_id)then return true;end if;
 select count(distinct m.auth_user_id),min(m.auth_user_id::text)::uuid into owner_count,owner_id from public.inrcy_account_members m where m.account_id=p_account_id and m.role='owner';
 if owner_count<>1 then return false;end if;
 select c.plan::text,c.status::text,c.start_date,c.end_date into plan_name,sub_status,starts,ends from public.inrcy_account_subscriptions c where c.account_id=p_account_id and c.auth_user_id=owner_id;
 if not found then select s.plan::text,s.status::text,s.start_date,s.end_date into plan_name,sub_status,starts,ends from public.subscriptions s where s.user_id=owner_id;end if;
 if sub_status is distinct from 'active'or starts>current_date or ends<current_date then return false;end if;
 if plan_name='Prestige'then return true;end if;
 if plan_name is distinct from 'Founder'then return false;end if;
 option_status=site_admin_pilot.site_creation_entitlement_status(p_account_id);
 return coalesce(option_status @> '{"active":true,"approved":true,"billed":true}'::jsonb,false);
end;$$;
revoke all on function site_admin_pilot.site_sql_pool_demand_eligible(uuid,uuid)from public,anon,authenticated;
grant execute on function site_admin_pilot.site_sql_pool_demand_eligible(uuid,uuid)to service_role;
create function site_admin_pilot.site_creation_entitlement_guard() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if(new.id,new.account_id,new.created_at)is distinct from(old.id,old.account_id,old.created_at)or new.version<>old.version+1 then raise exception 'SITE_ENTITLEMENT_CONFLICT';end if;
 return new;
end;$$;
create trigger site_creation_entitlement_scope before update on site_admin_pilot.site_creation_entitlements for each row execute function site_admin_pilot.site_creation_entitlement_guard();
create function site_admin_pilot.site_creation_entitlement_activate(p_account_id uuid,p_expected_version integer,p_idempotency_key uuid,p_approved_by uuid,
 p_amount_ht_cents integer,p_billing_provider text,p_billing_reference text,p_valid_from timestamptz,p_valid_until timestamptz,p_reason text,
 p_payment_settled_at timestamptz,p_payment_proof_hash text,p_agreement_proof_hash text)returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare e site_admin_pilot.site_creation_entitlements%rowtype;payment site_admin_pilot.site_creation_entitlement_payments%rowtype;event site_admin_pilot.site_creation_entitlement_events%rowtype;
 v integer;h text;before_json jsonb;r jsonb;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_approved_by);
 if not site_admin_pilot.site_creation_entitlement_is_admin(p_approved_by)then raise exception 'SITE_ENTITLEMENT_ADMIN_REQUIRED';end if;
 if p_idempotency_key is null or p_expected_version is null or p_expected_version<0 or p_amount_ht_cents is null or p_amount_ht_cents<=0
  or p_billing_provider is null or p_billing_provider not in('stripe','invoice','bank_transfer')or coalesce(p_billing_reference,'')!~'^[A-Za-z0-9][A-Za-z0-9._:/-]{1,255}$'
  or p_valid_from is null or p_valid_until is null or p_valid_until<=p_valid_from or p_valid_until<=clock_timestamp()
  or p_reason is null or length(btrim(p_reason))not between 8 and 1000 or p_payment_settled_at is null or p_payment_settled_at>clock_timestamp()
  or coalesce(p_payment_proof_hash,'')!~'^[a-f0-9]{64}$'or coalesce(p_agreement_proof_hash,'')!~'^[a-f0-9]{64}$'then raise exception 'SITE_ENTITLEMENT_INVALID_REQUEST';end if;
 h=encode(sha256(convert_to(jsonb_build_object('account',p_account_id,'expectedVersion',p_expected_version,'approver',p_approved_by,'amount',p_amount_ht_cents,'provider',p_billing_provider,'reference',p_billing_reference,'from',p_valid_from,'until',p_valid_until,'reason',p_reason,'settledAt',p_payment_settled_at,'payment',p_payment_proof_hash,'agreement',p_agreement_proof_hash)::text,'UTF8')),'hex');
 perform 1 from public.inrcy_accounts where id=p_account_id for update;if not found then raise exception 'SITE_ENTITLEMENT_CONFLICT';end if;
 select * into event from site_admin_pilot.site_creation_entitlement_events where idempotency_key=p_idempotency_key;
 if found then if event.account_id<>p_account_id or event.action<>'activate'or event.request_hash<>h then raise exception 'SITE_ENTITLEMENT_CONFLICT';end if;return event.result;end if;
 if not site_admin_pilot.site_creation_entitlement_founder_active(p_account_id)then raise exception 'SITE_ENTITLEMENT_FOUNDER_REQUIRED';end if;
 select * into e from site_admin_pilot.site_creation_entitlements where account_id=p_account_id for update;
 v=case when found then e.version else 0 end;before_json=case when v>0 then to_jsonb(e)end;
 if v<>p_expected_version then raise exception 'SITE_ENTITLEMENT_CONFLICT';end if;
 select * into payment from site_admin_pilot.site_creation_entitlement_payments where billing_provider=p_billing_provider and billing_reference=p_billing_reference;
 if found then
  if(payment.account_id,payment.amount_ht_cents,payment.valid_from,payment.valid_until,payment.settled_at,payment.payment_proof_hash)
   is distinct from(p_account_id,p_amount_ht_cents,p_valid_from,p_valid_until,p_payment_settled_at,p_payment_proof_hash)then raise exception 'SITE_ENTITLEMENT_PAYMENT_CONFLICT';end if;
 else
  insert into site_admin_pilot.site_creation_entitlement_payments(account_id,billing_provider,billing_reference,amount_ht_cents,settled_at,payment_proof_hash,valid_from,valid_until)
   values(p_account_id,p_billing_provider,p_billing_reference,p_amount_ht_cents,p_payment_settled_at,p_payment_proof_hash,p_valid_from,p_valid_until)returning * into payment;
 end if;
 insert into site_admin_pilot.site_creation_entitlements(account_id,state,valid_from,valid_until,amount_ht_cents,billing_provider,billing_reference,payment_id,approved_by,agreement_proof_hash,reason)
 values(p_account_id,'active',p_valid_from,p_valid_until,p_amount_ht_cents,p_billing_provider,p_billing_reference,payment.id,p_approved_by,p_agreement_proof_hash,p_reason)
 on conflict(account_id)do update set state='active',valid_from=excluded.valid_from,valid_until=excluded.valid_until,amount_ht_cents=excluded.amount_ht_cents,
  billing_provider=excluded.billing_provider,billing_reference=excluded.billing_reference,payment_id=excluded.payment_id,approved_by=excluded.approved_by,approved_at=clock_timestamp(),
  agreement_proof_hash=excluded.agreement_proof_hash,reason=excluded.reason,version=site_admin_pilot.site_creation_entitlements.version+1,updated_at=clock_timestamp()returning * into e;
 r=jsonb_build_object('entitlementId',e.id,'accountId',e.account_id,'state',e.state,'version',e.version,'validFrom',e.valid_from,'validUntil',e.valid_until);
 insert into site_admin_pilot.site_creation_entitlement_events(idempotency_key,account_id,approved_by,action,request_hash,previous_version,next_version,reason,before_state,after_state,result)
  values(p_idempotency_key,p_account_id,p_approved_by,'activate',h,v,e.version,p_reason,before_json,to_jsonb(e),r);return r;
end;$$;
create function site_admin_pilot.site_creation_entitlement_change_state(p_account_id uuid,p_expected_version integer,p_idempotency_key uuid,p_approved_by uuid,p_state text,p_reason text) returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare e site_admin_pilot.site_creation_entitlements%rowtype;event site_admin_pilot.site_creation_entitlement_events%rowtype;h text;r jsonb;before_json jsonb;v integer;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_approved_by);
 if not site_admin_pilot.site_creation_entitlement_is_admin(p_approved_by)then raise exception 'SITE_ENTITLEMENT_ADMIN_REQUIRED';end if;
 if p_idempotency_key is null or p_state is null or p_state not in('suspended','revoked')or p_expected_version is null or p_expected_version<1
  or p_reason is null or length(btrim(p_reason))not between 8 and 1000 then raise exception 'SITE_ENTITLEMENT_INVALID_REQUEST';end if;
 h=encode(sha256(convert_to(jsonb_build_object('account',p_account_id,'expectedVersion',p_expected_version,'approver',p_approved_by,'state',p_state,'reason',p_reason)::text,'UTF8')),'hex');
 perform 1 from public.inrcy_accounts where id=p_account_id for update;
 select * into event from site_admin_pilot.site_creation_entitlement_events where idempotency_key=p_idempotency_key;
 if found then if event.account_id<>p_account_id or event.request_hash<>h or event.action<>(case p_state when'suspended'then'suspend'else'revoke'end)then raise exception 'SITE_ENTITLEMENT_CONFLICT';end if;return event.result;end if;
 select * into e from site_admin_pilot.site_creation_entitlements where account_id=p_account_id for update;
 if not found or e.version<>p_expected_version then raise exception 'SITE_ENTITLEMENT_CONFLICT';end if;
 before_json=to_jsonb(e);v=e.version;
 update site_admin_pilot.site_creation_entitlements set state=p_state,reason=p_reason,version=version+1,updated_at=clock_timestamp()where account_id=e.account_id returning * into e;
 r=jsonb_build_object('entitlementId',e.id,'accountId',e.account_id,'state',e.state,'version',e.version,'validFrom',e.valid_from,'validUntil',e.valid_until);
 insert into site_admin_pilot.site_creation_entitlement_events(idempotency_key,account_id,approved_by,action,request_hash,previous_version,next_version,reason,before_state,after_state,result)
  values(p_idempotency_key,p_account_id,p_approved_by,case p_state when'suspended'then'suspend'else'revoke'end,h,v,e.version,p_reason,before_json,to_jsonb(e),r);return r;
end;$$;
do $$declare f record;begin
 for f in select p.oid::regprocedure name from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='site_admin_pilot' and p.proname like 'site_creation_entitlement_%'loop
  execute 'revoke all on function '||f.name||' from public,anon,authenticated';execute 'grant execute on function '||f.name||' to service_role';
 end loop;
end;$$;
comment on table site_admin_pilot.site_creation_entitlements is 'Paid site creation/hosting option for an active Founder account only. Explicit admin approval, bounded paid validity and agreement/payment evidence required. No subscription upgrade and no current account is granted an option by this migration.';
comment on table site_admin_pilot.site_creation_entitlement_events is 'Private append-only CAS/idempotency audit of negotiated paid Founder site options. No user metadata can grant this right.';


-- SOURCE 20261208211858_site_native_gateway.sql; SHA256 b824cda479f4635ff77fd9029e286d00c307d037e5d8b4dd61fe96e18abef4c3
-- Native hosts never receive the app service role, app encryption master or OVH CK.
-- Stable effects survive new request nonces. Uncertain effects are never reclaimed blindly.
create table site_admin_pilot.site_native_gateway_effects(
 id uuid primary key default gen_random_uuid(), authority_id uuid not null references site_admin_pilot.site_sql_authorities(id),
 effect_key text not null check(length(effect_key) between 3 and 180), payload_hash text not null check(payload_hash~'^[a-f0-9]{64}$'),
 operation text not null check(operation in('authority','managed_slots','slot','pool','route','qualify','record_route','ovh')),
 slot_id uuid references site_admin_pilot.site_sql_pool_slots(id), state text not null default 'processing' check(state in('processing','completed','unknown')),
 result jsonb, qualification_intent jsonb, created_at timestamptz not null default clock_timestamp(), completed_at timestamptz,
 unique(authority_id,effect_key),check(result is null or octet_length(result::text)<=1048576),check(qualification_intent is null or octet_length(qualification_intent::text)<=4096)
);
create table site_admin_pilot.site_native_gateway_requests(
 authority_id uuid not null references site_admin_pilot.site_sql_authorities(id), request_id text not null check(request_id~'^[a-f0-9]{32}$'),
 request_hash text not null check(request_hash~'^[a-f0-9]{64}$'),effect_id uuid not null references site_admin_pilot.site_native_gateway_effects(id),
 created_at timestamptz not null default clock_timestamp(),primary key(authority_id,request_id)
);
alter table site_admin_pilot.site_native_gateway_effects enable row level security;
alter table site_admin_pilot.site_native_gateway_requests enable row level security;
revoke all on site_admin_pilot.site_native_gateway_effects,site_admin_pilot.site_native_gateway_requests from public,anon,authenticated;
grant select,insert,update,delete on site_admin_pilot.site_native_gateway_effects,site_admin_pilot.site_native_gateway_requests to service_role;
create index site_native_gateway_request_retention on site_admin_pilot.site_native_gateway_requests(authority_id,created_at);
create index site_native_gateway_effect_retention on site_admin_pilot.site_native_gateway_effects(authority_id,created_at);
create function site_admin_pilot.site_native_gateway_begin(p_authority_id uuid,p_request_id text,p_request_hash text,p_effect_key text,p_payload_hash text,p_operation text,p_slot_id uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare r site_admin_pilot.site_native_gateway_requests%rowtype;e site_admin_pilot.site_native_gateway_effects%rowtype;claimed boolean=false;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if p_request_id is null or p_request_hash is null or p_payload_hash is null or p_effect_key is null or p_operation is null
  or p_request_id!~'^[a-f0-9]{32}$' or p_request_hash!~'^[a-f0-9]{64}$' or p_payload_hash!~'^[a-f0-9]{64}$' or length(p_effect_key)not between 3 and 180
  or p_operation not in('authority','managed_slots','slot','pool','route','qualify','record_route','ovh') then raise exception 'SITE_SQL_GATEWAY_INVALID_REQUEST';end if;
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 perform 1 from site_admin_pilot.site_sql_authorities where id=p_authority_id and state='verified' and tls_verified and namespace_mode='database_per_site' for update;
 if not found then raise exception 'SITE_SQL_GATEWAY_SCOPE_REJECTED';end if;
 if p_slot_id is not null and not exists(select 1 from site_admin_pilot.site_sql_pool_slots where id=p_slot_id and authority_id=p_authority_id)then raise exception 'SITE_SQL_GATEWAY_SCOPE_REJECTED';end if;
 -- Expired wire nonces and read-only responses are housekeeping, not site data.
 -- Stable mutation effects (including uncertain ones) are never deleted here.
 delete from site_admin_pilot.site_native_gateway_requests where ctid in(select ctid from site_admin_pilot.site_native_gateway_requests where authority_id=p_authority_id and created_at<clock_timestamp()-interval '24 hours' limit 100);
 delete from site_admin_pilot.site_native_gateway_effects old_effect where old_effect.id in(select x.id from site_admin_pilot.site_native_gateway_effects x where x.authority_id=p_authority_id and x.created_at<clock_timestamp()-interval '24 hours' and x.effect_key~'^(authority|managed_slots|slot|pool|route|record_route|ovh):[a-f0-9]{32}$' and not exists(select 1 from site_admin_pilot.site_native_gateway_requests q where q.effect_id=x.id)limit 100);
 select * into r from site_admin_pilot.site_native_gateway_requests where authority_id=p_authority_id and request_id=p_request_id;
 if found then
  if r.request_hash<>p_request_hash then raise exception 'SITE_SQL_GATEWAY_REPLAY_CONFLICT';end if;
  select * into e from site_admin_pilot.site_native_gateway_effects where id=r.effect_id for update;
 else
  select * into e from site_admin_pilot.site_native_gateway_effects where authority_id=p_authority_id and effect_key=p_effect_key for update;
  if not found then
   -- One quota-refresh reservation per authority/minute, also across different caller IDs.
   if p_effect_key like 'quotaRefresh:%' and exists(select 1 from site_admin_pilot.site_native_gateway_effects where authority_id=p_authority_id and effect_key like 'quotaRefresh:%' and created_at>clock_timestamp()-interval '1 minute')then raise exception 'SITE_SQL_GATEWAY_RATE_LIMIT';end if;
   insert into site_admin_pilot.site_native_gateway_effects(authority_id,effect_key,payload_hash,operation,slot_id)values(p_authority_id,p_effect_key,p_payload_hash,p_operation,p_slot_id)returning * into e;claimed=true;
  end if;
  insert into site_admin_pilot.site_native_gateway_requests(authority_id,request_id,request_hash,effect_id)values(p_authority_id,p_request_id,p_request_hash,e.id);
 end if;
 if e.authority_id<>p_authority_id or e.payload_hash<>p_payload_hash or e.operation<>p_operation or e.slot_id is distinct from p_slot_id then raise exception 'SITE_SQL_GATEWAY_REPLAY_CONFLICT';end if;
 return jsonb_build_object('id',e.id,'claimed',claimed,'state',e.state,'result',e.result);
end;$$;
create function site_admin_pilot.site_native_gateway_finish(p_authority_id uuid,p_effect_id uuid,p_state text,p_result jsonb)returns boolean language plpgsql security invoker set search_path='' as $$
declare e site_admin_pilot.site_native_gateway_effects%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if p_state is null or p_state not in('completed','unknown') or p_state='completed' and p_result is null or octet_length(p_result::text)>1048576 then raise exception 'SITE_SQL_GATEWAY_INVALID_REQUEST';end if;
 select * into e from site_admin_pilot.site_native_gateway_effects where id=p_effect_id and authority_id=p_authority_id for update;
 if not found then raise exception 'SITE_SQL_GATEWAY_SCOPE_REJECTED';end if;
 if e.state='completed' then if p_state<>'completed' or e.result is distinct from p_result then raise exception 'SITE_SQL_GATEWAY_REPLAY_CONFLICT';end if;return true;end if;
 if e.state<>'processing' then raise exception 'SITE_SQL_GATEWAY_OUTCOME_UNKNOWN';end if;
 update site_admin_pilot.site_native_gateway_effects set state=p_state,result=case when p_state='completed' then p_result else null end,completed_at=clock_timestamp()where id=e.id;
 return true;
end;$$;
create function site_admin_pilot.site_native_gateway_assert_lease(p_authority_id uuid,p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer,p_mutation boolean default false)returns jsonb language plpgsql security invoker set search_path='' as $$
declare s site_admin_pilot.site_sql_pool_slots%rowtype;a site_admin_pilot.site_sql_authorities%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 s=site_admin_pilot.site_sql_pool_assert_lease(p_slot_id,p_epoch,p_fence,p_expected_version);
 select * into a from site_admin_pilot.site_sql_authorities where id=s.authority_id;
 if s.authority_id is distinct from p_authority_id or a.state<>'verified' or not a.tls_verified or a.namespace_mode<>'database_per_site' then raise exception 'SITE_SQL_GATEWAY_SCOPE_REJECTED';end if;
 if p_mutation is null then raise exception 'SITE_SQL_GATEWAY_INVALID_REQUEST';end if;
 if p_mutation and not site_admin_pilot.site_sql_pool_can_supply(a.id)then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
 return jsonb_build_object('id',s.id,'authority_id',s.authority_id,'operation_id',s.operation_id,'pool_id',s.pool_id,'prefix',s.prefix,'schema_name',s.schema_name,'database_user',s.database_user,'kind',s.kind,'phase',s.phase,'placement',s.placement,'native_proof',s.native_proof,'sql_credential_policy_version',s.sql_credential_policy_version,'sql_namespace_binding_hash',s.sql_namespace_binding_hash,'epoch',s.epoch,'fence',s.fence,'version',s.version,'lease_expires_at',s.lease_expires_at);
end;$$;
-- Registry-only completion of a site already created is distinct from new DDL.
-- Pressure may prevent allocation while verified qualification can still finish.
create function site_admin_pilot.site_native_gateway_assert_qualification_lease(p_authority_id uuid,p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer)returns jsonb language plpgsql security invoker set search_path='' as $$
declare slot_dto jsonb;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 slot_dto=site_admin_pilot.site_native_gateway_assert_lease(p_authority_id,p_slot_id,p_epoch,p_fence,p_expected_version,false);
 if not site_admin_pilot.site_sql_pool_storage_authority_fresh(p_authority_id)or not site_admin_pilot.site_sql_pool_runtime_fresh(p_authority_id)then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end if;
 return slot_dto;
end;$$;
create function site_admin_pilot.site_native_gateway_qualification_intent(p_authority_id uuid,p_effect_id uuid,p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer,p_pool_version integer,p_qualification_revision integer,p_technical_url text,p_fingerprint text,p_base_identity text)returns jsonb language plpgsql security invoker set search_path='' as $$
declare s site_admin_pilot.site_sql_pool_slots%rowtype;u site_admin_pilot.site_wordpress_pool%rowtype;e site_admin_pilot.site_native_gateway_effects%rowtype;intent jsonb;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform site_admin_pilot.site_native_gateway_assert_qualification_lease(p_authority_id,p_slot_id,p_epoch,p_fence,p_expected_version);
 select * into s from site_admin_pilot.site_sql_pool_slots where id=p_slot_id;
 select * into u from site_admin_pilot.site_wordpress_pool where id=s.pool_id for update;
 select * into e from site_admin_pilot.site_native_gateway_effects where id=p_effect_id and authority_id=p_authority_id and slot_id=s.id and operation='qualify' for update;
 if not found or s.phase<>'verifying' or s.native_proof is null or s.placement->>'technicalUrl' is distinct from p_technical_url
  or s.native_proof->>'proofHash' is distinct from p_fingerprint or coalesce(p_base_identity,'')!~'^[a-f0-9]{64}$'
  or exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where pool_id=u.id)then raise exception 'SITE_SQL_GATEWAY_SCOPE_REJECTED';end if;
 if e.qualification_intent is not null then
  if e.qualification_intent->>'technicalUrl' is distinct from p_technical_url or e.qualification_intent->>'fingerprint' is distinct from p_fingerprint or e.qualification_intent->>'baseIdentity' is distinct from p_base_identity then raise exception 'SITE_SQL_GATEWAY_REPLAY_CONFLICT';end if;
  return e.qualification_intent;
 end if;
 if e.state not in('processing','unknown') or u.version is distinct from p_pool_version or u.qualification_revision is distinct from p_qualification_revision then raise exception 'SITE_SQL_CONFLICT';end if;
 intent=jsonb_build_object('poolVersion',u.version,'qualificationRevision',u.qualification_revision,'targetRevision',case when u.qualification_status='ready' then u.qualification_revision else u.qualification_revision+1 end,'initialStatus',u.qualification_status,'technicalUrl',p_technical_url,'fingerprint',p_fingerprint,'baseIdentity',p_base_identity);
 update site_admin_pilot.site_native_gateway_effects set qualification_intent=intent where id=e.id;
 return intent;
end;$$;
create function site_admin_pilot.site_native_gateway_qualify(p_authority_id uuid,p_effect_id uuid,p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer,p_pool_version integer,p_qualification_revision integer,p_technical_url text,p_fingerprint text,p_qualification_proof jsonb,p_credential_enc text,p_base_identity text,p_ack jsonb,p_reconcile boolean default false)returns jsonb language plpgsql security invoker set search_path='' as $$
declare s site_admin_pilot.site_sql_pool_slots%rowtype;u site_admin_pilot.site_wordpress_pool%rowtype;e site_admin_pilot.site_native_gateway_effects%rowtype;ok boolean;target_revision integer;committed boolean;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform site_admin_pilot.site_native_gateway_assert_qualification_lease(p_authority_id,p_slot_id,p_epoch,p_fence,p_expected_version);
 select * into s from site_admin_pilot.site_sql_pool_slots where id=p_slot_id;
 select * into u from site_admin_pilot.site_wordpress_pool where id=s.pool_id for update;
 select * into e from site_admin_pilot.site_native_gateway_effects where id=p_effect_id and authority_id=p_authority_id and slot_id=s.id and operation='qualify' for update;
 if not found or s.phase<>'verifying' or s.native_proof is null or e.qualification_intent is null
  or s.placement->>'technicalUrl' is distinct from p_technical_url or s.native_proof->>'proofHash' is distinct from p_fingerprint
  or e.qualification_intent->>'technicalUrl' is distinct from p_technical_url or e.qualification_intent->>'fingerprint' is distinct from p_fingerprint or e.qualification_intent->>'baseIdentity' is distinct from p_base_identity
  or (e.qualification_intent->>'poolVersion')::integer is distinct from p_pool_version or (e.qualification_intent->>'qualificationRevision')::integer is distinct from p_qualification_revision
  or exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where pool_id=u.id)then raise exception 'SITE_SQL_GATEWAY_SCOPE_REJECTED';end if;
 target_revision=(e.qualification_intent->>'targetRevision')::integer;
 if p_ack is null or p_ack->>'poolId' is distinct from u.id::text or p_ack->>'proofHash' is distinct from p_fingerprint
  or p_ack->>'installationHash' is distinct from s.native_proof->>'installationHash' or (p_ack->>'qualificationRevision')::integer is distinct from target_revision then raise exception 'SITE_SQL_GATEWAY_INVALID_REQUEST';end if;
 committed=u.qualification_status='ready' and u.qualification_revision=target_revision and u.qualification_fingerprint=p_fingerprint and u.technical_url=p_technical_url
  and exists(select 1 from site_admin_pilot.site_wordpress_pool_routes r where r.pool_id=u.id and r.technical_url=p_technical_url and r.qualification_revision=target_revision and r.base_identity=p_base_identity and r.installation_fingerprint=s.native_proof->>'installationHash' and r.verified_at>=u.qualified_at);
 if e.state='completed' then if not committed or e.result is distinct from p_ack then raise exception 'SITE_SQL_GATEWAY_REPLAY_CONFLICT';end if;return e.result;end if;
 if e.state='unknown' and not p_reconcile then raise exception 'SITE_SQL_GATEWAY_OUTCOME_UNKNOWN';end if;
 if p_reconcile then
  if committed then update site_admin_pilot.site_native_gateway_effects set state='processing' where id=e.id;perform site_admin_pilot.site_native_gateway_finish(p_authority_id,e.id,'completed',p_ack);return p_ack;end if;
  if u.qualification_status is distinct from e.qualification_intent->>'initialStatus' or u.version<>p_pool_version or u.qualification_revision<>p_qualification_revision
   or exists(select 1 from site_admin_pilot.site_wordpress_pool_routes r where r.pool_id=u.id) then raise exception 'SITE_SQL_GATEWAY_OUTCOME_UNKNOWN';end if;
  update site_admin_pilot.site_native_gateway_effects set state='processing' where id=e.id;
 elsif e.state<>'processing' then raise exception 'SITE_SQL_GATEWAY_OUTCOME_UNKNOWN';end if;
 -- No physical DDL occurs here. Allocation/publish-ready retains its own runtime headroom gate.
 if u.qualification_status='ready' then
  if u.qualification_fingerprint is distinct from p_fingerprint or u.qualification_revision<>target_revision then raise exception 'SITE_SQL_GATEWAY_REPLAY_CONFLICT';end if;
 else
  if u.version<>p_pool_version or u.qualification_revision<>p_qualification_revision then raise exception 'SITE_SQL_CONFLICT';end if;
  ok=site_admin_pilot.site_wordpress_pool_qualify(u.id,u.version,u.qualification_revision,p_technical_url,p_fingerprint,p_qualification_proof,p_credential_enc,null);
  if not ok then raise exception 'SITE_SQL_GATEWAY_OUTCOME_UNKNOWN';end if;
 end if;
 ok=site_admin_pilot.site_sql_pool_record_route(s.id,p_epoch,p_fence,p_expected_version,p_base_identity);
 if not ok then raise exception 'SITE_SQL_GATEWAY_OUTCOME_UNKNOWN';end if;
 perform site_admin_pilot.site_native_gateway_finish(p_authority_id,e.id,'completed',p_ack);
 return p_ack;
end;$$;
do $$declare f record;begin
 for f in select p.oid::regprocedure name from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='site_admin_pilot' and p.proname like 'site_native_gateway_%'loop
  execute 'revoke all on function '||f.name||' from public,anon,authenticated';execute 'grant execute on function '||f.name||' to service_role';
 end loop;
end;$$;


-- SOURCE 20261208212207_site_verified_legacy_pool_adoption.sql; SHA256 7a01faf6c34d768d6b87ec0e10a99b96e0984e4e001998b49632f8af10871249
-- Reviewed adoption of already existing blank reserves, never native provisioning.
-- No manifest, authority, reserve or evidence is seeded by this migration.
create table site_admin_pilot.site_sql_pool_adoption_manifests (
 id uuid primary key default gen_random_uuid(),pool_id uuid not null unique references site_admin_pilot.site_wordpress_pool(id)on delete restrict,
 slot_id uuid not null unique references site_admin_pilot.site_sql_pool_slots(id)on delete restrict,
 authority_id uuid not null references site_admin_pilot.site_sql_authorities(id)on delete restrict,
 authority_fingerprint text not null check(authority_fingerprint ~ '^[a-f0-9]{64}$'),
 authority_resource_key text not null,authority_host text not null,authority_port integer not null,
 hosting_key text not null references site_admin_pilot.site_sql_hosting_resources(hosting_key)on delete restrict,
 scope jsonb not null check(jsonb_typeof(scope)='object'and octet_length(scope::text)<=8192),
 manifest_hash text not null unique check(manifest_hash ~ '^[a-f0-9]{64}$'),
 blocked_pool_version integer not null check(blocked_pool_version>0),qualification_revision integer not null check(qualification_revision>=0),
 credential_cipher_hash text not null check(credential_cipher_hash ~ '^[a-f0-9]{64}$'),
 approved_by uuid not null references auth.users(id)on delete restrict,created_at timestamptz not null default now()
);
create table site_admin_pilot.site_sql_pool_adoption_receipts (
 manifest_id uuid primary key references site_admin_pilot.site_sql_pool_adoption_manifests(id)on delete restrict,
 slot_id uuid not null unique references site_admin_pilot.site_sql_pool_slots(id)on delete restrict,
 proof_hash text not null check(proof_hash ~ '^[a-f0-9]{64}$'),
 native_proof jsonb not null check(jsonb_typeof(native_proof)='object'and octet_length(native_proof::text)<=16384),
 qualification_revision integer not null check(qualification_revision>0),base_identity text not null check(base_identity ~ '^[a-f0-9]{64}$'),
 approved_by uuid not null references auth.users(id)on delete restrict,created_at timestamptz not null default now()
);
alter table site_admin_pilot.site_sql_pool_adoption_manifests enable row level security;
alter table site_admin_pilot.site_sql_pool_adoption_receipts enable row level security;
revoke all on site_admin_pilot.site_sql_pool_adoption_manifests,site_admin_pilot.site_sql_pool_adoption_receipts from public,anon,authenticated,service_role;
grant select,insert on site_admin_pilot.site_sql_pool_adoption_manifests,site_admin_pilot.site_sql_pool_adoption_receipts to service_role;
create function site_admin_pilot.site_sql_pool_adoption_immutable()returns trigger language plpgsql security invoker set search_path=''as $$
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid); raise exception 'SITE_SQL_CONFLICT';end;$$;
create trigger site_sql_pool_adoption_manifest_immutable before update or delete on site_admin_pilot.site_sql_pool_adoption_manifests for each row execute function site_admin_pilot.site_sql_pool_adoption_immutable();
create trigger site_sql_pool_adoption_receipt_immutable before update or delete on site_admin_pilot.site_sql_pool_adoption_receipts for each row execute function site_admin_pilot.site_sql_pool_adoption_immutable();
create function site_admin_pilot.site_sql_pool_adoption_admin(p_actor_id uuid)returns boolean language sql stable security invoker set search_path=''as $$
 select p_actor_id is not null and(p_actor_id='670b527d-5e08-42b4-ba95-e58e812339eb'::uuid or exists(select 1 from public.profiles where user_id=p_actor_id and role='admin'));
$$;
create function site_admin_pilot.site_sql_pool_adoption_dto(p_manifest site_admin_pilot.site_sql_pool_adoption_manifests)returns jsonb language sql stable security invoker set search_path=''as $$
 select jsonb_build_object('manifestId',p_manifest.id,'manifestHash',p_manifest.manifest_hash,'slotId',s.id,'operationId',s.operation_id,
  'poolId',s.pool_id,'authorityId',s.authority_id,'authorityFingerprint',p_manifest.authority_fingerprint,
  'authorityResourceKey',p_manifest.authority_resource_key,'authorityHost',p_manifest.authority_host,'authorityPort',p_manifest.authority_port,'scope',p_manifest.scope,
  'blockedPoolVersion',p_manifest.blocked_pool_version,'qualificationRevision',p_manifest.qualification_revision,
  'previousCredentialCipherHash',p_manifest.credential_cipher_hash,'targetQualificationRevision',p_manifest.qualification_revision+1,
  'adopted',exists(select 1 from site_admin_pilot.site_sql_pool_adoption_receipts r where r.manifest_id=p_manifest.id))
 from site_admin_pilot.site_sql_pool_slots s join site_admin_pilot.site_sql_authorities a on a.id=s.authority_id where s.id=p_manifest.slot_id;
$$;
create function site_admin_pilot.site_sql_pool_adoption_prepare(p_manifest jsonb,p_approved_by uuid)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare a site_admin_pilot.site_sql_authorities%rowtype;h site_admin_pilot.site_sql_hosting_resources%rowtype;u site_admin_pilot.site_wordpress_pool%rowtype;s site_admin_pilot.site_sql_pool_slots%rowtype;
 m site_admin_pilot.site_sql_pool_adoption_manifests%rowtype;pid uuid;aid uuid;sid uuid;op uuid;mh text;cipher_hash text;relative_root text;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,p_approved_by);
 if not site_admin_pilot.site_sql_pool_adoption_admin(p_approved_by)then raise exception 'SITE_SQL_ADOPTION_ADMIN_REQUIRED';end if;
 if jsonb_typeof(p_manifest)is distinct from'object'or p_manifest-array['poolId','authorityId','hostingKey','root','technicalUrl','prefix','schemaName','databaseUser','configSha256','backupProofHash','expectedPoolVersion','expectedQualificationRevision','expectedQualificationFingerprint']<>'{}'::jsonb
  or not(p_manifest ?& array['poolId','authorityId','hostingKey','root','technicalUrl','prefix','schemaName','databaseUser','configSha256','backupProofHash','expectedPoolVersion','expectedQualificationRevision','expectedQualificationFingerprint'])
  or coalesce(p_manifest->>'poolId','')!~'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'or coalesce(p_manifest->>'authorityId','')!~'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
  or coalesce(p_manifest->>'prefix','')!~'^inrcy_pool_[a-f0-9]{10}_$'or coalesce(p_manifest->>'schemaName','')!~'^[A-Za-z0-9_]{1,48}$'
  or coalesce(p_manifest->>'databaseUser','')!~'^inrcy_[ms]_[a-f0-9]{8}$'
  or coalesce(p_manifest->>'configSha256','')!~'^[a-f0-9]{64}$'or coalesce(p_manifest->>'backupProofHash','')!~'^[a-f0-9]{64}$'
  or coalesce(p_manifest->>'expectedPoolVersion','')!~'^[1-9][0-9]{0,8}$'or coalesce(p_manifest->>'expectedQualificationRevision','')!~'^[0-9]{1,9}$'
  or coalesce(p_manifest->>'expectedQualificationFingerprint','')!~'^[a-f0-9]{64}$'
  then raise exception 'SITE_SQL_ADOPTION_MANIFEST_REQUIRED';end if;
 pid=(p_manifest->>'poolId')::uuid;aid=(p_manifest->>'authorityId')::uuid;
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into a from site_admin_pilot.site_sql_authorities where id=aid for update;if not found then raise exception 'SITE_SQL_AUTHORITY_REQUIRED';end if;
 select * into h from site_admin_pilot.site_sql_hosting_resources where hosting_key=a.hosting_key for update;
 select * into u from site_admin_pilot.site_wordpress_pool where id=pid for update;
 if not found or u.display_name!~'^Base ([1-9]|1[0-3])$'then raise exception 'SITE_SQL_MIGRATION_SCOPE_REQUIRED';end if;
 select * into m from site_admin_pilot.site_sql_pool_adoption_manifests where pool_id=pid;
 if found then if m.scope is distinct from p_manifest or m.authority_id<>aid then raise exception 'SITE_SQL_CONFLICT';end if;return site_admin_pilot.site_sql_pool_adoption_dto(m);end if;
 relative_root=substring(p_manifest->>'root'from length(h.home_root)+2);
 if u.version is distinct from(p_manifest->>'expectedPoolVersion')::integer or u.qualification_revision is distinct from(p_manifest->>'expectedQualificationRevision')::integer
  or u.qualification_fingerprint is distinct from p_manifest->>'expectedQualificationFingerprint'or u.credential_enc is null
  or p_manifest->>'technicalUrl'is distinct from u.technical_url or p_manifest->>'hostingKey'is distinct from a.hosting_key
  or p_manifest->>'root'is distinct from h.home_root||'/'||relative_root or coalesce(relative_root,'')!~'^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$'
  or u.technical_url!~'^https://[a-z0-9.-]+/$'or exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where pool_id=u.id)
  then raise exception 'SITE_SQL_ADOPTION_MANIFEST_REQUIRED';end if;
 select * into s from site_admin_pilot.site_sql_pool_slots where pool_id=u.id for update;
 if found then
  if s.authority_id<>a.id or s.kind<>'migrate_blank'or s.sql_credential_policy_version<>1 or s.prefix<>p_manifest->>'prefix'or s.schema_name<>p_manifest->>'schemaName'
   or s.database_user<>p_manifest->>'databaseUser'or s.phase not in('queued','blocked')or s.native_proof is not null or s.placement is not null or s.epoch<>0
   then raise exception 'SITE_SQL_CONFLICT';end if;sid=s.id;op=s.operation_id;
  if not site_admin_pilot.site_sql_pool_metadata_fresh(a.id)then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
 else
  if not site_admin_pilot.site_sql_pool_metadata_fresh(a.id)or(select count(*)from site_admin_pilot.site_sql_pool_slots where authority_id=a.id)>=a.max_slots then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
  sid=gen_random_uuid();op=gen_random_uuid();
 end if;
 cipher_hash=encode(sha256(convert_to(u.credential_enc,'UTF8')),'hex');
 mh=encode(sha256(convert_to(jsonb_build_object('version',1,'scope',p_manifest,'slotId',sid,'operationId',op,'blockedPoolVersion',u.version+1,'credentialCipherHash',cipher_hash,
  'authorityFingerprint',a.identity_fingerprint,'authorityResourceKey',a.resource_key,'authorityHost',a.host,'authorityPort',a.port,'hostingKey',a.hosting_key)::text,'UTF8')),'hex');
 if s.id is null then
  insert into site_admin_pilot.site_sql_pool_slots(id,authority_id,operation_id,prefix,schema_name,database_user,pool_id,kind,phase,sql_credential_policy_version,placement,budget_bytes,table_budget)
   values(sid,a.id,op,p_manifest->>'prefix',p_manifest->>'schemaName',p_manifest->>'databaseUser',u.id,'migrate_blank','blocked',1,
   jsonb_build_object('root',p_manifest->>'root','technicalUrl',u.technical_url,'hostingKey',a.hosting_key,'proofHash',mh,'resourceKey',u.resource_key),a.slot_budget_bytes,a.slot_table_budget);
 else
  update site_admin_pilot.site_sql_pool_slots set phase='blocked',placement=jsonb_build_object('root',p_manifest->>'root','technicalUrl',u.technical_url,'hostingKey',a.hosting_key,'proofHash',mh,'resourceKey',u.resource_key),version=version+1,updated_at=clock_timestamp()where id=sid;
 end if;
 update site_admin_pilot.site_wordpress_pool set qualification_status='blocked',version=version+1,updated_at=clock_timestamp()where id=u.id returning * into u;
 insert into site_admin_pilot.site_sql_pool_adoption_manifests(pool_id,slot_id,authority_id,authority_fingerprint,authority_resource_key,authority_host,authority_port,hosting_key,scope,manifest_hash,blocked_pool_version,qualification_revision,credential_cipher_hash,approved_by)
  values(u.id,sid,a.id,a.identity_fingerprint,a.resource_key,a.host,a.port,a.hosting_key,p_manifest,mh,u.version,u.qualification_revision,cipher_hash,p_approved_by)returning * into m;
 return site_admin_pilot.site_sql_pool_adoption_dto(m);
end;$$;
create function site_admin_pilot.site_sql_pool_adoption_commit(p_manifest_id uuid,p_native_proof jsonb,p_credential_enc text,p_approved_by uuid)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare m site_admin_pilot.site_sql_pool_adoption_manifests%rowtype;s site_admin_pilot.site_sql_pool_slots%rowtype;a site_admin_pilot.site_sql_authorities%rowtype;u site_admin_pilot.site_wordpress_pool%rowtype;
 r site_admin_pilot.site_sql_pool_adoption_receipts%rowtype;observed timestamptz;relative_root text;q jsonb;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,p_approved_by);
 if not site_admin_pilot.site_sql_pool_adoption_admin(p_approved_by)then raise exception 'SITE_SQL_ADOPTION_ADMIN_REQUIRED';end if;
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into m from site_admin_pilot.site_sql_pool_adoption_manifests where id=p_manifest_id;if not found then raise exception 'SITE_SQL_ADOPTION_MANIFEST_REQUIRED';end if;
 select * into a from site_admin_pilot.site_sql_authorities where id=m.authority_id for update;
 select * into u from site_admin_pilot.site_wordpress_pool where id=m.pool_id for update;
 select * into s from site_admin_pilot.site_sql_pool_slots where id=m.slot_id for update;
 select * into r from site_admin_pilot.site_sql_pool_adoption_receipts where manifest_id=m.id;
 if found then
  if r.native_proof is distinct from p_native_proof or encode(sha256(convert_to(p_credential_enc,'UTF8')),'hex')is distinct from r.native_proof->>'targetCredentialCipherHash'then raise exception 'SITE_SQL_CONFLICT';end if;
  return jsonb_build_object('manifestId',m.id,'slotId',s.id,'poolId',u.id,'qualificationRevision',r.qualification_revision,'adopted',true);
 end if;
 if s.phase<>'blocked'or s.kind<>'migrate_blank'or s.sql_credential_policy_version<>1 or s.native_proof is not null
  or(a.identity_fingerprint,a.resource_key,a.host,a.port,a.hosting_key)is distinct from(m.authority_fingerprint,m.authority_resource_key,m.authority_host,m.authority_port,m.hosting_key)
  or u.version<>m.blocked_pool_version or u.qualification_revision<>m.qualification_revision or u.qualification_status<>'blocked'
  or u.technical_url is distinct from m.scope->>'technicalUrl'or u.qualification_fingerprint is distinct from m.scope->>'expectedQualificationFingerprint'
  or u.resource_key is distinct from s.placement->>'resourceKey'
  or encode(sha256(convert_to(u.credential_enc,'UTF8')),'hex')is distinct from m.credential_cipher_hash
  or exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where pool_id=u.id)then raise exception 'SITE_SQL_CONFLICT';end if;
 if not site_admin_pilot.site_sql_pool_metadata_fresh(a.id)then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
 if jsonb_typeof(p_native_proof)is distinct from'object'or octet_length(p_native_proof::text)>16384
  or not(p_native_proof @> '{"sqlCredentialPolicyVersion":1,"blankVerified":true,"namespaceVerified":true,"tlsVerified":true,"publisherV4Verified":true,"exclusiveCredentialsVerified":true,"databaseCredentialsScopedVerified":true,"configVerified":true,"backupVerified":true,"applicationEnvelopeVerified":true}'::jsonb)
  or p_native_proof->>'adoptionManifestHash'is distinct from m.manifest_hash or p_native_proof->>'operationId'is distinct from s.operation_id::text
  or p_native_proof->>'authorityFingerprint'is distinct from a.identity_fingerprint or p_native_proof->>'prefix'is distinct from s.prefix
  or p_native_proof->>'schemaName'is distinct from s.schema_name or p_native_proof->>'databaseUser'is distinct from s.database_user
  or p_native_proof->>'root'is distinct from s.placement->>'root'or p_native_proof->>'technicalUrl'is distinct from u.technical_url or p_native_proof->>'hostingKey'is distinct from a.hosting_key
  or p_native_proof->>'configSha256'is distinct from m.scope->>'configSha256'or p_native_proof->>'backupProofHash'is distinct from m.scope->>'backupProofHash'
  or p_native_proof->>'previousCredentialCipherHash'is distinct from m.credential_cipher_hash
  or p_native_proof->'targetQualificationRevision'is distinct from to_jsonb(m.qualification_revision+1)
  or p_native_proof->>'targetPoolId'is distinct from u.id::text or p_native_proof->>'targetTechnicalUrl'is distinct from u.technical_url
  or p_native_proof->>'targetCredentialCipherHash'is distinct from encode(sha256(convert_to(p_credential_enc,'UTF8')),'hex')
  or p_native_proof->>'targetCredentialCipherHash'=m.credential_cipher_hash or p_credential_enc is null or length(p_credential_enc)not between 40 and 16384
  or coalesce(p_native_proof->>'proofHash','')!~'^[a-f0-9]{64}$'or coalesce(p_native_proof->>'installationHash','')!~'^[a-f0-9]{64}$'or coalesce(p_native_proof->>'baseIdentity','')!~'^[a-f0-9]{64}$'
  or coalesce(p_native_proof->>'sqlPrincipalIdentityHash','')!~'^[a-f0-9]{64}$'or p_native_proof->>'sqlPrincipalIdentityHash'=a.control_principal_hash
  or coalesce(p_native_proof->>'sqlPasswordHash','')!~'^[a-f0-9]{64}$'or coalesce(p_native_proof->>'editorIdentityHash','')!~'^[a-f0-9]{64}$'or coalesce(p_native_proof->>'editorApplicationPasswordHash','')!~'^[a-f0-9]{64}$'
  then raise exception 'SITE_SQL_ADOPTION_PROOF_REQUIRED';end if;
 begin observed=(p_native_proof->>'observedAt')::timestamptz;exception when others then raise exception 'SITE_SQL_ADOPTION_PROOF_REQUIRED';end;
 if observed is null or observed>clock_timestamp()+interval '5 seconds'or observed<clock_timestamp()-interval '10 minutes'then raise exception 'SITE_SQL_ADOPTION_PROOF_REQUIRED';end if;
 q=jsonb_build_object('version',1,'proofId','adoption-'||m.id::text,'backupVerified',true,'installationScopeVerified',true,'blankWordPressVerified',true,'exclusiveCredentialsVerified',true,'technicalUrlVerified',true);
 perform site_admin_pilot.site_wordpress_pool_qualify(u.id,u.version,u.qualification_revision,u.technical_url,p_native_proof->>'proofHash',q,p_credential_enc,p_approved_by);
 select * into u from site_admin_pilot.site_wordpress_pool where id=u.id;
 relative_root=regexp_replace(s.placement->>'root','^/home/[^/]+/','');
 insert into site_admin_pilot.site_wordpress_pool_routes(pool_id,technical_url,qualification_revision,ovh_service_name,document_root,base_identity,installation_fingerprint,verified_at)
  values(u.id,u.technical_url,u.qualification_revision,s.placement->>'hostingKey',relative_root,p_native_proof->>'baseIdentity',p_native_proof->>'installationHash',clock_timestamp())
  on conflict(pool_id)do update set technical_url=excluded.technical_url,qualification_revision=excluded.qualification_revision,ovh_service_name=excluded.ovh_service_name,document_root=excluded.document_root,base_identity=excluded.base_identity,installation_fingerprint=excluded.installation_fingerprint,verified_at=excluded.verified_at;
 update site_admin_pilot.site_sql_pool_slots set phase='ready',native_proof=p_native_proof,qualification_revision=u.qualification_revision,version=version+1,updated_at=clock_timestamp()where id=s.id;
 insert into site_admin_pilot.site_sql_pool_adoption_receipts(manifest_id,slot_id,proof_hash,native_proof,qualification_revision,base_identity,approved_by)
  values(m.id,s.id,p_native_proof->>'proofHash',p_native_proof,u.qualification_revision,p_native_proof->>'baseIdentity',p_approved_by);
 return jsonb_build_object('manifestId',m.id,'slotId',s.id,'poolId',u.id,'qualificationRevision',u.qualification_revision,'adopted',true);
end;$$;
create or replace function site_admin_pilot.site_sql_pool_common_eligible(p_pool_id uuid,p_fresh_capacity boolean default true)returns boolean language sql stable security invoker set search_path=''as $$
 select exists(select 1 from site_admin_pilot.site_sql_pool_slots s join site_admin_pilot.site_sql_authorities a on a.id=s.authority_id join site_admin_pilot.site_wordpress_pool u on u.id=s.pool_id
  join site_admin_pilot.site_wordpress_pool_routes r on r.pool_id=u.id and r.technical_url=u.technical_url and r.qualification_revision=u.qualification_revision and r.verified_at>=u.qualified_at
  and r.ovh_service_name=s.placement->>'hostingKey'and r.document_root=regexp_replace(s.placement->>'root','^/home/[^/]+/','')and r.installation_fingerprint=s.native_proof->>'installationHash'
  where u.id=p_pool_id and s.phase='ready'and a.state='verified'and a.tls_verified and u.qualification_status='ready'
   and s.qualification_revision=u.qualification_revision and s.native_proof->>'authorityFingerprint'=a.identity_fingerprint and s.native_proof->>'operationId'=s.operation_id::text
   and s.native_proof->>'prefix'=s.prefix and s.native_proof->>'schemaName'=s.schema_name and s.native_proof->>'databaseUser'=s.database_user
   and(s.sql_credential_policy_version=2 and s.sql_namespace_binding_hash is not null and s.native_proof->'sqlCredentialPolicyVersion'='2'::jsonb and s.native_proof->>'sqlNamespaceBindingHash'=s.sql_namespace_binding_hash
    or s.sql_credential_policy_version=1 and s.kind='migrate_blank'and exists(
     select 1 from site_admin_pilot.site_sql_pool_adoption_manifests m join site_admin_pilot.site_sql_pool_adoption_receipts ar on ar.manifest_id=m.id and ar.slot_id=s.id
      where m.slot_id=s.id and m.pool_id=u.id and m.authority_id=a.id and ar.qualification_revision=u.qualification_revision and ar.native_proof=s.native_proof
       and(a.identity_fingerprint,a.resource_key,a.host,a.port,a.hosting_key)=(m.authority_fingerprint,m.authority_resource_key,m.authority_host,m.authority_port,m.hosting_key)
       and s.native_proof->>'adoptionManifestHash'=m.manifest_hash and s.native_proof->>'configSha256'=m.scope->>'configSha256'and s.native_proof->>'backupProofHash'=m.scope->>'backupProofHash'
       and r.base_identity=ar.base_identity
    ))and(not p_fresh_capacity or site_admin_pilot.site_sql_pool_capacity(a.id,0)));
$$;
do $$declare f record;begin
 for f in select p.oid::regprocedure name from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='site_admin_pilot'and p.proname like'site_sql_pool_%'loop
  execute 'revoke all on function '||f.name||' from public,anon,authenticated';execute 'grant execute on function '||f.name||' to service_role';
 end loop;
end;$$;
comment on table site_admin_pilot.site_sql_pool_adoption_manifests is 'Immutable scope of an existing Base1-13 installation, SQL schema/principal, config hash and backup evidence. Preparation only fences the existing candidate; no SQL database or filesystem is created.';
comment on table site_admin_pilot.site_sql_pool_adoption_receipts is 'Real V4/TLS/blank/exclusive-grant verification accepted atomically with qualification and route. No policy2 names are relaxed; Base14 is excluded.';


-- SOURCE 20261208212935_site_precommit_candidate_failover.sql; SHA256 71258d03b0cc899eca610d3bdb8e8f1e196b48e54b922388d942047337f4529c
-- A failed read-only inspection before assign is distinct from an unknown
-- assign/native mutation outcome. The latter must never call this RPC.
alter table site_admin_pilot.site_sql_pool_slots add column unavailable_until timestamptz;
alter table site_admin_pilot.site_sql_pool_demands add column avoid_authority_id uuid references site_admin_pilot.site_sql_authorities(id)on delete restrict;
alter table site_admin_pilot.site_sql_pool_demands add constraint site_sql_pool_reservation_scope unique(account_id,reservation_key);
create table site_admin_pilot.site_sql_pool_deferrals (
 assignment_id uuid primary key references site_admin_pilot.site_wordpress_pool_assignments(id)on delete restrict,
 demand_id uuid not null references site_admin_pilot.site_sql_pool_demands(id)on delete restrict,
 pool_id uuid not null references site_admin_pilot.site_wordpress_pool(id)on delete restrict,
 authority_id uuid not null references site_admin_pilot.site_sql_authorities(id)on delete restrict,
 reason text not null check(reason='precommit_inspection_unavailable'),
 outcome text not null check(outcome='precommit_not_attempted'),
 evidence_hash text not null check(evidence_hash ~ '^[a-f0-9]{64}$'),unavailable_until timestamptz not null,
 created_at timestamptz not null default now()
);
alter table site_admin_pilot.site_sql_pool_deferrals enable row level security;
revoke all on site_admin_pilot.site_sql_pool_deferrals from public,anon,authenticated,service_role;
grant select,insert on site_admin_pilot.site_sql_pool_deferrals to service_role;
alter function site_admin_pilot.site_sql_pool_common_eligible(uuid,boolean)rename to site_sql_pool_common_verified_eligible;
create function site_admin_pilot.site_sql_pool_common_eligible(p_pool_id uuid,p_fresh_capacity boolean default true)returns boolean language sql stable security invoker set search_path=''as $$
 select site_admin_pilot.site_sql_pool_common_verified_eligible(p_pool_id,p_fresh_capacity)and exists(
  select 1 from site_admin_pilot.site_sql_pool_slots s where s.pool_id=p_pool_id and(s.unavailable_until is null or s.unavailable_until<=now())
 );
$$;
create or replace function site_admin_pilot.site_wordpress_pool_reserve(p_account_id uuid,p_actor_id uuid,p_idempotency_key uuid,p_request_hash text)returns uuid language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare u site_admin_pilot.site_wordpress_pool%rowtype;old site_admin_pilot.site_wordpress_pool_assignments%rowtype;sid uuid;avoid uuid;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 if p_idempotency_key is null or coalesce(p_request_hash,'')!~'^[a-f0-9]{64}$'then raise exception 'SITE_POOL_INVALID_REQUEST';end if;
 perform 1 from public.inrcy_accounts where id=p_account_id for update;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 perform 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id for key share;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 if not site_admin_pilot.site_sql_pool_demand_eligible(p_account_id,p_actor_id)then raise exception 'SITE_POOL_UNAVAILABLE';end if;
 select * into old from site_admin_pilot.site_wordpress_pool_assignments where account_id=p_account_id and idempotency_key=p_idempotency_key;
 if found then if old.request_hash<>p_request_hash or old.status='released'then raise exception 'SITE_POOL_CONFLICT';end if;return old.id;end if;
 if exists(select 1 from site_admin_pilot.site_wordpress_connections where account_id=p_account_id)
  or exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where account_id=p_account_id and status in('reserved','assigned'))then raise exception 'SITE_POOL_CONFLICT';end if;
 select d.avoid_authority_id into avoid from site_admin_pilot.site_sql_pool_demands d where d.account_id=p_account_id and d.reservation_key=p_idempotency_key;
 select pp.* into u from site_admin_pilot.site_wordpress_pool pp join site_admin_pilot.site_sql_pool_slots ss on ss.pool_id=pp.id
  where site_admin_pilot.site_sql_pool_common_eligible(pp.id,true)
   and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.pool_id=pp.id and x.status in('reserved','assigned'))
  order by case when ss.authority_id=avoid then 1 else 0 end,
   (select count(*)from site_admin_pilot.site_sql_pool_slots s where s.authority_id=ss.authority_id and site_admin_pilot.site_sql_pool_common_eligible(s.pool_id,true)
    and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.pool_id=s.pool_id and x.status in('reserved','assigned')))desc,pp.id
  limit 1 for update of pp skip locked;
 if not found then raise exception 'SITE_POOL_UNAVAILABLE';end if;
 update site_admin_pilot.site_wordpress_pool set version=version+1,updated_at=clock_timestamp()where id=u.id returning * into u;
 insert into site_admin_pilot.site_wordpress_pool_assignments(pool_id,account_id,actor_id,idempotency_key,request_hash,qualification_revision,pool_version,lease_expires_at)
  values(u.id,p_account_id,p_actor_id,p_idempotency_key,p_request_hash,u.qualification_revision,u.version,clock_timestamp()+interval '2 minutes')returning id into sid;return sid;
end;$$;
create function site_admin_pilot.site_sql_pool_defer_assignment(p_assignment_id uuid,p_account_id uuid,p_actor_id uuid,p_fence uuid,p_expected_pool_version integer,p_qualification_revision integer,p_reason text,p_evidence_hash text,p_outcome text)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare a site_admin_pilot.site_wordpress_pool_assignments%rowtype;u site_admin_pilot.site_wordpress_pool%rowtype;d site_admin_pilot.site_sql_pool_demands%rowtype;
 s site_admin_pilot.site_sql_pool_slots%rowtype;prior site_admin_pilot.site_sql_pool_deferrals%rowtype;until_time timestamptz=clock_timestamp()+interval '120 seconds';
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 if p_reason is distinct from'precommit_inspection_unavailable'or p_outcome is distinct from'precommit_not_attempted'or coalesce(p_evidence_hash,'')!~'^[a-f0-9]{64}$'then raise exception 'SITE_SQL_RECONCILIATION_REQUIRED';end if;
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 -- assign() takes account -> pool -> assignment in this same order. A competing
 -- commit either completes first (then this RPC refuses), or sees released.
 perform 1 from public.inrcy_accounts where id=p_account_id for update;
 perform 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id for key share;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 select pp.* into u from site_admin_pilot.site_wordpress_pool pp join site_admin_pilot.site_wordpress_pool_assignments aa on aa.pool_id=pp.id where aa.id=p_assignment_id and aa.account_id=p_account_id for update of pp;
 if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 select * into a from site_admin_pilot.site_wordpress_pool_assignments where id=p_assignment_id for update;
 if a.actor_id is distinct from p_actor_id or a.fence is distinct from p_fence or a.pool_version is distinct from p_expected_pool_version or a.qualification_revision is distinct from p_qualification_revision then raise exception 'SITE_POOL_CONFLICT';end if;
 select * into prior from site_admin_pilot.site_sql_pool_deferrals where assignment_id=a.id;
 if found then
  if prior.evidence_hash<>p_evidence_hash then raise exception 'SITE_POOL_CONFLICT';end if;
  select * into d from site_admin_pilot.site_sql_pool_demands where id=prior.demand_id;
  return jsonb_build_object('demandId',d.id,'status',d.status,'deferredPoolId',prior.pool_id,'unavailableUntil',prior.unavailable_until,'replacementAssignmentId',d.assignment_id);
 end if;
 if a.status<>'reserved'or a.connection_id is not null or exists(select 1 from site_admin_pilot.site_wordpress_connections where account_id=a.account_id)
  or exists(select 1 from site_admin_pilot.site_creation_publications where assignment_id=a.id)or exists(select 1 from site_admin_pilot.site_domain_launches where assignment_id=a.id)
  or u.version is distinct from a.pool_version or u.qualification_revision is distinct from a.qualification_revision or u.qualification_status<>'ready'
  then raise exception 'SITE_SQL_RECONCILIATION_REQUIRED';end if;
 select * into d from site_admin_pilot.site_sql_pool_demands where assignment_id=a.id and account_id=a.account_id for update;
 if not found or d.status<>'reserved'then raise exception 'SITE_POOL_CONFLICT';end if;
 if exists(select 1 from site_admin_pilot.site_sql_pool_publication_jobs where demand_id=d.id and status in('completed','needs_attention'))then raise exception 'SITE_SQL_RECONCILIATION_REQUIRED';end if;
 select * into s from site_admin_pilot.site_sql_pool_slots where pool_id=u.id for update;
 if not found or s.phase<>'ready'then raise exception 'SITE_SQL_RECONCILIATION_REQUIRED';end if;
 update site_admin_pilot.site_sql_pool_slots set unavailable_until=until_time,last_error_code='PRECOMMIT_INSPECTION_UNAVAILABLE',version=version+1,updated_at=clock_timestamp()where id=s.id;
 update site_admin_pilot.site_wordpress_pool_assignments set status='released',completed_at=clock_timestamp(),updated_at=clock_timestamp()where id=a.id;
 insert into site_admin_pilot.site_sql_pool_deferrals(assignment_id,demand_id,pool_id,authority_id,reason,outcome,evidence_hash,unavailable_until)
  values(a.id,d.id,u.id,s.authority_id,p_reason,p_outcome,p_evidence_hash,until_time);
 -- No publication can have started while its required assignment is reserved
 -- and no publication/connection exists. Fence any other pre-assign worker.
 update site_admin_pilot.site_sql_pool_publication_jobs set status='waiting',epoch=epoch+1,fence=gen_random_uuid(),lease_expires_at=null,next_attempt_at=clock_timestamp(),last_error_code='PRECOMMIT_INSPECTION_UNAVAILABLE',updated_at=clock_timestamp()
  where demand_id=d.id and status='processing';
 update site_admin_pilot.site_sql_pool_demands set status='waiting',assignment_id=null,reservation_key=gen_random_uuid(),retry_generation=retry_generation+1,avoid_authority_id=s.authority_id,updated_at=clock_timestamp()where id=d.id returning * into d;
 return jsonb_build_object('demandId',d.id,'status',d.status,'deferredPoolId',u.id,'unavailableUntil',until_time,'replacementAssignmentId',null);
end;$$;
do $$declare f record;begin
 for f in select p.oid::regprocedure name from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='site_admin_pilot'and p.proname like'site_sql_pool_%'loop
  execute 'revoke all on function '||f.name||' from public,anon,authenticated';execute 'grant execute on function '||f.name||' to service_role';
 end loop;
end;$$;
revoke all on function site_admin_pilot.site_wordpress_pool_reserve(uuid,uuid,uuid,text)from public,anon,authenticated;
grant execute on function site_admin_pilot.site_wordpress_pool_reserve(uuid,uuid,uuid,text)to service_role;
comment on table site_admin_pilot.site_sql_pool_deferrals is 'Read-only pre-assign inspection failures only. Candidate retains qualification and is cooled down briefly. DB-only assign is fenced by the shared locks. Unknown native/assign commits and assigned sites can never use this failover.';


-- SOURCE 20261208214446_site_runtime_pressure_gates.sql; SHA256 b81cc75cc5aa50460a176515f649876bbbdfe3dad42b00e5895238e23130fb1c
-- Actual server pressure, not a fictional linear RAM-per-site estimate.
-- No limit, headroom, worker budget or provisioning permission is guessed here.
alter table site_admin_pilot.site_sql_authorities add column provisioning_enabled boolean not null default false;
alter table site_admin_pilot.site_sql_authorities add column memory_limit_bytes bigint check(memory_limit_bytes>0);
alter table site_admin_pilot.site_sql_authorities add column memory_headroom_bytes bigint check(memory_headroom_bytes>=0 and memory_headroom_bytes<memory_limit_bytes);
alter table site_admin_pilot.site_sql_authorities add column worker_memory_budget_bytes bigint check(worker_memory_budget_bytes>0);
alter table site_admin_pilot.site_sql_authorities add column connection_limit integer check(connection_limit>0);
alter table site_admin_pilot.site_sql_authorities add column connection_headroom integer check(connection_headroom>=0 and connection_headroom<connection_limit);
alter table site_admin_pilot.site_sql_authorities add column worker_connection_budget integer check(worker_connection_budget>0);
alter table site_admin_pilot.site_sql_authorities add column observed_memory_bytes bigint check(observed_memory_bytes>=0);
alter table site_admin_pilot.site_sql_authorities add column observed_memory_limit_bytes bigint check(observed_memory_limit_bytes>0);
alter table site_admin_pilot.site_sql_authorities add column observed_connections integer check(observed_connections>=0);
alter table site_admin_pilot.site_sql_authorities add column observed_connection_limit integer check(observed_connection_limit>0);
alter table site_admin_pilot.site_sql_authorities add column runtime_observed_at timestamptz;
alter table site_admin_pilot.site_sql_authorities add column runtime_proof_hash text check(runtime_proof_hash ~ '^[a-f0-9]{64}$');
create function site_admin_pilot.site_sql_pool_runtime_configured(p_authority_id uuid)returns boolean language sql stable security invoker set search_path=''as $$
 select coalesce((select a.memory_limit_bytes is not null and a.memory_headroom_bytes is not null
  and a.connection_limit is not null and a.connection_headroom is not null
  and a.memory_headroom_bytes<a.memory_limit_bytes and a.connection_headroom<a.connection_limit
  from site_admin_pilot.site_sql_authorities a where a.id=p_authority_id),false);
$$;
create function site_admin_pilot.site_sql_pool_runtime_fresh(p_authority_id uuid)returns boolean language sql stable security invoker set search_path=''as $$
 select coalesce((select a.runtime_proof_hash is not null and a.observed_memory_bytes is not null and a.observed_memory_limit_bytes is not null
  and a.observed_connections is not null and a.observed_connection_limit is not null
  and a.runtime_observed_at<=now()+interval '5 seconds'and a.runtime_observed_at>now()-make_interval(secs=>a.max_observation_age_seconds)
  from site_admin_pilot.site_sql_authorities a where a.id=p_authority_id),false);
$$;
create function site_admin_pilot.site_sql_pool_runtime_capacity(p_authority_id uuid,p_add_workers integer default 0)returns boolean language sql stable security invoker set search_path=''as $$
 select coalesce((select p_add_workers>=0 and site_admin_pilot.site_sql_pool_runtime_configured(a.id)and site_admin_pilot.site_sql_pool_runtime_fresh(a.id)
  -- Existing workload is included in the observed usage. In-flight worker
  -- budgets are added conservatively because attribution is not proven.
  and(w.n+p_add_workers=0 or a.worker_memory_budget_bytes is not null and a.worker_connection_budget is not null)
  and a.observed_memory_bytes+(w.n+p_add_workers)*coalesce(a.worker_memory_budget_bytes,0)<=least(a.memory_limit_bytes,a.observed_memory_limit_bytes)-a.memory_headroom_bytes
  and a.observed_connections+(w.n+p_add_workers)*coalesce(a.worker_connection_budget,0)<=least(a.connection_limit,a.observed_connection_limit)-a.connection_headroom
  from site_admin_pilot.site_sql_authorities a cross join lateral(select count(*)n from site_admin_pilot.site_sql_pool_slots s where s.authority_id=a.id
   and s.phase in('provisioning','verifying','reconciling')and s.lease_expires_at>clock_timestamp())w where a.id=p_authority_id),false);
$$;
create function site_admin_pilot.site_sql_pool_worker_capacity(p_authority_id uuid,p_add_workers integer default 0)returns boolean language sql stable security invoker set search_path=''as $$
 select coalesce((select a.provisioning_enabled and a.worker_memory_budget_bytes is not null and a.worker_connection_budget is not null
  and site_admin_pilot.site_sql_pool_runtime_capacity(a.id,p_add_workers)from site_admin_pilot.site_sql_authorities a where a.id=p_authority_id),false);
$$;
alter function site_admin_pilot.site_sql_pool_authority_fresh(uuid)rename to site_sql_pool_storage_authority_fresh;
create function site_admin_pilot.site_sql_pool_authority_fresh(p_authority_id uuid)returns boolean language sql stable security invoker set search_path=''as $$
 select site_admin_pilot.site_sql_pool_storage_authority_fresh(p_authority_id)and site_admin_pilot.site_sql_pool_runtime_fresh(p_authority_id)and site_admin_pilot.site_sql_pool_runtime_configured(p_authority_id);
$$;
create or replace function site_admin_pilot.site_sql_pool_metadata_fresh(p_authority_id uuid)returns boolean language sql stable security invoker set search_path=''as $$
 select site_admin_pilot.site_sql_pool_storage_authority_fresh(p_authority_id)and site_admin_pilot.site_sql_pool_runtime_fresh(p_authority_id);
$$;
alter function site_admin_pilot.site_sql_pool_capacity(uuid,integer)rename to site_sql_pool_storage_capacity;
create function site_admin_pilot.site_sql_pool_capacity(p_authority_id uuid,p_add_slots integer default 0)returns boolean language sql stable security invoker set search_path=''as $$
 select site_admin_pilot.site_sql_pool_storage_capacity(p_authority_id,p_add_slots)
  and(case when p_add_slots>0 then site_admin_pilot.site_sql_pool_worker_capacity(p_authority_id,1)else site_admin_pilot.site_sql_pool_runtime_capacity(p_authority_id,0)end);
$$;
create or replace function site_admin_pilot.site_sql_pool_can_supply(p_authority_id uuid)returns boolean language sql stable security invoker set search_path=''as $$
 select site_admin_pilot.site_sql_pool_capacity(p_authority_id,0)and site_admin_pilot.site_sql_pool_worker_capacity(p_authority_id,0);
$$;
alter function site_admin_pilot.site_sql_pool_record_capacity(uuid,integer,text,bigint,bigint,integer,timestamptz,text,boolean,jsonb)rename to site_sql_pool_record_storage_capacity;
create function site_admin_pilot.site_sql_pool_record_capacity(p_authority_id uuid,p_expected_version integer,p_authority_fingerprint text,p_managed_bytes bigint,p_server_bytes bigint,p_tables integer,p_observed_at timestamptz,p_proof_hash text,p_tls_verified boolean,p_hosting jsonb,p_runtime jsonb default null)returns jsonb language plpgsql security invoker set search_path=''as $$
declare r jsonb;a site_admin_pilot.site_sql_authorities%rowtype;t timestamptz;used_memory bigint;memory_limit bigint;used_connections integer;conn_limit integer;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 r=site_admin_pilot.site_sql_pool_record_storage_capacity(p_authority_id,p_expected_version,p_authority_fingerprint,p_managed_bytes,p_server_bytes,p_tables,p_observed_at,p_proof_hash,p_tls_verified,p_hosting);
 if p_runtime is null then return r;end if;
 if jsonb_typeof(p_runtime)is distinct from'object'or p_runtime-array['memoryUsedBytes','memoryLimitBytes','connectionsUsed','connectionLimit','observedAt','proofHash']<>'{}'::jsonb
  or not(p_runtime ?& array['memoryUsedBytes','memoryLimitBytes','connectionsUsed','connectionLimit','observedAt','proofHash'])
  or coalesce(p_runtime->>'memoryUsedBytes','')!~'^[0-9]{1,16}$'or coalesce(p_runtime->>'memoryLimitBytes','')!~'^[1-9][0-9]{0,15}$'
  or coalesce(p_runtime->>'connectionsUsed','')!~'^[0-9]{1,8}$'or coalesce(p_runtime->>'connectionLimit','')!~'^[1-9][0-9]{0,7}$'
  or coalesce(p_runtime->>'proofHash','')!~'^[a-f0-9]{64}$'then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end if;
 begin t=(p_runtime->>'observedAt')::timestamptz;used_memory=(p_runtime->>'memoryUsedBytes')::bigint;memory_limit=(p_runtime->>'memoryLimitBytes')::bigint;
  used_connections=(p_runtime->>'connectionsUsed')::integer;conn_limit=(p_runtime->>'connectionLimit')::integer;
 exception when others then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end;
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id for update;
 if t is null or t>clock_timestamp()+interval '5 seconds'or t<clock_timestamp()-interval '60 seconds'or a.runtime_observed_at is not null and t<a.runtime_observed_at then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end if;
 update site_admin_pilot.site_sql_authorities set observed_memory_bytes=used_memory,observed_memory_limit_bytes=memory_limit,observed_connections=used_connections,
  observed_connection_limit=conn_limit,runtime_observed_at=t,runtime_proof_hash=p_runtime->>'proofHash'where id=a.id;
 return r;
end;$$;
create or replace function site_admin_pilot.site_sql_pool_claim(p_authority_id uuid,p_worker_id uuid)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare p site_admin_pilot.site_sql_pool_policy%rowtype;a site_admin_pilot.site_sql_authorities%rowtype;s site_admin_pilot.site_sql_pool_slots%rowtype;c site_admin_pilot.site_sql_pool_claims%rowtype;n integer;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if p_worker_id is null then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 select * into p from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id for update;if not found then raise exception 'SITE_SQL_AUTHORITY_REQUIRED';end if;
 select * into c from site_admin_pilot.site_sql_pool_claims where worker_id=p_worker_id;
 if found then
  select * into s from site_admin_pilot.site_sql_pool_slots where id=c.slot_id;
  if s.authority_id<>a.id or s.epoch<>c.epoch or s.fence<>c.fence or s.phase='blocked'or s.phase<>'ready'and s.lease_expires_at<=clock_timestamp()then raise exception 'SITE_SQL_LEASE_CONFLICT';end if;
  return site_admin_pilot.site_sql_pool_slot_dto(s);
 end if;
 if not site_admin_pilot.site_sql_pool_capacity(a.id,0)or not site_admin_pilot.site_sql_pool_worker_capacity(a.id,1)then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
 select count(*)into n from site_admin_pilot.site_sql_pool_slots where lease_expires_at>clock_timestamp()and phase in('provisioning','verifying','reconciling');if n>=p.global_max_parallel then return null;end if;
 select count(*)into n from site_admin_pilot.site_sql_pool_slots where authority_id=a.id and lease_expires_at>clock_timestamp()and phase in('provisioning','verifying','reconciling');if n>=a.max_parallel then return null;end if;
 select * into s from site_admin_pilot.site_sql_pool_slots where authority_id=a.id and(phase='queued'or phase in('provisioning','verifying','reconciling')and lease_expires_at<=clock_timestamp())
  order by case when phase='queued'then 1 else 0 end,created_at,id limit 1 for update skip locked;
 if not found then return null;end if;
 update site_admin_pilot.site_sql_pool_slots set phase=case when s.phase='queued'then'provisioning'else'reconciling'end,epoch=epoch+1,fence=gen_random_uuid(),worker_id=p_worker_id,
  lease_expires_at=clock_timestamp()+interval '2 minutes',version=version+1,updated_at=clock_timestamp()where id=s.id returning * into s;
 insert into site_admin_pilot.site_sql_pool_claims(worker_id,slot_id,epoch,fence)values(p_worker_id,s.id,s.epoch,s.fence);return site_admin_pilot.site_sql_pool_slot_dto(s);
end;$$;
create or replace function site_admin_pilot.site_sql_pool_renew(p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer)returns jsonb language plpgsql security invoker set search_path=''as $$
declare s site_admin_pilot.site_sql_pool_slots%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 s=site_admin_pilot.site_sql_pool_assert_lease(p_slot_id,p_epoch,p_fence,p_expected_version);
 if not site_admin_pilot.site_sql_pool_can_supply(s.authority_id)then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
 update site_admin_pilot.site_sql_pool_slots set lease_expires_at=clock_timestamp()+interval '2 minutes',version=version+1,updated_at=clock_timestamp()where id=s.id returning * into s;
 return site_admin_pilot.site_sql_pool_slot_dto(s);
end;$$;
alter function site_admin_pilot.site_sql_pool_status()rename to site_sql_pool_stock_status;
create function site_admin_pilot.site_sql_pool_status()returns jsonb language sql stable security invoker set search_path=''as $$
 select jsonb_set(s,'{authorities}',coalesce((select jsonb_agg(x.entry||jsonb_build_object(
  'provisioningEnabled',a.provisioning_enabled,'runtimeConfigured',site_admin_pilot.site_sql_pool_runtime_configured(a.id),'runtimeFresh',site_admin_pilot.site_sql_pool_runtime_fresh(a.id),
  'workerConfigured',a.worker_memory_budget_bytes is not null and a.worker_connection_budget is not null,
  'runtimeObservedAt',a.runtime_observed_at,'memoryUsedBytes',a.observed_memory_bytes,'memoryLimitBytes',least(a.memory_limit_bytes,a.observed_memory_limit_bytes),
  'memoryHeadroomBytes',a.memory_headroom_bytes,'workerMemoryBudgetBytes',a.worker_memory_budget_bytes,
  'connectionsUsed',a.observed_connections,'connectionLimit',least(a.connection_limit,a.observed_connection_limit),'connectionHeadroom',a.connection_headroom,'workerConnectionBudget',a.worker_connection_budget,
  'canProvision',site_admin_pilot.site_sql_pool_capacity(a.id,1),'canAllocate',site_admin_pilot.site_sql_pool_capacity(a.id,0),
  'availableSlots',case when not site_admin_pilot.site_sql_pool_authority_fresh(a.id)then'null'::jsonb when not a.provisioning_enabled or not site_admin_pilot.site_sql_pool_runtime_capacity(a.id,0)then'0'::jsonb else(x.entry->'availableSlots')end
 )order by a.resource_key,a.id)from jsonb_array_elements(s->'authorities')x(entry)join site_admin_pilot.site_sql_authorities a on a.id=(x.entry->>'id')::uuid),'[]'::jsonb))
 from(select site_admin_pilot.site_sql_pool_stock_status()s)t;
$$;
do $$declare f record;begin
 for f in select p.oid::regprocedure name from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='site_admin_pilot'and p.proname like'site_sql_pool_%'loop
  execute 'revoke all on function '||f.name||' from public,anon,authenticated';execute 'grant execute on function '||f.name||' to service_role';
 end loop;
end;$$;
comment on column site_admin_pilot.site_sql_authorities.provisioning_enabled is 'Explicit opt-in after measured RAM/connection margins and worker budgets are reviewed. Existing ready stock can remain allocatable under proven runtime headroom without enabling provisioning.';


-- SOURCE 20261208215357_site_shared_publication_permits.sql; SHA256 1a3a8eac9f89b5727d8b293a5831e0e07d648740d5f54c90bec461ed0624874d
-- Shared permits for browser-triggered and cron publication writes. The durable
-- publication identity is never replaced when a permit is busy or uncertain.
create table site_admin_pilot.site_creation_publication_permits(
 publication_id uuid primary key references site_admin_pilot.site_creation_publications(id)on delete restrict,
 account_id uuid not null references public.inrcy_accounts(id)on delete restrict,
 authority_id uuid not null references site_admin_pilot.site_sql_authorities(id)on delete restrict,
 assignment_id uuid not null references site_admin_pilot.site_wordpress_pool_assignments(id)on delete restrict,
 project_hash text not null check(project_hash ~ '^[a-f0-9]{64}$'),idempotency_key uuid not null,
 status text not null default'waiting'check(status in('waiting','leased','unknown','released','completed')),
 epoch integer not null default 0 check(epoch>=0),fence uuid,request_id uuid,lease_expires_at timestamptz,
 post_started boolean not null default false,reconciliation_required boolean not null default false,
 reconciliation_hash text check(reconciliation_hash ~ '^[a-f0-9]{64}$'),last_evidence_hash text check(last_evidence_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 check(status not in('leased','unknown')or(epoch>0 and fence is not null and request_id is not null and lease_expires_at is not null))
);
create index site_creation_publication_active_permits on site_admin_pilot.site_creation_publication_permits(authority_id,lease_expires_at)where status in('leased','unknown');
create table site_admin_pilot.site_creation_publication_permit_requests(
 request_id uuid primary key,publication_id uuid not null references site_admin_pilot.site_creation_publication_permits(publication_id)on delete restrict,
 epoch integer not null check(epoch>0),fence uuid not null,created_at timestamptz not null default now()
);
alter table site_admin_pilot.site_creation_publication_permits enable row level security;
alter table site_admin_pilot.site_creation_publication_permit_requests enable row level security;
revoke all on site_admin_pilot.site_creation_publication_permits,site_admin_pilot.site_creation_publication_permit_requests from public,anon,authenticated,service_role;
grant select,insert,update on site_admin_pilot.site_creation_publication_permits to service_role;
grant select,insert on site_admin_pilot.site_creation_publication_permit_requests to service_role;
create function site_admin_pilot.site_creation_publication_permit_guard()returns trigger language plpgsql security invoker set search_path=''as $$
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if(new.publication_id,new.account_id,new.authority_id,new.assignment_id,new.project_hash,new.idempotency_key,new.created_at)is distinct from(old.publication_id,old.account_id,old.authority_id,old.assignment_id,old.project_hash,old.idempotency_key,old.created_at)
  or new.epoch not in(old.epoch,old.epoch+1)then raise exception 'SITE_PUBLISH_CONFLICT';end if;return new;
end;$$;
create trigger site_creation_publication_permit_scope before update on site_admin_pilot.site_creation_publication_permits for each row execute function site_admin_pilot.site_creation_publication_permit_guard();
create function site_admin_pilot.site_creation_publication_permit_scope(p_publication_id uuid,p_account_id uuid,p_actor_id uuid)returns site_admin_pilot.site_creation_publications language plpgsql security invoker set search_path=''as $$
declare op site_admin_pilot.site_creation_publications%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 perform 1 from public.inrcy_accounts where id=p_account_id for update;
 perform 1 from public.inrcy_account_members m where m.account_id=p_account_id and m.auth_user_id=p_actor_id and m.role in('owner','admin','member')for key share;
 if not found then raise exception 'SITE_PUBLISH_CONFLICT';end if;
 select * into op from site_admin_pilot.site_creation_publications where id=p_publication_id and account_id=p_account_id for update;
 if not found then raise exception 'SITE_PUBLISH_CONFLICT';end if;return op;
end;$$;
create function site_admin_pilot.site_creation_publication_permit_dto(p_permit site_admin_pilot.site_creation_publication_permits)returns jsonb language sql stable security invoker set search_path=''as $$
 select jsonb_build_object('publicationId',p_permit.publication_id,'authorityId',p_permit.authority_id,'epoch',p_permit.epoch,'fence',p_permit.fence,
  'leaseExpiresAt',p_permit.lease_expires_at,'reconciliationRequired',p_permit.reconciliation_required or p_permit.post_started,'postStarted',p_permit.post_started,'status',p_permit.status);
$$;
create function site_admin_pilot.site_creation_publication_permit_finish_job(p_operation site_admin_pilot.site_creation_publications)returns void language plpgsql security invoker set search_path=''as $$
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if p_operation.status<>'applied'or p_operation.receipt is null then raise exception 'SITE_PUBLISH_RECONCILIATION_REQUIRED';end if;
 update site_admin_pilot.site_sql_pool_publication_jobs j set status='completed',completed_at=coalesce(completed_at,clock_timestamp()),lease_expires_at=null,last_error_code=null,updated_at=clock_timestamp()
  from site_admin_pilot.site_sql_pool_demands d where d.id=j.demand_id and d.account_id=p_operation.account_id and d.assignment_id=p_operation.assignment_id
   and d.project_hash=p_operation.project_hash and d.publication_idempotency_key=p_operation.idempotency_key and d.publication_expected_version=p_operation.expected_remote_version;
end;$$;
create or replace function site_admin_pilot.site_sql_pool_runtime_capacity(p_authority_id uuid,p_add_workers integer default 0)returns boolean language sql stable security invoker set search_path=''as $$
 select coalesce((select p_add_workers>=0 and site_admin_pilot.site_sql_pool_runtime_configured(a.id)and site_admin_pilot.site_sql_pool_runtime_fresh(a.id)
  and(w.n+p_add_workers=0 or a.worker_memory_budget_bytes is not null and a.worker_connection_budget is not null)
  and a.observed_memory_bytes+(w.n+p_add_workers)*coalesce(a.worker_memory_budget_bytes,0)<=least(a.memory_limit_bytes,a.observed_memory_limit_bytes)-a.memory_headroom_bytes
  and a.observed_connections+(w.n+p_add_workers)*coalesce(a.worker_connection_budget,0)<=least(a.connection_limit,a.observed_connection_limit)-a.connection_headroom
 from site_admin_pilot.site_sql_authorities a cross join lateral(select
  (select count(*)from site_admin_pilot.site_sql_pool_slots s where s.authority_id=a.id and s.phase in('provisioning','verifying','reconciling')and s.lease_expires_at>clock_timestamp())+
  (select count(*)from site_admin_pilot.site_creation_publication_permits p where p.authority_id=a.id and p.status in('leased','unknown')and p.lease_expires_at>clock_timestamp())n
 )w where a.id=p_authority_id),false);
$$;
create function site_admin_pilot.site_creation_publication_permit_acquire(p_publication_id uuid,p_account_id uuid,p_actor_id uuid,p_request_id uuid)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare op site_admin_pilot.site_creation_publications%rowtype;p site_admin_pilot.site_creation_publication_permits%rowtype;r site_admin_pilot.site_creation_publication_permit_requests%rowtype;
 authority uuid;limit_workers integer;n integer;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 if p_request_id is null then raise exception 'SITE_PUBLISH_INVALID_REQUEST';end if;
 select publication_max_parallel into limit_workers from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 op=site_admin_pilot.site_creation_publication_permit_scope(p_publication_id,p_account_id,p_actor_id);
 if op.status='applied'and op.receipt is not null then return null;end if;
 select s.authority_id into authority from site_admin_pilot.site_wordpress_pool_assignments x join site_admin_pilot.site_sql_pool_slots s on s.pool_id=x.pool_id
  where x.id=op.assignment_id and x.account_id=op.account_id and x.status='assigned';
 if authority is null then raise exception 'SITE_PUBLISH_RECONCILIATION_REQUIRED';end if;
 insert into site_admin_pilot.site_creation_publication_permits(publication_id,account_id,authority_id,assignment_id,project_hash,idempotency_key)
  values(op.id,op.account_id,authority,op.assignment_id,op.project_hash,op.idempotency_key)on conflict(publication_id)do nothing;
 select * into p from site_admin_pilot.site_creation_publication_permits where publication_id=op.id for update;
 if(p.account_id,p.authority_id,p.assignment_id,p.project_hash,p.idempotency_key)is distinct from(op.account_id,authority,op.assignment_id,op.project_hash,op.idempotency_key)then raise exception 'SITE_PUBLISH_CONFLICT';end if;
 select * into r from site_admin_pilot.site_creation_publication_permit_requests where request_id=p_request_id;
 if found then
  if r.publication_id<>p.publication_id or r.epoch<>p.epoch or r.fence<>p.fence then raise exception 'SITE_SQL_LEASE_CONFLICT';end if;
  if p.status in('completed','released')then return null;end if;
  if p.lease_expires_at<=clock_timestamp()then raise exception 'SITE_SQL_LEASE_CONFLICT';end if;
  return site_admin_pilot.site_creation_publication_permit_dto(p);
 end if;
 if p.status in('leased','unknown')and p.lease_expires_at>clock_timestamp()then return null;end if;
 if not site_admin_pilot.site_sql_pool_demand_eligible(p_account_id,p_actor_id)then return null;end if;
 if not site_admin_pilot.site_sql_pool_storage_capacity(authority,0)or not site_admin_pilot.site_sql_pool_runtime_capacity(authority,1)then return null;end if;
 select count(*)into n from site_admin_pilot.site_creation_publication_permits where status in('leased','unknown')and lease_expires_at>clock_timestamp();
 if n>=least(2,limit_workers)then return null;end if;
 if exists(select 1 from site_admin_pilot.site_creation_publication_permits where account_id=op.account_id and publication_id<>op.id and status in('leased','unknown')and lease_expires_at>clock_timestamp())then return null;end if;
 update site_admin_pilot.site_creation_publication_permits set status='leased',epoch=epoch+1,fence=gen_random_uuid(),request_id=p_request_id,lease_expires_at=clock_timestamp()+interval '180 seconds',
  reconciliation_required=reconciliation_required or post_started,updated_at=clock_timestamp()where publication_id=p.publication_id returning * into p;
 insert into site_admin_pilot.site_creation_publication_permit_requests(request_id,publication_id,epoch,fence)values(p_request_id,p.publication_id,p.epoch,p.fence);
 return site_admin_pilot.site_creation_publication_permit_dto(p);
end;$$;
create function site_admin_pilot.site_creation_publication_permit_renew(p_publication_id uuid,p_account_id uuid,p_actor_id uuid,p_epoch integer,p_fence uuid)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare op site_admin_pilot.site_creation_publications%rowtype;p site_admin_pilot.site_creation_publication_permits%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;op=site_admin_pilot.site_creation_publication_permit_scope(p_publication_id,p_account_id,p_actor_id);
 select * into p from site_admin_pilot.site_creation_publication_permits where publication_id=op.id for update;
 if not found or p.epoch is distinct from p_epoch or p.fence is distinct from p_fence or p.status not in('leased','unknown')or p.lease_expires_at<=clock_timestamp()then raise exception 'SITE_SQL_LEASE_CONFLICT';end if;
 if not site_admin_pilot.site_sql_pool_demand_eligible(p_account_id,p_actor_id)or not site_admin_pilot.site_sql_pool_storage_capacity(p.authority_id,0)or not site_admin_pilot.site_sql_pool_runtime_capacity(p.authority_id,0)then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
 update site_admin_pilot.site_creation_publication_permits set lease_expires_at=clock_timestamp()+interval '180 seconds',updated_at=clock_timestamp()where publication_id=p.publication_id returning * into p;
 return site_admin_pilot.site_creation_publication_permit_dto(p);
end;$$;
create function site_admin_pilot.site_creation_publication_permit_assert(p_publication_id uuid,p_account_id uuid,p_actor_id uuid,p_epoch integer,p_fence uuid,p_mark_post boolean default false,p_reconciliation_hash text default null)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare op site_admin_pilot.site_creation_publications%rowtype;p site_admin_pilot.site_creation_publication_permits%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 if p_mark_post is null or p_reconciliation_hash is not null and p_reconciliation_hash!~'^[a-f0-9]{64}$'then raise exception 'SITE_PUBLISH_INVALID_REQUEST';end if;
 perform site_admin_pilot.site_creation_publication_permit_renew(p_publication_id,p_account_id,p_actor_id,p_epoch,p_fence);
 select * into p from site_admin_pilot.site_creation_publication_permits where publication_id=p_publication_id for update;
 if p_mark_post then
  if(p.reconciliation_required or p.post_started)and p_reconciliation_hash is null then raise exception 'SITE_PUBLISH_RECONCILIATION_REQUIRED';end if;
  update site_admin_pilot.site_creation_publication_permits set status='leased',post_started=true,reconciliation_required=false,reconciliation_hash=coalesce(p_reconciliation_hash,reconciliation_hash),updated_at=clock_timestamp()where publication_id=p.publication_id returning * into p;
 end if;
 return site_admin_pilot.site_creation_publication_permit_dto(p);
end;$$;
create function site_admin_pilot.site_creation_publication_permit_release(p_publication_id uuid,p_account_id uuid,p_actor_id uuid,p_epoch integer,p_fence uuid,p_outcome text,p_evidence_hash text)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare op site_admin_pilot.site_creation_publications%rowtype;p site_admin_pilot.site_creation_publication_permits%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 if p_outcome is null or p_outcome not in('completed','not_posted','unknown')or coalesce(p_evidence_hash,'')!~'^[a-f0-9]{64}$'then raise exception 'SITE_PUBLISH_INVALID_REQUEST';end if;
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;op=site_admin_pilot.site_creation_publication_permit_scope(p_publication_id,p_account_id,p_actor_id);
 select * into p from site_admin_pilot.site_creation_publication_permits where publication_id=op.id for update;
 if not found or p.epoch is distinct from p_epoch or p.fence is distinct from p_fence then raise exception 'SITE_SQL_LEASE_CONFLICT';end if;
 if p_outcome='completed'and op.status='applied'and op.receipt is not null then
  update site_admin_pilot.site_creation_publication_permits set status='completed',lease_expires_at=null,reconciliation_required=false,last_evidence_hash=p_evidence_hash,updated_at=clock_timestamp()where publication_id=p.publication_id returning * into p;
  perform site_admin_pilot.site_creation_publication_permit_finish_job(op);
 elsif p_outcome='not_posted'and not p.post_started and p.status in('leased','released')then
  update site_admin_pilot.site_creation_publication_permits set status='released',lease_expires_at=null,last_evidence_hash=p_evidence_hash,updated_at=clock_timestamp()where publication_id=p.publication_id returning * into p;
 elsif p_outcome='unknown'and p.status in('leased','unknown')then
  update site_admin_pilot.site_creation_publication_permits set status='unknown',post_started=true,reconciliation_required=true,last_evidence_hash=p_evidence_hash,updated_at=clock_timestamp()where publication_id=p.publication_id returning * into p;
 else raise exception 'SITE_PUBLISH_RECONCILIATION_REQUIRED';end if;
 return site_admin_pilot.site_creation_publication_permit_dto(p);
end;$$;
create function site_admin_pilot.site_creation_publication_permit_resolve_completed(p_publication_id uuid,p_account_id uuid,p_actor_id uuid)returns boolean language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare op site_admin_pilot.site_creation_publications%rowtype;p site_admin_pilot.site_creation_publication_permits%rowtype;evidence text;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;op=site_admin_pilot.site_creation_publication_permit_scope(p_publication_id,p_account_id,p_actor_id);
 if op.status<>'applied'or op.receipt is null then raise exception 'SITE_PUBLISH_RECONCILIATION_REQUIRED';end if;
 select * into p from site_admin_pilot.site_creation_publication_permits where publication_id=op.id for update;
 if found then
  evidence=encode(sha256(convert_to(jsonb_build_object('publicationId',op.id,'projectHash',op.project_hash,'receipt',op.receipt)::text,'UTF8')),'hex');
  update site_admin_pilot.site_creation_publication_permits set status='completed',lease_expires_at=null,reconciliation_required=false,last_evidence_hash=evidence,updated_at=clock_timestamp()
   where publication_id=p.publication_id and epoch=p.epoch and fence is not distinct from p.fence;
  if not found then raise exception 'SITE_SQL_LEASE_CONFLICT';end if;
 end if;
 perform site_admin_pilot.site_creation_publication_permit_finish_job(op);return true;
end;$$;
alter function site_admin_pilot.site_sql_pool_status()rename to site_sql_pool_pressure_status;
create function site_admin_pilot.site_sql_pool_status()returns jsonb language sql stable security invoker set search_path=''as $$
 select jsonb_set(s,'{global}',s->'global'||jsonb_build_object(
  'publicationActivePermits',(select count(*)from site_admin_pilot.site_creation_publication_permits where status in('leased','unknown')and lease_expires_at>now()),
  'publicationQueuedPermits',(select count(*)from site_admin_pilot.site_creation_publication_permits where status='waiting'),
  'publicationUnknownPermits',(select count(*)from site_admin_pilot.site_creation_publication_permits where status='unknown'),
  'publicationPermitOldestAt',(select min(created_at)from site_admin_pilot.site_creation_publication_permits where status in('waiting','leased','unknown'))
 ))from(select site_admin_pilot.site_sql_pool_pressure_status()s)t;
$$;
do $$declare f record;begin
 for f in select p.oid::regprocedure name from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='site_admin_pilot'and(p.proname like'site_creation_publication_permit_%'or p.proname in('site_sql_pool_runtime_capacity','site_sql_pool_status'))loop
  execute 'revoke all on function '||f.name||' from public,anon,authenticated';execute 'grant execute on function '||f.name||' to service_role';
 end loop;
end;$$;
comment on table site_admin_pilot.site_creation_publication_permits is 'Global two-write gate shared by inline and cron publication. A busy permit leaves the original publication/project/key pending. Unknown POST keeps the lease and requires scoped WordPress reconciliation; it never creates another intent.';


-- SOURCE 20261208220649_site_verified_runtime_policy.sql; SHA256 4ce86c78027b74d9ee567d4548b0476b8eb13413c919c70ad0d0801f378a055e
-- Configure reviewed margins only after fresh observations attest the actual
-- resource. This cannot order, resize or pay for an OVH service.
create table site_admin_pilot.site_sql_pool_runtime_policy_events(
 request_id uuid primary key,authority_id uuid not null references site_admin_pilot.site_sql_authorities(id)on delete restrict,
 expected_version integer not null check(expected_version>0),approved_by uuid not null references auth.users(id)on delete restrict,
 configuration jsonb not null check(jsonb_typeof(configuration)='object'and octet_length(configuration::text)<=8192),
 evidence_hash text not null check(evidence_hash ~ '^[a-f0-9]{64}$'),result jsonb not null,created_at timestamptz not null default now()
);
alter table site_admin_pilot.site_sql_pool_runtime_policy_events enable row level security;
revoke all on site_admin_pilot.site_sql_pool_runtime_policy_events from public,anon,authenticated,service_role;
grant select,insert on site_admin_pilot.site_sql_pool_runtime_policy_events to service_role;
create function site_admin_pilot.site_sql_pool_configure_runtime(p_authority_id uuid,p_expected_version integer,p_request_id uuid,p_approved_by uuid,p_configuration jsonb,p_evidence_hash text)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare a site_admin_pilot.site_sql_authorities%rowtype;e site_admin_pilot.site_sql_pool_runtime_policy_events%rowtype;
 memory_limit bigint;memory_headroom bigint;worker_memory bigint;conn_limit integer;conn_headroom integer;worker_conn integer;parallel integer;enabled boolean;n integer;r jsonb;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,p_approved_by);
 if p_approved_by is null or not(p_approved_by='670b527d-5e08-42b4-ba95-e58e812339eb'::uuid or exists(select 1 from public.profiles where user_id=p_approved_by and role='admin'))then raise exception 'SITE_SQL_ADMIN_REQUIRED';end if;
 if p_request_id is null or p_expected_version is null or p_expected_version<1 or coalesce(p_evidence_hash,'')!~'^[a-f0-9]{64}$'
  or jsonb_typeof(p_configuration)is distinct from'object'or p_configuration-array['memoryLimitBytes','memoryHeadroomBytes','workerMemoryBudgetBytes','connectionLimit','connectionHeadroom','workerConnectionBudget','provisioningEnabled','maxParallel']<>'{}'::jsonb
  or not(p_configuration ?& array['memoryLimitBytes','memoryHeadroomBytes','workerMemoryBudgetBytes','connectionLimit','connectionHeadroom','workerConnectionBudget','provisioningEnabled','maxParallel'])
  or coalesce(p_configuration->>'memoryLimitBytes','')!~'^[1-9][0-9]{0,15}$'or coalesce(p_configuration->>'memoryHeadroomBytes','')!~'^[0-9]{1,16}$'
  or coalesce(p_configuration->>'connectionLimit','')!~'^[1-9][0-9]{0,7}$'or coalesce(p_configuration->>'connectionHeadroom','')!~'^[0-9]{1,8}$'
  or p_configuration->'provisioningEnabled'not in('true'::jsonb,'false'::jsonb)or coalesce(p_configuration->>'maxParallel','')not in('1','2')
  then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 begin memory_limit=(p_configuration->>'memoryLimitBytes')::bigint;memory_headroom=(p_configuration->>'memoryHeadroomBytes')::bigint;worker_memory=(p_configuration->>'workerMemoryBudgetBytes')::bigint;
  conn_limit=(p_configuration->>'connectionLimit')::integer;conn_headroom=(p_configuration->>'connectionHeadroom')::integer;worker_conn=(p_configuration->>'workerConnectionBudget')::integer;
  enabled=(p_configuration->>'provisioningEnabled')::boolean;parallel=(p_configuration->>'maxParallel')::integer;
 exception when others then raise exception 'SITE_SQL_INVALID_REQUEST';end;
 if memory_headroom>=memory_limit or conn_headroom>=conn_limit or worker_memory<=0 or worker_conn<=0 or enabled and(worker_memory is null or worker_conn is null)then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into e from site_admin_pilot.site_sql_pool_runtime_policy_events where request_id=p_request_id;
 if found then
  if(e.authority_id,e.expected_version,e.approved_by,e.configuration,e.evidence_hash)is distinct from(p_authority_id,p_expected_version,p_approved_by,p_configuration,p_evidence_hash)then raise exception 'SITE_SQL_CONFLICT';end if;return e.result;
 end if;
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id for update;
 if not found or a.version<>p_expected_version then raise exception 'SITE_SQL_CONFLICT';end if;
 if not site_admin_pilot.site_sql_pool_runtime_fresh(a.id)or a.runtime_proof_hash<>p_evidence_hash or memory_limit<>a.observed_memory_limit_bytes or conn_limit>a.observed_connection_limit then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end if;
 if enabled then
  select(select count(*)from site_admin_pilot.site_sql_pool_slots s where s.authority_id=a.id and s.phase in('provisioning','verifying','reconciling')and s.lease_expires_at>clock_timestamp())+
   (select count(*)from site_admin_pilot.site_creation_publication_permits p where p.authority_id=a.id and p.status in('leased','unknown')and p.lease_expires_at>clock_timestamp())into n;
  if a.observed_memory_bytes+(n+1)*worker_memory>memory_limit-memory_headroom or a.observed_connections+(n+1)*worker_conn>conn_limit-conn_headroom then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
 end if;
 update site_admin_pilot.site_sql_authorities set memory_limit_bytes=memory_limit,memory_headroom_bytes=memory_headroom,worker_memory_budget_bytes=worker_memory,
  connection_limit=conn_limit,connection_headroom=conn_headroom,worker_connection_budget=worker_conn,provisioning_enabled=enabled,max_parallel=parallel,version=version+1 where id=a.id returning * into a;
 r=jsonb_build_object('authorityId',a.id,'version',a.version,'provisioningEnabled',a.provisioning_enabled,'memoryLimitBytes',a.memory_limit_bytes,'maxParallel',a.max_parallel);
 insert into site_admin_pilot.site_sql_pool_runtime_policy_events(request_id,authority_id,expected_version,approved_by,configuration,evidence_hash,result)values(p_request_id,a.id,p_expected_version,p_approved_by,p_configuration,p_evidence_hash,r);return r;
end;$$;
revoke all on function site_admin_pilot.site_sql_pool_configure_runtime(uuid,integer,uuid,uuid,jsonb,text)from public,anon,authenticated;
grant execute on function site_admin_pilot.site_sql_pool_configure_runtime(uuid,integer,uuid,uuid,jsonb,text)to service_role;


-- SOURCE 20261208224314_site_observation_freshness_horizon.sql; SHA256 52af044790abd3c6e848efcd2437f6a925e5a165a5827bc0b9fbf61edcad441a
-- Preserve provider measurement timestamps. A fresh HTTP response does not
-- refresh an old quota/metrics sample. Intake and allocation use one reviewed
-- resource horizon; 300 seconds is an absolute upper bound, never a new timestamp.
-- No resource, policy value, observation or remote infrastructure is seeded here.
alter table site_admin_pilot.site_sql_authorities drop constraint site_sql_authorities_max_observation_age_seconds_check;
alter table site_admin_pilot.site_sql_authorities add constraint site_sql_authorities_max_observation_age_seconds_check check(max_observation_age_seconds between 30 and 300);
alter table site_admin_pilot.site_sql_hosting_resources drop constraint site_sql_hosting_resources_max_observation_age_seconds_check;
alter table site_admin_pilot.site_sql_hosting_resources add constraint site_sql_hosting_resources_max_observation_age_seconds_check check(max_observation_age_seconds between 30 and 300);
create function site_admin_pilot.site_sql_pool_observation_current(p_observed_at timestamptz,p_max_age_seconds integer)returns boolean language sql stable security invoker set search_path=''as $$
 select coalesce(p_max_age_seconds between 30 and 300
  and p_observed_at>statement_timestamp()-make_interval(secs=>p_max_age_seconds)
  and p_observed_at<=statement_timestamp()+interval '5 seconds',false);
$$;
create or replace function site_admin_pilot.site_sql_pool_record_observation(p_authority_id uuid,p_expected_version integer,p_authority_fingerprint text,p_managed_bytes bigint,p_server_bytes bigint,p_tables integer,p_observed_at timestamptz,p_proof_hash text,p_tls_verified boolean)returns jsonb language plpgsql security invoker set search_path='' as $$
declare a site_admin_pilot.site_sql_authorities%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id for update;
 if not found or a.version is distinct from p_expected_version or a.identity_fingerprint is distinct from p_authority_fingerprint or p_tls_verified is distinct from true
  or p_managed_bytes is null or p_managed_bytes<0 or p_server_bytes is null or p_server_bytes<p_managed_bytes or p_tables is null or p_tables<0
  or not site_admin_pilot.site_sql_pool_observation_current(p_observed_at,a.max_observation_age_seconds)
  or (a.observed_at is not null and p_observed_at<a.observed_at) or coalesce(p_proof_hash,'')!~'^[a-f0-9]{64}$' then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end if;
 update site_admin_pilot.site_sql_authorities set observed_schema_bytes=p_managed_bytes,observed_server_bytes=p_server_bytes,observed_tables=p_tables,observed_at=p_observed_at,observation_proof_hash=p_proof_hash,version=version+1 where id=a.id returning * into a;
 return jsonb_build_object('authorityId',a.id,'version',a.version,'observedAt',a.observed_at);
end;$$;
create or replace function site_admin_pilot.site_sql_pool_record_health(p_authority_id uuid,p_health_state text,p_observed_at timestamptz,p_proof_hash text) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a site_admin_pilot.site_sql_authorities%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id for update;
 if not found or p_health_state not in('unknown','healthy','degraded','unavailable') or p_health_state is null
  or not site_admin_pilot.site_sql_pool_observation_current(p_observed_at,a.max_observation_age_seconds)
  or a.health_observed_at is not null and p_observed_at<a.health_observed_at or coalesce(p_proof_hash,'')!~'^[a-f0-9]{64}$'
  then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end if;
 update site_admin_pilot.site_sql_authorities set health_state=p_health_state,health_observed_at=p_observed_at,health_proof_hash=p_proof_hash,version=version+1 where id=a.id returning * into a;
 return jsonb_build_object('authorityId',a.id,'healthState',a.health_state,'version',a.version,'observedAt',a.health_observed_at);
end;$$;
create or replace function site_admin_pilot.site_sql_pool_record_storage_capacity(p_authority_id uuid,p_expected_version integer,p_authority_fingerprint text,p_managed_bytes bigint,p_server_bytes bigint,p_tables integer,p_observed_at timestamptz,p_proof_hash text,p_tls_verified boolean,p_hosting jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a site_admin_pilot.site_sql_authorities%rowtype;h site_admin_pilot.site_sql_hosting_resources%rowtype;r jsonb;ht timestamptz;hb bigint;hs integer;hm bigint;hn integer;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id for update;
 if not found or a.hosting_key is null or jsonb_typeof(p_hosting) is distinct from 'object'
  or p_hosting->>'hostingKey' is distinct from a.hosting_key
  or coalesce(p_hosting->>'observedBytes','')!~'^[0-9]{1,16}$' or coalesce(p_hosting->>'observedSlots','')!~'^[0-9]{1,8}$'
  or coalesce(p_hosting->>'proofHash','')!~'^[a-f0-9]{64}$'
  then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end if;
 begin ht=(p_hosting->>'observedAt')::timestamptz;hb=(p_hosting->>'observedBytes')::bigint;hs=(p_hosting->>'observedSlots')::integer;
  hm=(p_hosting->>'observedManagedBytes')::bigint;hn=(p_hosting->>'observedManagedSlots')::integer;
 exception when others then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end;
 select * into h from site_admin_pilot.site_sql_hosting_resources where hosting_key=a.hosting_key for update;
 if not found or not site_admin_pilot.site_sql_pool_observation_current(ht,h.max_observation_age_seconds)
  or h.observed_at is not null and ht<h.observed_at or a.health_observed_at is not null and p_observed_at<a.health_observed_at
  or hm<0 or hm>hb or hn<0 or hn>hs
  then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end if;
 r=site_admin_pilot.site_sql_pool_record_observation(p_authority_id,p_expected_version,p_authority_fingerprint,p_managed_bytes,p_server_bytes,p_tables,p_observed_at,p_proof_hash,p_tls_verified);
 update site_admin_pilot.site_sql_hosting_resources set observed_bytes=hb,observed_slots=hs,observed_managed_bytes=hm,observed_managed_slots=hn,observed_at=ht,observation_proof_hash=p_hosting->>'proofHash',version=version+1 where hosting_key=h.hosting_key;
 update site_admin_pilot.site_sql_authorities set health_state='healthy',health_observed_at=p_observed_at,health_proof_hash=p_proof_hash where id=a.id;
 return r;
end;$$;
create or replace function site_admin_pilot.site_sql_pool_record_capacity(p_authority_id uuid,p_expected_version integer,p_authority_fingerprint text,p_managed_bytes bigint,p_server_bytes bigint,p_tables integer,p_observed_at timestamptz,p_proof_hash text,p_tls_verified boolean,p_hosting jsonb,p_runtime jsonb default null)returns jsonb language plpgsql security invoker set search_path=''as $$
declare r jsonb;a site_admin_pilot.site_sql_authorities%rowtype;t timestamptz;used_memory bigint;memory_limit bigint;used_connections integer;conn_limit integer;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 r=site_admin_pilot.site_sql_pool_record_storage_capacity(p_authority_id,p_expected_version,p_authority_fingerprint,p_managed_bytes,p_server_bytes,p_tables,p_observed_at,p_proof_hash,p_tls_verified,p_hosting);
 if p_runtime is null then return r;end if;
 if jsonb_typeof(p_runtime)is distinct from'object'or p_runtime-array['memoryUsedBytes','memoryLimitBytes','connectionsUsed','connectionLimit','observedAt','proofHash']<>'{}'::jsonb
  or not(p_runtime ?& array['memoryUsedBytes','memoryLimitBytes','connectionsUsed','connectionLimit','observedAt','proofHash'])
  or coalesce(p_runtime->>'memoryUsedBytes','')!~'^[0-9]{1,16}$'or coalesce(p_runtime->>'memoryLimitBytes','')!~'^[1-9][0-9]{0,15}$'
  or coalesce(p_runtime->>'connectionsUsed','')!~'^[0-9]{1,8}$'or coalesce(p_runtime->>'connectionLimit','')!~'^[1-9][0-9]{0,7}$'
  or coalesce(p_runtime->>'proofHash','')!~'^[a-f0-9]{64}$'then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end if;
 begin t=(p_runtime->>'observedAt')::timestamptz;used_memory=(p_runtime->>'memoryUsedBytes')::bigint;memory_limit=(p_runtime->>'memoryLimitBytes')::bigint;
  used_connections=(p_runtime->>'connectionsUsed')::integer;conn_limit=(p_runtime->>'connectionLimit')::integer;
 exception when others then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end;
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id for update;
 if not site_admin_pilot.site_sql_pool_observation_current(t,a.max_observation_age_seconds)or a.runtime_observed_at is not null and t<a.runtime_observed_at then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end if;
 update site_admin_pilot.site_sql_authorities set observed_memory_bytes=used_memory,observed_memory_limit_bytes=memory_limit,observed_connections=used_connections,
  observed_connection_limit=conn_limit,runtime_observed_at=t,runtime_proof_hash=p_runtime->>'proofHash'where id=a.id;
 return r;
end;$$;
create or replace function site_admin_pilot.site_sql_pool_hosting_fresh(p_hosting_key text) returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce((select h.state='verified' and h.observation_proof_hash is not null and h.observed_bytes is not null and h.observed_slots is not null
  and site_admin_pilot.site_sql_pool_observation_current(h.observed_at,h.max_observation_age_seconds)
  from site_admin_pilot.site_sql_hosting_resources h where h.hosting_key=p_hosting_key),false);
$$;
create or replace function site_admin_pilot.site_sql_pool_storage_authority_fresh(p_authority_id uuid) returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce((select a.state='verified' and a.tls_verified and a.namespace_mode='database_per_site' and a.observation_proof_hash is not null
  and a.observed_schema_bytes is not null and a.observed_server_bytes is not null and a.observed_tables is not null
  and site_admin_pilot.site_sql_pool_observation_current(a.observed_at,a.max_observation_age_seconds)
  and a.health_state='healthy' and a.health_proof_hash is not null
  and site_admin_pilot.site_sql_pool_observation_current(a.health_observed_at,a.max_observation_age_seconds)
  and site_admin_pilot.site_sql_pool_hosting_fresh(a.hosting_key)
  from site_admin_pilot.site_sql_authorities a where a.id=p_authority_id),false);
$$;
create or replace function site_admin_pilot.site_sql_pool_runtime_fresh(p_authority_id uuid)returns boolean language sql stable security invoker set search_path=''as $$
 select coalesce((select a.runtime_proof_hash is not null and a.observed_memory_bytes is not null and a.observed_memory_limit_bytes is not null
  and a.observed_connections is not null and a.observed_connection_limit is not null
  and site_admin_pilot.site_sql_pool_observation_current(a.runtime_observed_at,a.max_observation_age_seconds)
  from site_admin_pilot.site_sql_authorities a where a.id=p_authority_id),false);
$$;
revoke all on function site_admin_pilot.site_sql_pool_observation_current(timestamptz,integer)from public,anon,authenticated;
grant execute on function site_admin_pilot.site_sql_pool_observation_current(timestamptz,integer)to service_role;
comment on function site_admin_pilot.site_sql_pool_observation_current(timestamptz,integer)is 'Actual measurement age at SQL statement time; no request-time substitution. Configured resource horizon, at most 300 seconds, future skew at most 5 seconds.';


-- SOURCE 20261208225817_site_creation_durable_drafts.sql; SHA256 ceae4c37c9af04924db67c2489348289ef07512856c53a1d049d1acb8288b9c4
-- A saved draft is not an allocation or publication instruction. No trigger,
-- demand, slot, refill or publication job is created by these private RPCs.
create function site_admin_pilot.site_creation_draft_domain_context_valid(p_value jsonb)returns boolean language sql immutable security invoker set search_path=''as $$
 select coalesce(jsonb_typeof(p_value)='object'and p_value-array['version','domain','mode']='{}'::jsonb
  and p_value ?& array['version','domain','mode']and p_value->'version'='1'::jsonb
  and jsonb_typeof(p_value->'domain')='string'and length(p_value->>'domain')<=253
  and p_value->>'domain'~'^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9](?:[a-z0-9-]{0,57}[a-z0-9])?)$'
  and p_value->>'mode'in('existing','choose','ai'),false);
$$;
create table site_admin_pilot.site_creation_drafts(
 id uuid primary key default gen_random_uuid(),
 account_id uuid not null references public.inrcy_accounts(id)on delete restrict,
 actor_id uuid not null references auth.users(id)on delete restrict,
 draft_key uuid not null,prepare_key uuid not null,version integer not null default 1 check(version>0),
 project_serialized text not null check(octet_length(project_serialized)<=262144),
 project_hash text not null check(project_hash~'^[a-f0-9]{64}$'),
 project jsonb not null check(jsonb_typeof(project)='object'),
 domain_context jsonb not null check(site_admin_pilot.site_creation_draft_domain_context_valid(domain_context)),
 publication_key uuid not null,publication_expected_version integer check(publication_expected_version>=0 and publication_expected_version<2147483647),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(account_id,draft_key),
 check(project_serialized::jsonb=project and encode(sha256(convert_to(project_serialized,'UTF8')),'hex')=project_hash)
);
create index site_creation_drafts_recent on site_admin_pilot.site_creation_drafts(account_id,updated_at desc,id);
create index site_creation_drafts_preparation on site_admin_pilot.site_creation_drafts(account_id,prepare_key,updated_at desc,id);
alter table site_admin_pilot.site_creation_drafts enable row level security;
revoke all on site_admin_pilot.site_creation_drafts from public,anon,authenticated,service_role;
grant select,insert,update on site_admin_pilot.site_creation_drafts to service_role;
create function site_admin_pilot.site_creation_draft_guard()returns trigger language plpgsql security invoker set search_path=''as $$
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if(new.id,new.account_id,new.actor_id,new.draft_key,new.prepare_key,new.project_serialized,new.project_hash,new.project,new.domain_context,new.publication_key,new.created_at)
  is distinct from(old.id,old.account_id,old.actor_id,old.draft_key,old.prepare_key,old.project_serialized,old.project_hash,old.project,old.domain_context,old.publication_key,old.created_at)
  or new.version<>old.version+1 or old.publication_expected_version is not null or new.publication_expected_version is null
  then raise exception 'SITE_DRAFT_CONFLICT';end if;
 return new;
end;$$;
create trigger site_creation_draft_immutable before update on site_admin_pilot.site_creation_drafts for each row execute function site_admin_pilot.site_creation_draft_guard();
create function site_admin_pilot.site_creation_draft_dto(p_draft site_admin_pilot.site_creation_drafts)returns jsonb language sql stable security invoker set search_path=''as $$
 select jsonb_build_object('id',p_draft.id,'draftKey',p_draft.draft_key,'prepareKey',p_draft.prepare_key,'version',p_draft.version,'project',p_draft.project,'projectHash',p_draft.project_hash,
  'domainContext',p_draft.domain_context,'publicationKey',p_draft.publication_key,'publicationExpectedVersion',p_draft.publication_expected_version,'createdAt',p_draft.created_at,'updatedAt',p_draft.updated_at);
$$;
create function site_admin_pilot.site_creation_draft_save(p_account_id uuid,p_actor_id uuid,p_draft_key uuid,p_prepare_key uuid,p_expected_draft_version integer,p_project_serialized text,p_project_hash text,p_domain_context jsonb,p_publication_key uuid,p_publication_expected_version integer default null)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare d site_admin_pilot.site_creation_drafts%rowtype;project_value jsonb;known_min integer;known_max integer;effective_revision integer;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 if p_draft_key is null or p_prepare_key is null or p_publication_key is null or p_expected_draft_version is null or p_expected_draft_version<0
  or p_project_serialized is null or octet_length(p_project_serialized)>262144 or coalesce(p_project_hash,'')!~'^[a-f0-9]{64}$'
  or encode(sha256(convert_to(p_project_serialized,'UTF8')),'hex')is distinct from p_project_hash
  or not site_admin_pilot.site_creation_draft_domain_context_valid(p_domain_context)
  or p_publication_expected_version is not null and(p_publication_expected_version<0 or p_publication_expected_version>=2147483647)
  then raise exception 'SITE_DRAFT_INVALID_REQUEST';end if;
 begin project_value=p_project_serialized::jsonb;exception when others then raise exception 'SITE_DRAFT_INVALID_REQUEST';end;
 if jsonb_typeof(project_value)is distinct from'object'then raise exception 'SITE_DRAFT_INVALID_REQUEST';end if;
 perform 1 from public.inrcy_accounts where id=p_account_id for update;if not found then raise exception 'SITE_DRAFT_ACCESS_DENIED';end if;
 perform 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id and role in('owner','admin','member')for key share;
 if not found or not site_admin_pilot.site_sql_pool_demand_eligible(p_account_id,p_actor_id)then raise exception 'SITE_DRAFT_ACCESS_DENIED';end if;
 -- Copies of one WordPress intention inherit its already recorded revision;
 -- this reads saved evidence, never guesses a newer remote revision or zero.
 select min(publication_expected_version),max(publication_expected_version)into known_min,known_max from site_admin_pilot.site_creation_drafts
  where account_id=p_account_id and prepare_key=p_prepare_key and publication_key=p_publication_key;
 if known_min is distinct from known_max or known_min is not null and p_publication_expected_version is not null and known_min<>p_publication_expected_version
  then raise exception 'SITE_DRAFT_CONFLICT';end if;
 effective_revision=coalesce(p_publication_expected_version,known_min);
 -- A new draft copy may select another domain; it cannot change the identity
 -- or project/revision of an already durable WordPress publication intention.
 if exists(select 1 from site_admin_pilot.site_sql_pool_demands x where x.account_id=p_account_id and x.idempotency_key=p_prepare_key and x.publication_idempotency_key is not null
  and(x.project_hash<>p_project_hash or x.publication_idempotency_key<>p_publication_key or effective_revision is not null and x.publication_expected_version<>effective_revision))
  or exists(select 1 from site_admin_pilot.site_creation_publications x where x.account_id=p_account_id and x.idempotency_key=p_publication_key
  and(x.project_hash<>p_project_hash or effective_revision is not null and x.expected_remote_version<>effective_revision))then raise exception 'SITE_DRAFT_CONFLICT';end if;
 select * into d from site_admin_pilot.site_creation_drafts where account_id=p_account_id and draft_key=p_draft_key for update;
 if found then
  if(d.prepare_key,d.project_serialized,d.project_hash,d.domain_context,d.publication_key)is distinct from(p_prepare_key,p_project_serialized,p_project_hash,p_domain_context,p_publication_key)
   or d.publication_expected_version is not null and p_publication_expected_version is not null and d.publication_expected_version<>p_publication_expected_version
   then raise exception 'SITE_DRAFT_CONFLICT';end if;
  if d.publication_expected_version is null and p_publication_expected_version is not null then
   if d.version is distinct from p_expected_draft_version then raise exception 'SITE_DRAFT_CONFLICT';end if;
   update site_admin_pilot.site_creation_drafts set publication_expected_version=p_publication_expected_version,version=version+1,updated_at=clock_timestamp()where id=d.id returning * into d;
  end if;
  return site_admin_pilot.site_creation_draft_dto(d);
 end if;
 if p_expected_draft_version<>0 then raise exception 'SITE_DRAFT_CONFLICT';end if;
 insert into site_admin_pilot.site_creation_drafts(account_id,actor_id,draft_key,prepare_key,project_serialized,project_hash,project,domain_context,publication_key,publication_expected_version)
  values(p_account_id,p_actor_id,p_draft_key,p_prepare_key,p_project_serialized,p_project_hash,project_value,p_domain_context,p_publication_key,effective_revision)returning * into d;
 return site_admin_pilot.site_creation_draft_dto(d);
end;$$;
create function site_admin_pilot.site_creation_draft_read(p_account_id uuid,p_actor_id uuid,p_draft_key uuid default null,p_prepare_key uuid default null)returns jsonb language plpgsql stable security invoker set search_path=''as $$
declare d site_admin_pilot.site_creation_drafts%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 if not exists(select 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id and role in('owner','admin','member'))then raise exception 'SITE_DRAFT_ACCESS_DENIED';end if;
 select * into d from site_admin_pilot.site_creation_drafts where account_id=p_account_id and(p_draft_key is null or draft_key=p_draft_key)and(p_prepare_key is null or prepare_key=p_prepare_key)order by updated_at desc,id desc limit 1;
 if not found then return null;end if;return site_admin_pilot.site_creation_draft_dto(d);
end;$$;
revoke all on function site_admin_pilot.site_creation_draft_domain_context_valid(jsonb),site_admin_pilot.site_creation_draft_guard(),site_admin_pilot.site_creation_draft_dto(site_admin_pilot.site_creation_drafts),site_admin_pilot.site_creation_draft_save(uuid,uuid,uuid,uuid,integer,text,text,jsonb,uuid,integer),site_admin_pilot.site_creation_draft_read(uuid,uuid,uuid,uuid)from public,anon,authenticated;
grant execute on function site_admin_pilot.site_creation_draft_domain_context_valid(jsonb),site_admin_pilot.site_creation_draft_guard(),site_admin_pilot.site_creation_draft_dto(site_admin_pilot.site_creation_drafts),site_admin_pilot.site_creation_draft_save(uuid,uuid,uuid,uuid,integer,text,text,jsonb,uuid,integer),site_admin_pilot.site_creation_draft_read(uuid,uuid,uuid,uuid)to service_role;
comment on table site_admin_pilot.site_creation_drafts is 'Durable account-scoped snapshots only. No draft authorizes provisioning or publication. Expected WordPress revision stays unknown until an admitted read proves it; it can then be filled once with CAS.';


-- SOURCE 20261208235129_site_combined_worker_admission.sql; SHA256 3cd4e2afa01cc82e0aa20cbc424ff56eb916eb7efb38ed7dac55aec8935c3ea0
-- One admission budget covers native provisioning and WordPress publication.
-- Both acquiring RPCs hold the singleton policy lock before this shared gate.
-- Expired leases and merely queued work are not active commitments. Unknown
-- publication outcomes keep their active lease until scoped reconciliation.
create function site_admin_pilot.site_sql_pool_active_work()returns table(authority_id uuid,kind text)language sql stable security invoker set search_path=''as $$
 select s.authority_id,'native'::text from site_admin_pilot.site_sql_pool_slots s
  where s.phase in('provisioning','verifying','reconciling')and s.lease_expires_at>statement_timestamp()
 union all
 select p.authority_id,'publication'::text from site_admin_pilot.site_creation_publication_permits p
  where p.status in('leased','unknown')and p.lease_expires_at>statement_timestamp();
$$;
create function site_admin_pilot.site_sql_pool_worker_admission(p_authority_id uuid,p_add_workers integer default 0)returns boolean language sql stable security invoker set search_path=''as $$
 select coalesce((select p_add_workers>=0 and w.local_n+p_add_workers<=a.max_parallel
  and w.global_n+p_add_workers<=least(2,p.global_max_parallel,p.publication_max_parallel)
  from site_admin_pilot.site_sql_authorities a cross join site_admin_pilot.site_sql_pool_policy p
  cross join lateral(select count(*)filter(where x.authority_id=a.id)local_n,count(*)global_n from site_admin_pilot.site_sql_pool_active_work()x)w
  where a.id=p_authority_id and p.id=1),false);
$$;
create or replace function site_admin_pilot.site_sql_pool_runtime_capacity(p_authority_id uuid,p_add_workers integer default 0)returns boolean language sql stable security invoker set search_path=''as $$
 select coalesce((select site_admin_pilot.site_sql_pool_worker_admission(a.id,p_add_workers)
  and site_admin_pilot.site_sql_pool_runtime_configured(a.id)and site_admin_pilot.site_sql_pool_runtime_fresh(a.id)
  and(w.n+p_add_workers=0 or a.worker_memory_budget_bytes is not null and a.worker_connection_budget is not null)
  and a.observed_memory_bytes+(w.n+p_add_workers)*coalesce(a.worker_memory_budget_bytes,0)<=least(a.memory_limit_bytes,a.observed_memory_limit_bytes)-a.memory_headroom_bytes
  and a.observed_connections+(w.n+p_add_workers)*coalesce(a.worker_connection_budget,0)<=least(a.connection_limit,a.observed_connection_limit)-a.connection_headroom
  from site_admin_pilot.site_sql_authorities a cross join lateral(select count(*)n from site_admin_pilot.site_sql_pool_active_work()x where x.authority_id=a.id)w
  where a.id=p_authority_id),false);
$$;
-- A busy admission budget is a queue result, not an outage. Existing worker-ID
-- replay is checked before admission and never counts a second commitment.
create or replace function site_admin_pilot.site_sql_pool_claim(p_authority_id uuid,p_worker_id uuid)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare p site_admin_pilot.site_sql_pool_policy%rowtype;a site_admin_pilot.site_sql_authorities%rowtype;s site_admin_pilot.site_sql_pool_slots%rowtype;c site_admin_pilot.site_sql_pool_claims%rowtype;n integer;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if p_worker_id is null then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 select * into p from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id for update;if not found then raise exception 'SITE_SQL_AUTHORITY_REQUIRED';end if;
 select * into c from site_admin_pilot.site_sql_pool_claims where worker_id=p_worker_id;
 if found then
  select * into s from site_admin_pilot.site_sql_pool_slots where id=c.slot_id;
  if s.authority_id<>a.id or s.epoch<>c.epoch or s.fence<>c.fence or s.phase='blocked'or s.phase<>'ready'and s.lease_expires_at<=clock_timestamp()then raise exception 'SITE_SQL_LEASE_CONFLICT';end if;
  return site_admin_pilot.site_sql_pool_slot_dto(s);
 end if;
 if not site_admin_pilot.site_sql_pool_worker_admission(a.id,1)then return null;end if;
 if not site_admin_pilot.site_sql_pool_capacity(a.id,0)or not site_admin_pilot.site_sql_pool_worker_capacity(a.id,1)then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
 select count(*)into n from site_admin_pilot.site_sql_pool_slots where lease_expires_at>clock_timestamp()and phase in('provisioning','verifying','reconciling');if n>=p.global_max_parallel then return null;end if;
 select count(*)into n from site_admin_pilot.site_sql_pool_slots where authority_id=a.id and lease_expires_at>clock_timestamp()and phase in('provisioning','verifying','reconciling');if n>=a.max_parallel then return null;end if;
 select * into s from site_admin_pilot.site_sql_pool_slots where authority_id=a.id and(phase='queued'or phase in('provisioning','verifying','reconciling')and lease_expires_at<=clock_timestamp())
  order by case when phase='queued'then 1 else 0 end,created_at,id limit 1 for update skip locked;
 if not found then return null;end if;
 update site_admin_pilot.site_sql_pool_slots set phase=case when s.phase='queued'then'provisioning'else'reconciling'end,epoch=epoch+1,fence=gen_random_uuid(),worker_id=p_worker_id,
  lease_expires_at=clock_timestamp()+interval '2 minutes',version=version+1,updated_at=clock_timestamp()where id=s.id returning * into s;
 insert into site_admin_pilot.site_sql_pool_claims(worker_id,slot_id,epoch,fence)values(p_worker_id,s.id,s.epoch,s.fence);return site_admin_pilot.site_sql_pool_slot_dto(s);
end;$$;
alter function site_admin_pilot.site_sql_pool_status()rename to site_sql_pool_separate_worker_status;
create function site_admin_pilot.site_sql_pool_status()returns jsonb language sql stable security invoker set search_path=''as $$
 with snapshot as(select site_admin_pilot.site_sql_pool_separate_worker_status()s),work as materialized(select * from site_admin_pilot.site_sql_pool_active_work())
 select jsonb_set(jsonb_set(s,'{global}',s->'global'||jsonb_build_object(
  'nativeActiveWorkers',(select count(*)from work where kind='native'),
  'publicationActivePermits',(select count(*)from work where kind='publication'),
  'combinedActiveWorkers',(select count(*)from work),
  'globalMaxParallel',least(2,p.global_max_parallel,p.publication_max_parallel),
  'configuredGlobalMaxParallel',p.global_max_parallel
 )),'{authorities}',coalesce((select jsonb_agg(x.entry||jsonb_build_object(
  'nativeActiveWorkers',(select count(*)from work where kind='native'and authority_id=a.id),
  'publicationActivePermits',(select count(*)from work where kind='publication'and authority_id=a.id),
  'combinedActiveWorkers',(select count(*)from work where authority_id=a.id),'maxParallel',a.max_parallel
 )order by a.resource_key,a.id)from jsonb_array_elements(s->'authorities')x(entry)join site_admin_pilot.site_sql_authorities a on a.id=(x.entry->>'id')::uuid),'[]'::jsonb))
 from snapshot cross join site_admin_pilot.site_sql_pool_policy p where p.id=1;
$$;
revoke all on function site_admin_pilot.site_sql_pool_active_work(),site_admin_pilot.site_sql_pool_worker_admission(uuid,integer),site_admin_pilot.site_sql_pool_runtime_capacity(uuid,integer),site_admin_pilot.site_sql_pool_claim(uuid,uuid),site_admin_pilot.site_sql_pool_status()from public,anon,authenticated;
grant execute on function site_admin_pilot.site_sql_pool_active_work(),site_admin_pilot.site_sql_pool_worker_admission(uuid,integer),site_admin_pilot.site_sql_pool_runtime_capacity(uuid,integer),site_admin_pilot.site_sql_pool_claim(uuid,uuid),site_admin_pilot.site_sql_pool_status()to service_role;
comment on function site_admin_pilot.site_sql_pool_worker_admission(uuid,integer)is 'Combined active native+publication leases. Global limit=min(2,global_max_parallel,publication_max_parallel), authority limit=max_parallel. Add0 renews an existing engagement without reserving it twice; all acquiring callers hold the shared policy mutex.';


-- SOURCE 20261208235727_site_prestige_only_creation.sql; SHA256 806e777763feb9602f3fedd0c62454405f17315410c4f25aa00b185a5cd86654
-- Final commercial rule: every customer needs an active Prestige contract.
-- Historical Founder payments/agreements/receipts are preserved, not reissued,
-- deleted, refunded or converted. No subscription row is modified here.
create or replace function site_admin_pilot.site_sql_pool_demand_eligible(p_account_id uuid,p_actor_id uuid)returns boolean language plpgsql stable security invoker set search_path=''as $$
declare owner_id uuid;owner_count integer;plan_name text;sub_status text;starts date;ends date;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 if not exists(select 1 from public.inrcy_account_members m where m.account_id=p_account_id and m.auth_user_id=p_actor_id and m.role in('owner','admin','member'))then return false;end if;
 if site_admin_pilot.site_creation_entitlement_is_admin(p_actor_id)and site_admin_pilot.site_creation_entitlement_is_admin(p_account_id)then return true;end if;
 select count(distinct m.auth_user_id),min(m.auth_user_id::text)::uuid into owner_count,owner_id from public.inrcy_account_members m where m.account_id=p_account_id and m.role='owner';
 if owner_count<>1 then return false;end if;
 select c.plan::text,c.status::text,c.start_date,c.end_date into plan_name,sub_status,starts,ends from public.inrcy_account_subscriptions c where c.account_id=p_account_id and c.auth_user_id=owner_id;
 if not found then select s.plan::text,s.status::text,s.start_date,s.end_date into plan_name,sub_status,starts,ends from public.subscriptions s where s.user_id=owner_id;end if;
 return coalesce(plan_name='Prestige'and sub_status='active'and(starts is null or starts<=current_date)and(ends is null or ends>=current_date),false);
end;$$;
alter function site_admin_pilot.site_creation_entitlement_status(uuid)rename to site_creation_entitlement_historical_status;
create function site_admin_pilot.site_creation_entitlement_status(p_account_id uuid)returns jsonb language sql stable security invoker set search_path=''as $$
 select case when s is null then null else jsonb_set(s,'{active}','false'::jsonb)||jsonb_build_object(
  'historicalActive',s->'active','creationAllowed',false,'requiredPlan','Prestige','policy','prestige_only')end
 from(select site_admin_pilot.site_creation_entitlement_historical_status(p_account_id)s)t;
$$;
create or replace function site_admin_pilot.site_creation_entitlement_activate(p_account_id uuid,p_expected_version integer,p_idempotency_key uuid,p_approved_by uuid,
 p_amount_ht_cents integer,p_billing_provider text,p_billing_reference text,p_valid_from timestamptz,p_valid_until timestamptz,p_reason text,
 p_payment_settled_at timestamptz,p_payment_proof_hash text,p_agreement_proof_hash text)returns jsonb language plpgsql security invoker set search_path=''as $$
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_approved_by);
 if not site_admin_pilot.site_creation_entitlement_is_admin(p_approved_by)then raise exception 'SITE_ENTITLEMENT_ADMIN_REQUIRED';end if;
 raise exception 'SITE_ENTITLEMENT_GRANTS_CLOSED';
end;$$;
revoke all on function site_admin_pilot.site_sql_pool_demand_eligible(uuid,uuid),site_admin_pilot.site_creation_entitlement_status(uuid),site_admin_pilot.site_creation_entitlement_historical_status(uuid),site_admin_pilot.site_creation_entitlement_activate(uuid,integer,uuid,uuid,integer,text,text,timestamptz,timestamptz,text,timestamptz,text,text)from public,anon,authenticated;
grant execute on function site_admin_pilot.site_sql_pool_demand_eligible(uuid,uuid),site_admin_pilot.site_creation_entitlement_status(uuid),site_admin_pilot.site_creation_entitlement_historical_status(uuid),site_admin_pilot.site_creation_entitlement_activate(uuid,integer,uuid,uuid,integer,text,text,timestamptz,timestamptz,text,timestamptz,text,text)to service_role;
comment on function site_admin_pilot.site_sql_pool_demand_eligible(uuid,uuid)is 'Fresh account membership and the unique owner contract must prove active Prestige. Founder paid-option history never grants creation. Explicit double-admin internal access remains separate.';
comment on function site_admin_pilot.site_creation_entitlement_status(uuid)is 'Read-only historical payment/approval metadata. Effective active is always false: no Founder option can grant current creation; active Prestige is required.';
comment on function site_admin_pilot.site_creation_entitlement_activate(uuid,integer,uuid,uuid,integer,text,text,timestamptz,timestamptz,text,timestamptz,text,text)is 'New Founder grants are closed. Existing immutable payment/audit receipts remain readable in their original tables and historical status.';


-- SOURCE 20261209001834_site_generic_project_drafts.sql; SHA256 d0467ecd71cdf42896ad0159437cbd880eb1d9e894b934aba82456cee510cceb
-- A generation/import snapshot may be saved before any domain is selected.
-- NULL is genuinely unknown, never a placeholder domain or an approval.
-- Existing rows, keys, revisions and final-intent guards are preserved.
-- This changes only inert account-scoped draft storage, not allocation/jobs.
alter table site_admin_pilot.site_creation_drafts alter column domain_context drop not null;
alter table site_admin_pilot.site_creation_drafts drop constraint site_creation_drafts_domain_context_check;
alter table site_admin_pilot.site_creation_drafts add constraint site_creation_drafts_domain_context_check check(domain_context is null or site_admin_pilot.site_creation_draft_domain_context_valid(domain_context));
create or replace function site_admin_pilot.site_creation_draft_domain_context_valid(p_value jsonb)returns boolean language sql immutable security invoker set search_path=''as $$
 select case when jsonb_typeof(p_value)='object'then coalesce( p_value-array['version','domain','mode']='{}'::jsonb
  and p_value ?& array['version','domain','mode']and p_value->'version'='1'::jsonb
  and jsonb_typeof(p_value->'domain')='string'and length(p_value->>'domain')<=253
  and p_value->>'domain'~'^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9](?:[a-z0-9-]{0,57}[a-z0-9])?)$'
  and p_value->>'mode'in('existing','choose','ai'),false)else false end;
$$;
create or replace function site_admin_pilot.site_creation_draft_save(p_account_id uuid,p_actor_id uuid,p_draft_key uuid,p_prepare_key uuid,p_expected_draft_version integer,p_project_serialized text,p_project_hash text,p_domain_context jsonb,p_publication_key uuid,p_publication_expected_version integer default null)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare d site_admin_pilot.site_creation_drafts%rowtype;project_value jsonb;known_min integer;known_max integer;effective_revision integer;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 if p_draft_key is null or p_prepare_key is null or p_publication_key is null or p_expected_draft_version is null or p_expected_draft_version<0
  or p_project_serialized is null or octet_length(p_project_serialized)>262144 or coalesce(p_project_hash,'')!~'^[a-f0-9]{64}$'
  or encode(sha256(convert_to(p_project_serialized,'UTF8')),'hex')is distinct from p_project_hash
  or p_domain_context is not null and not site_admin_pilot.site_creation_draft_domain_context_valid(p_domain_context)
  or p_publication_expected_version is not null and(p_publication_expected_version<0 or p_publication_expected_version>=2147483647)
  then raise exception 'SITE_DRAFT_INVALID_REQUEST';end if;
 begin project_value=p_project_serialized::jsonb;exception when others then raise exception 'SITE_DRAFT_INVALID_REQUEST';end;
 if jsonb_typeof(project_value)is distinct from'object'then raise exception 'SITE_DRAFT_INVALID_REQUEST';end if;
 perform 1 from public.inrcy_accounts where id=p_account_id for update;if not found then raise exception 'SITE_DRAFT_ACCESS_DENIED';end if;
 perform 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id and role in('owner','admin','member')for key share;
 if not found or not site_admin_pilot.site_sql_pool_demand_eligible(p_account_id,p_actor_id)then raise exception 'SITE_DRAFT_ACCESS_DENIED';end if;
 -- Copies of one WordPress intention inherit its already recorded revision;
 -- this reads saved evidence, never guesses a newer remote revision or zero.
 select min(publication_expected_version),max(publication_expected_version)into known_min,known_max from site_admin_pilot.site_creation_drafts
  where account_id=p_account_id and prepare_key=p_prepare_key and publication_key=p_publication_key;
 if known_min is distinct from known_max or known_min is not null and p_publication_expected_version is not null and known_min<>p_publication_expected_version
  then raise exception 'SITE_DRAFT_CONFLICT';end if;
 effective_revision=coalesce(p_publication_expected_version,known_min);
 -- A new draft copy may select another domain; it cannot change the identity
 -- or project/revision of an already durable WordPress publication intention.
 if exists(select 1 from site_admin_pilot.site_sql_pool_demands x where x.account_id=p_account_id and x.idempotency_key=p_prepare_key and x.publication_idempotency_key is not null
  and(x.project_hash<>p_project_hash or x.publication_idempotency_key<>p_publication_key or effective_revision is not null and x.publication_expected_version<>effective_revision))
  or exists(select 1 from site_admin_pilot.site_creation_publications x where x.account_id=p_account_id and x.idempotency_key=p_publication_key
  and(x.project_hash<>p_project_hash or effective_revision is not null and x.expected_remote_version<>effective_revision))then raise exception 'SITE_DRAFT_CONFLICT';end if;
 select * into d from site_admin_pilot.site_creation_drafts where account_id=p_account_id and draft_key=p_draft_key for update;
 if found then
  if(d.prepare_key,d.project_serialized,d.project_hash,d.domain_context,d.publication_key)is distinct from(p_prepare_key,p_project_serialized,p_project_hash,p_domain_context,p_publication_key)
   or d.publication_expected_version is not null and p_publication_expected_version is not null and d.publication_expected_version<>p_publication_expected_version
   then raise exception 'SITE_DRAFT_CONFLICT';end if;
  if d.publication_expected_version is null and p_publication_expected_version is not null then
   if d.version is distinct from p_expected_draft_version then raise exception 'SITE_DRAFT_CONFLICT';end if;
   update site_admin_pilot.site_creation_drafts set publication_expected_version=p_publication_expected_version,version=version+1,updated_at=clock_timestamp()where id=d.id returning * into d;
  end if;
  return site_admin_pilot.site_creation_draft_dto(d);
 end if;
 if p_expected_draft_version<>0 then raise exception 'SITE_DRAFT_CONFLICT';end if;
 insert into site_admin_pilot.site_creation_drafts(account_id,actor_id,draft_key,prepare_key,project_serialized,project_hash,project,domain_context,publication_key,publication_expected_version)
  values(p_account_id,p_actor_id,p_draft_key,p_prepare_key,p_project_serialized,p_project_hash,project_value,p_domain_context,p_publication_key,effective_revision)returning * into d;
 return site_admin_pilot.site_creation_draft_dto(d);
end;$$;
revoke all on function site_admin_pilot.site_creation_draft_domain_context_valid(jsonb),site_admin_pilot.site_creation_draft_save(uuid,uuid,uuid,uuid,integer,text,text,jsonb,uuid,integer)from public,anon,authenticated;
grant execute on function site_admin_pilot.site_creation_draft_domain_context_valid(jsonb),site_admin_pilot.site_creation_draft_save(uuid,uuid,uuid,uuid,integer,text,text,jsonb,uuid,integer)to service_role;
comment on column site_admin_pilot.site_creation_drafts.domain_context is 'Nullable project snapshot before choosing a domain. Once selected, the strict canonical context is saved as a new immutable copy under the same WordPress operation keys; no draft can allocate or publish.';


-- SOURCE 20261209004631_site_publisher_six_page_evidence.sql; SHA256 d6a41488d9cf48fb6a79d3552ec2ed1618de9bba0c696d90e5bf2d7bae5fbf57
-- Publisher4.1 is a new local candidate, not an inherited V4 attestation.
-- Historical migration bytes and previous native/adoption evidence remain immutable.
-- This does not seed a slot, qualify a real site, touch WordPress or change credentials.
create function site_admin_pilot.site_sql_pool_publisher_proof_valid(p_proof jsonb)returns boolean
language sql immutable security invoker set search_path=''as $$
 select coalesce(jsonb_typeof(p_proof)='object'and p_proof @> '{"publisherRelease":"4.1","publisherManifestSha256":"04081bd6ba27096d1dadeb82eaca4ebf8ada7af6659789857d49d1b83adf4eb1","projectMaxPages":6,"publisherPageIds":["home","services","about","approach","faq","contact"],"publisherCapabilitiesHash":"2df3b9e27b072d33faf9447b8ef1be51ea7c685e0d878f2d3ef642d7cdcf2963"}'::jsonb
  and p_proof->'publisherPageIds'='["home","services","about","approach","faq","contact"]'::jsonb,false);
$$;
create function site_admin_pilot.site_sql_pool_publisher_slot_guard()returns trigger
language plpgsql security invoker set search_path=''as $$
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if new.native_proof is not null and(tg_op='INSERT'or new.native_proof is distinct from old.native_proof
  or new.phase is distinct from old.phase and new.phase in('verifying','ready'))then
  if not site_admin_pilot.site_sql_pool_publisher_proof_valid(new.native_proof)then raise exception 'SITE_SQL_SIX_PAGE_PUBLISHER_REQUIRED';end if;
  if new.sql_credential_policy_version=1 and not exists(select 1 from site_admin_pilot.site_sql_pool_adoption_manifests m
   where m.slot_id=new.id and m.pool_id=new.pool_id and m.manifest_hash=new.native_proof->>'adoptionManifestHash'
    and site_admin_pilot.site_sql_pool_publisher_proof_valid(m.scope))then raise exception 'SITE_SQL_SIX_PAGE_PUBLISHER_REQUIRED';end if;
 end if;
 return new;
end;$$;
create trigger site_sql_pool_publisher_slot_guard before insert or update of native_proof,phase on site_admin_pilot.site_sql_pool_slots
 for each row execute function site_admin_pilot.site_sql_pool_publisher_slot_guard();
create function site_admin_pilot.site_sql_pool_publisher_manifest_guard()returns trigger
language plpgsql security invoker set search_path=''as $$
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if not site_admin_pilot.site_sql_pool_publisher_proof_valid(new.scope)then raise exception 'SITE_SQL_ADOPTION_MANIFEST_REQUIRED';end if;
 return new;
end;$$;
create trigger site_sql_pool_publisher_manifest_guard before insert on site_admin_pilot.site_sql_pool_adoption_manifests
 for each row execute function site_admin_pilot.site_sql_pool_publisher_manifest_guard();
create or replace function site_admin_pilot.site_sql_pool_adoption_prepare(p_manifest jsonb,p_approved_by uuid)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare a site_admin_pilot.site_sql_authorities%rowtype;h site_admin_pilot.site_sql_hosting_resources%rowtype;u site_admin_pilot.site_wordpress_pool%rowtype;s site_admin_pilot.site_sql_pool_slots%rowtype;
 m site_admin_pilot.site_sql_pool_adoption_manifests%rowtype;pid uuid;aid uuid;sid uuid;op uuid;mh text;cipher_hash text;relative_root text;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,p_approved_by);
 if not site_admin_pilot.site_sql_pool_adoption_admin(p_approved_by)then raise exception 'SITE_SQL_ADOPTION_ADMIN_REQUIRED';end if;
 if jsonb_typeof(p_manifest)is distinct from'object'or p_manifest-array['poolId','authorityId','hostingKey','root','technicalUrl','prefix','schemaName','databaseUser','configSha256','backupProofHash','expectedPoolVersion','expectedQualificationRevision','expectedQualificationFingerprint','publisherRelease','publisherManifestSha256','projectMaxPages','publisherPageIds','publisherCapabilitiesHash']<>'{}'::jsonb
  or not(p_manifest ?& array['poolId','authorityId','hostingKey','root','technicalUrl','prefix','schemaName','databaseUser','configSha256','backupProofHash','expectedPoolVersion','expectedQualificationRevision','expectedQualificationFingerprint','publisherRelease','publisherManifestSha256','projectMaxPages','publisherPageIds','publisherCapabilitiesHash'])
  or coalesce(p_manifest->>'poolId','')!~'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'or coalesce(p_manifest->>'authorityId','')!~'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
  or coalesce(p_manifest->>'prefix','')!~'^inrcy_pool_[a-f0-9]{10}_$'or coalesce(p_manifest->>'schemaName','')!~'^[A-Za-z0-9_]{1,48}$'
  or coalesce(p_manifest->>'databaseUser','')!~'^inrcy_[ms]_[a-f0-9]{8}$'
  or coalesce(p_manifest->>'configSha256','')!~'^[a-f0-9]{64}$'or coalesce(p_manifest->>'backupProofHash','')!~'^[a-f0-9]{64}$'
  or coalesce(p_manifest->>'expectedPoolVersion','')!~'^[1-9][0-9]{0,8}$'or coalesce(p_manifest->>'expectedQualificationRevision','')!~'^[0-9]{1,9}$'
  or coalesce(p_manifest->>'expectedQualificationFingerprint','')!~'^[a-f0-9]{64}$'
  or not site_admin_pilot.site_sql_pool_publisher_proof_valid(p_manifest)
  then raise exception 'SITE_SQL_ADOPTION_MANIFEST_REQUIRED';end if;
 pid=(p_manifest->>'poolId')::uuid;aid=(p_manifest->>'authorityId')::uuid;
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into a from site_admin_pilot.site_sql_authorities where id=aid for update;if not found then raise exception 'SITE_SQL_AUTHORITY_REQUIRED';end if;
 select * into h from site_admin_pilot.site_sql_hosting_resources where hosting_key=a.hosting_key for update;
 select * into u from site_admin_pilot.site_wordpress_pool where id=pid for update;
 if not found or u.display_name!~'^Base ([1-9]|1[0-3])$'then raise exception 'SITE_SQL_MIGRATION_SCOPE_REQUIRED';end if;
 select * into m from site_admin_pilot.site_sql_pool_adoption_manifests where pool_id=pid;
 if found then if m.scope is distinct from p_manifest or m.authority_id<>aid then raise exception 'SITE_SQL_CONFLICT';end if;return site_admin_pilot.site_sql_pool_adoption_dto(m);end if;
 relative_root=substring(p_manifest->>'root'from length(h.home_root)+2);
 if u.version is distinct from(p_manifest->>'expectedPoolVersion')::integer or u.qualification_revision is distinct from(p_manifest->>'expectedQualificationRevision')::integer
  or u.qualification_fingerprint is distinct from p_manifest->>'expectedQualificationFingerprint'or u.credential_enc is null
  or p_manifest->>'technicalUrl'is distinct from u.technical_url or p_manifest->>'hostingKey'is distinct from a.hosting_key
  or p_manifest->>'root'is distinct from h.home_root||'/'||relative_root or coalesce(relative_root,'')!~'^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$'
  or u.technical_url!~'^https://[a-z0-9.-]+/$'or exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where pool_id=u.id)
  then raise exception 'SITE_SQL_ADOPTION_MANIFEST_REQUIRED';end if;
 select * into s from site_admin_pilot.site_sql_pool_slots where pool_id=u.id for update;
 if found then
  if s.authority_id<>a.id or s.kind<>'migrate_blank'or s.sql_credential_policy_version<>1 or s.prefix<>p_manifest->>'prefix'or s.schema_name<>p_manifest->>'schemaName'
   or s.database_user<>p_manifest->>'databaseUser'or s.phase not in('queued','blocked')or s.native_proof is not null or s.placement is not null or s.epoch<>0
   then raise exception 'SITE_SQL_CONFLICT';end if;sid=s.id;op=s.operation_id;
  if not site_admin_pilot.site_sql_pool_metadata_fresh(a.id)then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
 else
  if not site_admin_pilot.site_sql_pool_metadata_fresh(a.id)or(select count(*)from site_admin_pilot.site_sql_pool_slots where authority_id=a.id)>=a.max_slots then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
  sid=gen_random_uuid();op=gen_random_uuid();
 end if;
 cipher_hash=encode(sha256(convert_to(u.credential_enc,'UTF8')),'hex');
 mh=encode(sha256(convert_to(jsonb_build_object('version',1,'scope',p_manifest,'slotId',sid,'operationId',op,'blockedPoolVersion',u.version+1,'credentialCipherHash',cipher_hash,
  'authorityFingerprint',a.identity_fingerprint,'authorityResourceKey',a.resource_key,'authorityHost',a.host,'authorityPort',a.port,'hostingKey',a.hosting_key)::text,'UTF8')),'hex');
 if s.id is null then
  insert into site_admin_pilot.site_sql_pool_slots(id,authority_id,operation_id,prefix,schema_name,database_user,pool_id,kind,phase,sql_credential_policy_version,placement,budget_bytes,table_budget)
   values(sid,a.id,op,p_manifest->>'prefix',p_manifest->>'schemaName',p_manifest->>'databaseUser',u.id,'migrate_blank','blocked',1,
   jsonb_build_object('root',p_manifest->>'root','technicalUrl',u.technical_url,'hostingKey',a.hosting_key,'proofHash',mh,'resourceKey',u.resource_key),a.slot_budget_bytes,a.slot_table_budget);
 else
  update site_admin_pilot.site_sql_pool_slots set phase='blocked',placement=jsonb_build_object('root',p_manifest->>'root','technicalUrl',u.technical_url,'hostingKey',a.hosting_key,'proofHash',mh,'resourceKey',u.resource_key),version=version+1,updated_at=clock_timestamp()where id=sid;
 end if;
 update site_admin_pilot.site_wordpress_pool set qualification_status='blocked',version=version+1,updated_at=clock_timestamp()where id=u.id returning * into u;
 insert into site_admin_pilot.site_sql_pool_adoption_manifests(pool_id,slot_id,authority_id,authority_fingerprint,authority_resource_key,authority_host,authority_port,hosting_key,scope,manifest_hash,blocked_pool_version,qualification_revision,credential_cipher_hash,approved_by)
  values(u.id,sid,a.id,a.identity_fingerprint,a.resource_key,a.host,a.port,a.hosting_key,p_manifest,mh,u.version,u.qualification_revision,cipher_hash,p_approved_by)returning * into m;
 return site_admin_pilot.site_sql_pool_adoption_dto(m);
end;$$;
-- Existing recorded proof can remain as history; an old four-page pack is never
-- counted as a ready reserve for this six-page application contract.
create or replace function site_admin_pilot.site_sql_pool_common_eligible(p_pool_id uuid,p_fresh_capacity boolean default true)returns boolean
language sql stable security invoker set search_path=''as $$
 select site_admin_pilot.site_sql_pool_common_verified_eligible(p_pool_id,p_fresh_capacity)and exists(
  select 1 from site_admin_pilot.site_sql_pool_slots s where s.pool_id=p_pool_id
   and(s.unavailable_until is null or s.unavailable_until<=now())and site_admin_pilot.site_sql_pool_publisher_proof_valid(s.native_proof)
 );
$$;
revoke all on function site_admin_pilot.site_sql_pool_publisher_proof_valid(jsonb),site_admin_pilot.site_sql_pool_publisher_slot_guard(),site_admin_pilot.site_sql_pool_publisher_manifest_guard()from public,anon,authenticated;
grant execute on function site_admin_pilot.site_sql_pool_publisher_proof_valid(jsonb),site_admin_pilot.site_sql_pool_publisher_slot_guard(),site_admin_pilot.site_sql_pool_publisher_manifest_guard()to service_role;
comment on function site_admin_pilot.site_sql_pool_publisher_proof_valid(jsonb)is 'Exact Publisher4.1 manifest and capability hash over all six real assets, release, page identities and bounds. Actual native/HTTPS verification remains mandatory; no remote proof is manufactured by this predicate.';


-- SOURCE 20261209005707_site_project_payload_bounds.sql; SHA256 e0f422988f598accb7872a7f739cba98e3948430be7211e398a7e9f2bcd7e5b0
-- Site project JSON supports rich six-page UTF8 content with a strict500000byte cap.
-- HTTP envelopes are separately limited to524288bytes by the application.
-- No snapshot/key/version/hash/role/CAS guard is removed, and no existing row is changed.
alter table site_admin_pilot.site_creation_publications drop constraint site_creation_publications_project_check;
alter table site_admin_pilot.site_creation_publications add constraint site_creation_publications_project_check
 check(jsonb_typeof(project)='object'and octet_length(project::text)<=500000);
alter table site_admin_pilot.site_sql_pool_demands drop constraint site_sql_pool_demands_project_serialized_check;
alter table site_admin_pilot.site_sql_pool_demands add constraint site_sql_pool_demands_project_serialized_check
 check(project_serialized is null or octet_length(project_serialized)<=500000);
alter table site_admin_pilot.site_creation_drafts drop constraint site_creation_drafts_project_serialized_check;
alter table site_admin_pilot.site_creation_drafts add constraint site_creation_drafts_project_serialized_check
 check(octet_length(project_serialized)<=500000);
create or replace function site_admin_pilot.site_sql_pool_request_internal(p_account_id uuid,p_actor_id uuid,p_idempotency_key uuid,p_request_hash text,p_project_hash text,p_project_serialized text default null,p_publication_idempotency_key uuid default null,p_publication_expected_version integer default null) returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare d site_admin_pilot.site_sql_pool_demands%rowtype;aid uuid;sid uuid;project_value jsonb;expected_version integer;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 perform 1 from public.inrcy_accounts where id=p_account_id for update;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 perform 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id for key share;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 if p_idempotency_key is null or coalesce(p_request_hash,'')!~'^[a-f0-9]{64}$' or coalesce(p_project_hash,'')!~'^[a-f0-9]{64}$'then raise exception 'SITE_POOL_INVALID_REQUEST';end if;
 if p_publication_expected_version<0 or p_publication_expected_version is not null and p_publication_idempotency_key is null then raise exception 'SITE_POOL_INVALID_REQUEST';end if;
 if p_project_serialized is not null then
  if octet_length(p_project_serialized)>500000 or pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_project_serialized,'UTF8')),'hex')<>p_project_hash then raise exception 'SITE_POOL_INVALID_REQUEST';end if;
  begin project_value=p_project_serialized::jsonb;exception when others then raise exception 'SITE_POOL_INVALID_REQUEST';end;
  if jsonb_typeof(project_value) is distinct from 'object' then raise exception 'SITE_POOL_INVALID_REQUEST';end if;
 elsif p_publication_idempotency_key is not null then raise exception 'SITE_POOL_INVALID_REQUEST';end if;
 select * into d from site_admin_pilot.site_sql_pool_demands where account_id=p_account_id and idempotency_key=p_idempotency_key for update;
 if found then
  if d.request_hash<>p_request_hash or d.project_hash<>p_project_hash
   or d.project_serialized is not null and p_project_serialized is not null and d.project_serialized<>p_project_serialized
   or d.publication_idempotency_key is not null and p_publication_idempotency_key is not null and d.publication_idempotency_key<>p_publication_idempotency_key
   or d.publication_expected_version is not null and p_publication_expected_version is not null and d.publication_expected_version<>p_publication_expected_version then raise exception 'SITE_POOL_CONFLICT';end if;
  expected_version=d.publication_expected_version;
  if d.publication_idempotency_key is null and p_publication_idempotency_key is not null then
   expected_version=p_publication_expected_version;
   if expected_version is null then
    if exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where account_id=p_account_id and status='assigned')then raise exception 'SITE_POOL_INVALID_REQUEST';end if;expected_version=0;
   end if;
  end if;
  if d.project_serialized is null and p_project_serialized is not null or d.publication_idempotency_key is null and p_publication_idempotency_key is not null then
   update site_admin_pilot.site_sql_pool_demands set project_serialized=coalesce(project_serialized,p_project_serialized),project=coalesce(project,project_value),
    publication_idempotency_key=coalesce(publication_idempotency_key,p_publication_idempotency_key),
    publication_expected_version=expected_version,
    publication_intent_hash=case when publication_idempotency_key is null and p_publication_idempotency_key is not null then site_admin_pilot.site_sql_pool_publication_intent_hash(idempotency_key,project_hash,p_publication_idempotency_key,expected_version)else publication_intent_hash end,
    publish_requested_at=case when publication_idempotency_key is null and p_publication_idempotency_key is not null then clock_timestamp()else publish_requested_at end,
    updated_at=clock_timestamp() where id=d.id returning * into d;
  end if;
 else
  select id into sid from site_admin_pilot.site_wordpress_pool_assignments where account_id=p_account_id and status='assigned';
  if p_publication_idempotency_key is not null then
   expected_version=p_publication_expected_version;if expected_version is null then if sid is not null then raise exception 'SITE_POOL_INVALID_REQUEST';end if;expected_version=0;end if;
  end if;
  insert into site_admin_pilot.site_sql_pool_demands(account_id,actor_id,idempotency_key,reservation_key,request_hash,project_hash,status,assignment_id,project_serialized,project,publication_idempotency_key,publish_requested_at,publication_expected_version,publication_intent_hash)
   values(p_account_id,p_actor_id,p_idempotency_key,p_idempotency_key,p_request_hash,p_project_hash,case when sid is null then 'waiting'else 'reserved'end,sid,p_project_serialized,project_value,p_publication_idempotency_key,case when p_publication_idempotency_key is not null then clock_timestamp()end,expected_version,site_admin_pilot.site_sql_pool_publication_intent_hash(p_idempotency_key,p_project_hash,p_publication_idempotency_key,expected_version))returning * into d;
 end if;
 if d.status='waiting' and site_admin_pilot.site_sql_pool_demand_eligible(p_account_id,p_actor_id)then
  begin
   select id into sid from site_admin_pilot.site_wordpress_pool_assignments where account_id=p_account_id and status='assigned';
   if sid is null then sid=site_admin_pilot.site_wordpress_pool_reserve(p_account_id,p_actor_id,d.reservation_key,p_request_hash);end if;
   update site_admin_pilot.site_sql_pool_demands set status='reserved',assignment_id=sid,updated_at=clock_timestamp() where id=d.id returning * into d;
  exception when raise_exception then if sqlerrm<>'SITE_POOL_UNAVAILABLE' then raise;end if;end;
  select id into aid from site_admin_pilot.site_sql_authorities order by resource_key,id limit 1;
  if aid is not null then perform site_admin_pilot.site_sql_pool_ensure(aid,gen_random_uuid());end if;
 end if;
 return jsonb_build_object('id',d.id,'status',d.status,'projectHash',d.project_hash,'assignmentId',d.assignment_id,'project',d.project,'idempotencyKey',d.idempotency_key,'publicationKey',d.publication_idempotency_key,'publicationExpectedVersion',d.publication_expected_version);
end;$$;
create or replace function site_admin_pilot.site_creation_draft_save(p_account_id uuid,p_actor_id uuid,p_draft_key uuid,p_prepare_key uuid,p_expected_draft_version integer,p_project_serialized text,p_project_hash text,p_domain_context jsonb,p_publication_key uuid,p_publication_expected_version integer default null)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare d site_admin_pilot.site_creation_drafts%rowtype;project_value jsonb;known_min integer;known_max integer;effective_revision integer;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 if p_draft_key is null or p_prepare_key is null or p_publication_key is null or p_expected_draft_version is null or p_expected_draft_version<0
  or p_project_serialized is null or octet_length(p_project_serialized)>500000 or coalesce(p_project_hash,'')!~'^[a-f0-9]{64}$'
  or encode(sha256(convert_to(p_project_serialized,'UTF8')),'hex')is distinct from p_project_hash
  or p_domain_context is not null and not site_admin_pilot.site_creation_draft_domain_context_valid(p_domain_context)
  or p_publication_expected_version is not null and(p_publication_expected_version<0 or p_publication_expected_version>=2147483647)
  then raise exception 'SITE_DRAFT_INVALID_REQUEST';end if;
 begin project_value=p_project_serialized::jsonb;exception when others then raise exception 'SITE_DRAFT_INVALID_REQUEST';end;
 if jsonb_typeof(project_value)is distinct from'object'then raise exception 'SITE_DRAFT_INVALID_REQUEST';end if;
 perform 1 from public.inrcy_accounts where id=p_account_id for update;if not found then raise exception 'SITE_DRAFT_ACCESS_DENIED';end if;
 perform 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id and role in('owner','admin','member')for key share;
 if not found or not site_admin_pilot.site_sql_pool_demand_eligible(p_account_id,p_actor_id)then raise exception 'SITE_DRAFT_ACCESS_DENIED';end if;
 -- Copies of one WordPress intention inherit its already recorded revision;
 -- this reads saved evidence, never guesses a newer remote revision or zero.
 select min(publication_expected_version),max(publication_expected_version)into known_min,known_max from site_admin_pilot.site_creation_drafts
  where account_id=p_account_id and prepare_key=p_prepare_key and publication_key=p_publication_key;
 if known_min is distinct from known_max or known_min is not null and p_publication_expected_version is not null and known_min<>p_publication_expected_version
  then raise exception 'SITE_DRAFT_CONFLICT';end if;
 effective_revision=coalesce(p_publication_expected_version,known_min);
 -- A new draft copy may select another domain; it cannot change the identity
 -- or project/revision of an already durable WordPress publication intention.
 if exists(select 1 from site_admin_pilot.site_sql_pool_demands x where x.account_id=p_account_id and x.idempotency_key=p_prepare_key and x.publication_idempotency_key is not null
  and(x.project_hash<>p_project_hash or x.publication_idempotency_key<>p_publication_key or effective_revision is not null and x.publication_expected_version<>effective_revision))
  or exists(select 1 from site_admin_pilot.site_creation_publications x where x.account_id=p_account_id and x.idempotency_key=p_publication_key
  and(x.project_hash<>p_project_hash or effective_revision is not null and x.expected_remote_version<>effective_revision))then raise exception 'SITE_DRAFT_CONFLICT';end if;
 select * into d from site_admin_pilot.site_creation_drafts where account_id=p_account_id and draft_key=p_draft_key for update;
 if found then
  if(d.prepare_key,d.project_serialized,d.project_hash,d.domain_context,d.publication_key)is distinct from(p_prepare_key,p_project_serialized,p_project_hash,p_domain_context,p_publication_key)
   or d.publication_expected_version is not null and p_publication_expected_version is not null and d.publication_expected_version<>p_publication_expected_version
   then raise exception 'SITE_DRAFT_CONFLICT';end if;
  if d.publication_expected_version is null and p_publication_expected_version is not null then
   if d.version is distinct from p_expected_draft_version then raise exception 'SITE_DRAFT_CONFLICT';end if;
   update site_admin_pilot.site_creation_drafts set publication_expected_version=p_publication_expected_version,version=version+1,updated_at=clock_timestamp()where id=d.id returning * into d;
  end if;
  return site_admin_pilot.site_creation_draft_dto(d);
 end if;
 if p_expected_draft_version<>0 then raise exception 'SITE_DRAFT_CONFLICT';end if;
 insert into site_admin_pilot.site_creation_drafts(account_id,actor_id,draft_key,prepare_key,project_serialized,project_hash,project,domain_context,publication_key,publication_expected_version)
  values(p_account_id,p_actor_id,p_draft_key,p_prepare_key,p_project_serialized,p_project_hash,project_value,p_domain_context,p_publication_key,effective_revision)returning * into d;
 return site_admin_pilot.site_creation_draft_dto(d);
end;$$;
-- CREATE OR REPLACE preserves the existing service-only function grants.
comment on constraint site_creation_publications_project_check on site_admin_pilot.site_creation_publications is 'Structured project object bounded to500000UTF8bytes; application also bounds normalized serialization. The HTTP envelope is524288bytes.';


-- SOURCE 20261209010507_site_generation_durable_journal.sql; SHA256 a7dc01f2d7c7dc0165606d9777b7d2333482c917bbe67d0c28bf52a12300d4a0
-- A private execution journal, not a WordPress allocation/publication job.
-- External admission precedes Redis/model calls. Results are staged durably
-- before HTTP cancellation/commercial revalidation can discard their body.
create table site_admin_pilot.site_generation_journals(
 id uuid primary key default gen_random_uuid(),
 account_id uuid not null references public.inrcy_accounts(id) on delete restrict,
 actor_id uuid not null references auth.users(id) on delete restrict,
 draft_key uuid not null,prepare_key uuid not null,publication_key uuid not null,
 operation text not null check(operation in('generate','refine')),
 input_serialized text not null check(octet_length(input_serialized)<=32768),
 input_hash text not null check(input_hash~'^[a-f0-9]{64}$'),dna_revision text not null check(dna_revision~'^[a-f0-9]{64}$'),
 publication_expected_version integer check(publication_expected_version>=0 and publication_expected_version<2147483647),
 status text not null default 'processing' check(status in('processing','completed','known_failed','unknown')),
 worker_id uuid not null,fence bigint not null default 1 check(fence>0),version integer not null default 1 check(version>0),attempt integer not null default 1 check(attempt>0),
 lease_expires_at timestamptz not null,external_started_at timestamptz,provider_started_at timestamptz,provider_deadline_at timestamptz,
 result_serialized text check(octet_length(result_serialized)<=500000),result_hash text check(result_hash~'^[a-f0-9]{64}$'),result jsonb,
 draft_id uuid references site_admin_pilot.site_creation_drafts(id) on delete restrict,
 credit_state text not null default 'not_started' check(credit_state in('not_started','not_required','reserved','committed','rolled_back','refunded','unknown')),
 credit_reference text check(length(credit_reference)<=200),credit_receipt_hash text check(credit_receipt_hash~'^[a-f0-9]{64}$'),credit_observed_at timestamptz,credit_reason text check(credit_reason~'^[a-z_]{1,60}$'),
 error_code text check(error_code~'^SITE_[A-Z0-9_]{1,90}$'),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),completed_at timestamptz,
 unique(account_id,draft_key),
 check(encode(sha256(convert_to(input_serialized,'UTF8')),'hex')=input_hash),
 check((result_serialized is null and result_hash is null and result is null)or(result_serialized is not null and result_hash is not null and result is not null and jsonb_typeof(result)='object'and result_serialized::jsonb=result and encode(sha256(convert_to(result_serialized,'UTF8')),'hex')=result_hash)),
 check(status<>'completed'or(draft_id is not null and result is not null)),
 check(status<>'known_failed'or(result is null and credit_state in('not_started','not_required','rolled_back','refunded'))),
 check(provider_started_at is null or(external_started_at is not null and provider_deadline_at is not null))
);
create unique index site_generation_journals_one_active on site_admin_pilot.site_generation_journals(account_id)where status in('processing','unknown');
create index site_generation_journals_recent on site_admin_pilot.site_generation_journals(account_id,created_at desc,id);
alter table site_admin_pilot.site_generation_journals enable row level security;
revoke all on site_admin_pilot.site_generation_journals from public,anon,authenticated,service_role;
grant select,insert,update on site_admin_pilot.site_generation_journals to service_role;
create function site_admin_pilot.site_generation_journal_guard()returns trigger language plpgsql security invoker set search_path=''as $$
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if(new.id,new.account_id,new.actor_id,new.draft_key,new.prepare_key,new.publication_key,new.operation,new.input_serialized,new.input_hash,new.dna_revision,new.publication_expected_version,new.worker_id,new.created_at)
  is distinct from(old.id,old.account_id,old.actor_id,old.draft_key,old.prepare_key,old.publication_key,old.operation,old.input_serialized,old.input_hash,old.dna_revision,old.publication_expected_version,old.worker_id,old.created_at)
  or new.version<>old.version+1 or new.fence<old.fence
  or old.result_serialized is not null and(new.result_serialized,new.result_hash,new.result)is distinct from(old.result_serialized,old.result_hash,old.result)
  or old.external_started_at is not null and new.external_started_at is distinct from old.external_started_at
  or old.provider_started_at is not null and(new.provider_started_at,new.provider_deadline_at)is distinct from(old.provider_started_at,old.provider_deadline_at)
  or old.credit_reference is not null and new.credit_reference is distinct from old.credit_reference
  or old.status='completed'and(new.status,new.draft_id)is distinct from(old.status,old.draft_id)
  then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 return new;
end;$$;
create trigger site_generation_journal_immutable before update on site_admin_pilot.site_generation_journals for each row execute function site_admin_pilot.site_generation_journal_guard();
create function site_admin_pilot.site_generation_journal_dto(j site_admin_pilot.site_generation_journals)returns jsonb language sql stable security invoker set search_path=''as $$
 with effective as(select case when j.status='processing'and j.lease_expires_at<=statement_timestamp()then case when j.external_started_at is null then'known_failed'else'unknown'end else j.status end state)
 select jsonb_build_object('status',e.state,'version',j.version,
  'recovery',jsonb_build_object('version',1,'operation',j.operation,'draftKey',j.draft_key,'prepareKey',j.prepare_key,'publicationKey',j.publication_key,'expectedDraftVersion',0,'inputHash',j.input_hash,'dnaRevision',j.dna_revision,'publicationExpectedVersion',j.publication_expected_version),
  'resultAvailable',j.result is not null,'projectHash',j.result_hash,
  'stagedProject',case when j.draft_id is null then j.result else null end,
  'draft',(select site_admin_pilot.site_creation_draft_dto(d)from site_admin_pilot.site_creation_drafts d where d.id=j.draft_id),
  'errorCode',coalesce(j.error_code,case when e.state='unknown'then'SITE_GENERATION_JOURNAL_UNKNOWN'when e.state='known_failed'then'SITE_GENERATION_JOURNAL_NOT_STARTED'else null end),
  'retryAllowed',false,'newAttemptAllowed',e.state='known_failed'and j.credit_state in('not_started','not_required','rolled_back','refunded'),
  'reconcileAllowed',j.result is not null and j.draft_id is null and(j.status='unknown'or j.lease_expires_at<=statement_timestamp())and coalesce(j.error_code,'')<>'SITE_DRAFT_CONFLICT'and site_admin_pilot.site_sql_pool_demand_eligible(j.account_id,j.actor_id),
  'abandonAllowed',j.result is null and e.state='unknown'and j.lease_expires_at<=statement_timestamp()and coalesce(j.provider_deadline_at,j.lease_expires_at)<=statement_timestamp()and site_admin_pilot.site_sql_pool_demand_eligible(j.account_id,j.actor_id),
  'leaseExpiresAt',j.lease_expires_at,'creditState',j.credit_state)from effective e;
$$;
create function site_admin_pilot.site_generation_journal_begin(p_account_id uuid,p_actor_id uuid,p_recovery jsonb,p_input_serialized text,p_worker_id uuid,p_lease_seconds integer default 300)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare j site_admin_pilot.site_generation_journals%rowtype;a site_admin_pilot.site_generation_journals%rowtype;r jsonb;input_value jsonb;dk uuid;pk uuid;pub uuid;rev integer;v_now timestamptz=clock_timestamp();
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 if p_worker_id is null or p_lease_seconds is null or p_lease_seconds<60 or p_lease_seconds>600 or p_input_serialized is null or octet_length(p_input_serialized)>32768
  or jsonb_typeof(p_recovery)is distinct from'object'or p_recovery-array['version','operation','draftKey','prepareKey','publicationKey','expectedDraftVersion','inputHash','dnaRevision','publicationExpectedVersion']<>'{}'::jsonb
  or not(p_recovery ?&array['version','operation','draftKey','prepareKey','publicationKey','expectedDraftVersion','inputHash','dnaRevision','publicationExpectedVersion'])
  or p_recovery->'version'is distinct from'1'::jsonb or p_recovery->'expectedDraftVersion'is distinct from'0'::jsonb or coalesce(p_recovery->>'operation','')not in('generate','refine')
  or coalesce(p_recovery->>'inputHash','')!~'^[a-f0-9]{64}$'or coalesce(p_recovery->>'dnaRevision','')!~'^[a-f0-9]{64}$'
  or encode(sha256(convert_to(p_input_serialized,'UTF8')),'hex')is distinct from p_recovery->>'inputHash'then raise exception 'SITE_GENERATION_JOURNAL_INVALID_REQUEST';end if;
 begin dk=(p_recovery->>'draftKey')::uuid;pk=(p_recovery->>'prepareKey')::uuid;pub=(p_recovery->>'publicationKey')::uuid;rev=(p_recovery->>'publicationExpectedVersion')::integer;input_value=p_input_serialized::jsonb;
 exception when others then raise exception 'SITE_GENERATION_JOURNAL_INVALID_REQUEST';end;
 if dk is null or pk is null or pub is null or rev is not null and(rev<0 or rev>=2147483647)
  or jsonb_typeof(input_value)is distinct from'object'or input_value->>'accountId'is distinct from p_account_id::text
  or input_value->>'operation'is distinct from p_recovery->>'operation'or input_value->>'dnaRevision'is distinct from p_recovery->>'dnaRevision'or input_value->'version'is distinct from'1'::jsonb
  then raise exception 'SITE_GENERATION_JOURNAL_INVALID_REQUEST';end if;
 perform 1 from public.inrcy_accounts where id=p_account_id for update;if not found then raise exception 'SITE_GENERATION_JOURNAL_ACCESS_DENIED';end if;
 perform 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id and role in('owner','admin','member')for key share;
 if not found or not site_admin_pilot.site_sql_pool_demand_eligible(p_account_id,p_actor_id)then raise exception 'SITE_GENERATION_JOURNAL_ACCESS_DENIED';end if;
 -- An unstarted claim can expire safely. Once the first external operation was
 -- admitted, only receipt/result reconciliation can release the active guard.
 update site_admin_pilot.site_generation_journals set status=case when external_started_at is null then'known_failed'else'unknown'end,
  error_code=case when external_started_at is null then'SITE_GENERATION_JOURNAL_NOT_STARTED'else'SITE_GENERATION_JOURNAL_UNKNOWN'end,version=version+1,updated_at=v_now
  where account_id=p_account_id and status='processing'and lease_expires_at<=v_now;
 select * into j from site_admin_pilot.site_generation_journals where account_id=p_account_id and draft_key=dk for update;
 if found then
  if(j.prepare_key,j.publication_key,j.operation,j.input_hash,j.dna_revision,j.publication_expected_version)is distinct from(pk,pub,p_recovery->>'operation',p_recovery->>'inputHash',p_recovery->>'dnaRevision',rev)
   then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
  return jsonb_build_object('claimed',false,'blockedByOther',false,'snapshot',site_admin_pilot.site_generation_journal_dto(j));
 end if;
 select * into a from site_admin_pilot.site_generation_journals where account_id=p_account_id and status in('processing','unknown')for update;
 if found then return jsonb_build_object('claimed',false,'blockedByOther',true,'snapshot',site_admin_pilot.site_generation_journal_dto(a));end if;
 if exists(select 1 from site_admin_pilot.site_creation_drafts where account_id=p_account_id and draft_key=dk)
  or exists(select 1 from site_admin_pilot.site_sql_pool_demands where account_id=p_account_id and idempotency_key=pk and publication_idempotency_key is not null)
  or exists(select 1 from site_admin_pilot.site_creation_publications where account_id=p_account_id and idempotency_key=pub)
  then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 insert into site_admin_pilot.site_generation_journals(account_id,actor_id,draft_key,prepare_key,publication_key,operation,input_serialized,input_hash,dna_revision,publication_expected_version,worker_id,lease_expires_at)
  values(p_account_id,p_actor_id,dk,pk,pub,p_recovery->>'operation',p_input_serialized,p_recovery->>'inputHash',p_recovery->>'dnaRevision',rev,p_worker_id,v_now+make_interval(secs=>p_lease_seconds))returning * into j;
 return jsonb_build_object('claimed',true,'blockedByOther',false,'snapshot',site_admin_pilot.site_generation_journal_dto(j),'lease',jsonb_build_object('journalId',j.id,'accountId',j.account_id,'draftKey',j.draft_key,'workerId',j.worker_id,'fence',j.fence,'version',j.version,'attempt',j.attempt));
end;$$;
create function site_admin_pilot.site_generation_journal_abandon_claim(p_account_id uuid,p_actor_id uuid,p_draft_key uuid,p_expected_version integer)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare j site_admin_pilot.site_generation_journals%rowtype;v_now timestamptz=clock_timestamp();
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 perform 1 from public.inrcy_accounts where id=p_account_id for update;
 if not site_admin_pilot.site_sql_pool_demand_eligible(p_account_id,p_actor_id)then raise exception 'SITE_GENERATION_JOURNAL_ACCESS_DENIED';end if;
 select * into j from site_admin_pilot.site_generation_journals where account_id=p_account_id and draft_key=p_draft_key for update;
 if not found or j.version is distinct from p_expected_version or j.result is not null or j.status not in('processing','unknown')or j.lease_expires_at>v_now or coalesce(j.provider_deadline_at,j.lease_expires_at)>v_now then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 -- Fence first. A late model result can no longer race a quota refund.
 update site_admin_pilot.site_generation_journals set status='unknown',error_code='SITE_GENERATION_JOURNAL_ABANDONING',fence=fence+1,version=version+1,updated_at=v_now where id=j.id returning * into j;
 return jsonb_build_object('snapshot',site_admin_pilot.site_generation_journal_dto(j),'lease',jsonb_build_object('journalId',j.id,'accountId',j.account_id,'draftKey',j.draft_key,'workerId',j.worker_id,'fence',j.fence,'version',j.version,'attempt',j.attempt),'creditProof',jsonb_build_object('state',j.credit_state,'reference',j.credit_reference,'proofHash',j.credit_receipt_hash,'reason',j.credit_reason));
end;$$;
create function site_admin_pilot.site_generation_journal_step(p_account_id uuid,p_draft_key uuid,p_worker_id uuid,p_fence bigint,p_expected_version integer,p_event text,p_payload jsonb default '{}'::jsonb)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare j site_admin_pilot.site_generation_journals%rowtype;v_now timestamptz=clock_timestamp();serialized text;v_result_hash text;credit text;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform 1 from public.inrcy_accounts where id=p_account_id for update;
 select * into j from site_admin_pilot.site_generation_journals where account_id=p_account_id and draft_key=p_draft_key for update;
 if not found or(j.worker_id,j.fence)is distinct from(p_worker_id,p_fence)or j.version is distinct from p_expected_version or jsonb_typeof(p_payload)is distinct from'object'then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 if j.status='completed'then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 if coalesce(p_event,'')not in('external_started','provider_started','credit_observed','result_saved','known_failed','unknown')then raise exception 'SITE_GENERATION_JOURNAL_INVALID_REQUEST';end if;
 if p_event in('external_started','provider_started')and(j.status<>'processing'or j.lease_expires_at<=v_now)then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 if p_event='external_started'then
  if j.external_started_at is not null then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
  update site_admin_pilot.site_generation_journals set external_started_at=v_now,credit_state='unknown',version=version+1,updated_at=v_now where id=j.id returning * into j;
 elsif p_event='provider_started'then
  if j.external_started_at is null or j.provider_started_at is not null or j.credit_state not in('reserved','not_required')then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
  update site_admin_pilot.site_generation_journals set provider_started_at=v_now,provider_deadline_at=v_now+interval '10 minutes',version=version+1,updated_at=v_now where id=j.id returning * into j;
 elsif p_event='credit_observed'then
  credit=p_payload->>'state';
  if coalesce(credit,'')not in('not_required','reserved','committed','rolled_back','refunded','unknown')or coalesce(p_payload->>'proofHash','')!~'^[a-f0-9]{64}$'
   or j.external_started_at is null or length(coalesce(p_payload->>'reference',''))>200 or j.credit_reference is not null and j.credit_reference is distinct from p_payload->>'reference'
   then raise exception 'SITE_GENERATION_JOURNAL_INVALID_REQUEST';end if;
  if j.credit_state='committed'and credit not in('committed','refunded')or j.credit_state in('rolled_back','refunded')and credit<>j.credit_state then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
  if coalesce(p_payload->>'reason','')!~'^[a-z_]{1,60}$'then raise exception 'SITE_GENERATION_JOURNAL_INVALID_REQUEST';end if;
  update site_admin_pilot.site_generation_journals set credit_state=credit,credit_reference=coalesce(credit_reference,p_payload->>'reference'),credit_receipt_hash=p_payload->>'proofHash',credit_reason=p_payload->>'reason',credit_observed_at=v_now,version=version+1,updated_at=v_now where id=j.id returning * into j;
 elsif p_event='result_saved'then
  serialized=p_payload->>'projectSerialized';v_result_hash=p_payload->>'projectHash';
  if j.status not in('processing','unknown')or j.provider_started_at is null or serialized is null or octet_length(serialized)>500000
   or coalesce(v_result_hash,'')!~'^[a-f0-9]{64}$'or encode(sha256(convert_to(serialized,'UTF8')),'hex')<>v_result_hash then raise exception 'SITE_GENERATION_JOURNAL_INVALID_REQUEST';end if;
  if j.result_hash is not null and(j.result_hash,j.result_serialized)is distinct from(v_result_hash,serialized)then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
  begin if jsonb_typeof(serialized::jsonb)is distinct from'object'then raise exception 'INVALID';end if;exception when others then raise exception 'SITE_GENERATION_JOURNAL_INVALID_REQUEST';end;
  update site_admin_pilot.site_generation_journals set result_serialized=serialized,result_hash=v_result_hash,result=serialized::jsonb,version=version+1,updated_at=v_now where id=j.id returning * into j;
 else
  if j.status='completed'or j.result is not null and p_event='known_failed'or coalesce(p_payload->>'errorCode','')!~'^SITE_[A-Z0-9_]{1,90}$'then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
  if p_event='known_failed'and(j.credit_state not in('not_started','not_required','rolled_back','refunded')or j.provider_started_at is not null and p_payload->'definitiveFailure'is distinct from'true'::jsonb)
   then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
  update site_admin_pilot.site_generation_journals set status=p_event,error_code=p_payload->>'errorCode',version=version+1,updated_at=v_now where id=j.id returning * into j;
 end if;
 return jsonb_build_object('snapshot',site_admin_pilot.site_generation_journal_dto(j),'lease',jsonb_build_object('journalId',j.id,'accountId',j.account_id,'draftKey',j.draft_key,'workerId',j.worker_id,'fence',j.fence,'version',j.version,'attempt',j.attempt));
end;$$;
create function site_admin_pilot.site_generation_journal_complete(p_account_id uuid,p_actor_id uuid,p_draft_key uuid,p_input_hash text,p_expected_version integer)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare j site_admin_pilot.site_generation_journals%rowtype;d jsonb;failure text;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 perform 1 from public.inrcy_accounts where id=p_account_id for update;
 if not exists(select 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id and role in('owner','admin','member'))then raise exception 'SITE_GENERATION_JOURNAL_ACCESS_DENIED';end if;
 select * into j from site_admin_pilot.site_generation_journals where account_id=p_account_id and draft_key=p_draft_key for update;
 if not found or j.input_hash is distinct from p_input_hash then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 if j.status='completed'then return site_admin_pilot.site_generation_journal_dto(j);end if;
 if j.version is distinct from p_expected_version or j.result is null or j.status not in('processing','unknown')then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 if j.credit_receipt_hash is null or not(j.credit_state in('committed','not_required')or j.credit_state='rolled_back'and j.credit_reason='reservation_expired')then raise exception 'SITE_GENERATION_JOURNAL_CREDIT_UNSETTLED';end if;
 begin
  d=site_admin_pilot.site_creation_draft_save(j.account_id,p_actor_id,j.draft_key,j.prepare_key,0,j.result_serialized,j.result_hash,null,j.publication_key,j.publication_expected_version);
 exception when raise_exception then
  get stacked diagnostics failure=MESSAGE_TEXT;
  if failure not in('SITE_DRAFT_ACCESS_DENIED','SITE_DRAFT_CONFLICT')then raise;end if;
  update site_admin_pilot.site_generation_journals set status='unknown',error_code=failure,version=version+1,updated_at=clock_timestamp()where id=j.id returning * into j;
  return site_admin_pilot.site_generation_journal_dto(j);
 end;
 update site_admin_pilot.site_generation_journals set status='completed',draft_id=(d->>'id')::uuid,error_code=null,version=version+1,completed_at=clock_timestamp(),updated_at=clock_timestamp()where id=j.id returning * into j;
 return site_admin_pilot.site_generation_journal_dto(j);
end;$$;
create function site_admin_pilot.site_generation_journal_read(p_account_id uuid,p_actor_id uuid,p_draft_key uuid default null)returns jsonb language plpgsql stable security invoker set search_path=''as $$
declare j site_admin_pilot.site_generation_journals%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 if not exists(select 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id and role in('owner','admin','member'))then raise exception 'SITE_GENERATION_JOURNAL_ACCESS_DENIED';end if;
 select * into j from site_admin_pilot.site_generation_journals where account_id=p_account_id and(p_draft_key is null or draft_key=p_draft_key)order by created_at desc,id desc limit 1;
 if not found then return null;end if;return site_admin_pilot.site_generation_journal_dto(j)||jsonb_build_object('reconcileAllowed',j.result is not null and j.draft_id is null and(j.status='unknown'or j.lease_expires_at<=statement_timestamp())and coalesce(j.error_code,'')<>'SITE_DRAFT_CONFLICT'and site_admin_pilot.site_sql_pool_demand_eligible(j.account_id,p_actor_id),'abandonAllowed',j.result is null and j.external_started_at is not null and j.status in('processing','unknown')and j.lease_expires_at<=statement_timestamp()and coalesce(j.provider_deadline_at,j.lease_expires_at)<=statement_timestamp()and site_admin_pilot.site_sql_pool_demand_eligible(j.account_id,p_actor_id));
end;$$;
-- Conservation-only peek for the already admitted server worker. Browser APIs
-- never accept or return worker/fence. This survives later membership revocation.
create function site_admin_pilot.site_generation_journal_peek(p_account_id uuid,p_draft_key uuid,p_worker_id uuid,p_fence bigint)returns jsonb language plpgsql stable security invoker set search_path=''as $$
declare j site_admin_pilot.site_generation_journals%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 select * into j from site_admin_pilot.site_generation_journals where account_id=p_account_id and draft_key=p_draft_key and worker_id=p_worker_id and fence=p_fence;
 if not found then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 return jsonb_build_object('snapshot',site_admin_pilot.site_generation_journal_dto(j),'lease',jsonb_build_object('journalId',j.id,'accountId',j.account_id,'draftKey',j.draft_key,'workerId',j.worker_id,'fence',j.fence,'version',j.version,'attempt',j.attempt));
end;$$;
create function site_admin_pilot.site_generation_journal_resolve(p_account_id uuid,p_actor_id uuid,p_draft_key uuid,p_expected_version integer,p_abandon boolean,p_credit_proof jsonb)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare j site_admin_pilot.site_generation_journals%rowtype;credit text;v_now timestamptz=clock_timestamp();
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 perform 1 from public.inrcy_accounts where id=p_account_id for update;
 if not site_admin_pilot.site_sql_pool_demand_eligible(p_account_id,p_actor_id)then raise exception 'SITE_GENERATION_JOURNAL_ACCESS_DENIED';end if;
 select * into j from site_admin_pilot.site_generation_journals where account_id=p_account_id and draft_key=p_draft_key for update;
 if not found or j.version is distinct from p_expected_version then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 if j.status='completed'then return site_admin_pilot.site_generation_journal_dto(j);end if;
 if j.result is not null then return site_admin_pilot.site_generation_journal_complete(p_account_id,p_actor_id,p_draft_key,j.input_hash,j.version);end if;
 credit=p_credit_proof->>'state';
 if not coalesce(p_abandon,false)or j.error_code is distinct from'SITE_GENERATION_JOURNAL_ABANDONING'or j.lease_expires_at>v_now or coalesce(j.provider_deadline_at,j.lease_expires_at)>v_now
  or coalesce(credit,'')not in('not_required','rolled_back','refunded')or coalesce(p_credit_proof->>'proofHash','')!~'^[a-f0-9]{64}$'
  or(j.credit_state,j.credit_reference,j.credit_receipt_hash,j.credit_reason)is distinct from(credit,p_credit_proof->>'reference',p_credit_proof->>'proofHash',p_credit_proof->>'reason')then raise exception 'SITE_GENERATION_JOURNAL_CONFLICT';end if;
 update site_admin_pilot.site_generation_journals set status='known_failed',credit_state=credit,credit_receipt_hash=p_credit_proof->>'proofHash',credit_observed_at=v_now,
  error_code='SITE_GENERATION_JOURNAL_ABANDONED',fence=fence+1,version=version+1,updated_at=v_now where id=j.id returning * into j;
 return site_admin_pilot.site_generation_journal_dto(j);
end;$$;
revoke all on function site_admin_pilot.site_generation_journal_guard(),site_admin_pilot.site_generation_journal_dto(site_admin_pilot.site_generation_journals),site_admin_pilot.site_generation_journal_begin(uuid,uuid,jsonb,text,uuid,integer),site_admin_pilot.site_generation_journal_step(uuid,uuid,uuid,bigint,integer,text,jsonb),site_admin_pilot.site_generation_journal_complete(uuid,uuid,uuid,text,integer),site_admin_pilot.site_generation_journal_read(uuid,uuid,uuid),site_admin_pilot.site_generation_journal_resolve(uuid,uuid,uuid,integer,boolean,jsonb)from public,anon,authenticated;
revoke all on function site_admin_pilot.site_generation_journal_peek(uuid,uuid,uuid,bigint)from public,anon,authenticated;
revoke all on function site_admin_pilot.site_generation_journal_abandon_claim(uuid,uuid,uuid,integer)from public,anon,authenticated;
grant execute on function site_admin_pilot.site_generation_journal_abandon_claim(uuid,uuid,uuid,integer)to service_role;
grant execute on function site_admin_pilot.site_generation_journal_peek(uuid,uuid,uuid,bigint)to service_role;
grant execute on function site_admin_pilot.site_generation_journal_guard(),site_admin_pilot.site_generation_journal_dto(site_admin_pilot.site_generation_journals),site_admin_pilot.site_generation_journal_begin(uuid,uuid,jsonb,text,uuid,integer),site_admin_pilot.site_generation_journal_step(uuid,uuid,uuid,bigint,integer,text,jsonb),site_admin_pilot.site_generation_journal_complete(uuid,uuid,uuid,text,integer),site_admin_pilot.site_generation_journal_read(uuid,uuid,uuid),site_admin_pilot.site_generation_journal_resolve(uuid,uuid,uuid,integer,boolean,jsonb)to service_role;
comment on table site_admin_pilot.site_generation_journals is 'Private, fenced AI execution/result journal. No RPC allocates, publishes, charges Redis or calls a provider. Staging preserves an admitted result independently from browser abort or later plan expiry; completed is atomic with an inert draft copy.';


-- SOURCE 20261209095712_site_global_stock_fifty_ten.sql; SHA256 6f1e37c94e3dbd0e0b8ad5202202b64fb7fd420725ade16d7d855f0e545656bb
-- Global reserve policy: fifty ready/free targets, ten free safety threshold.
-- Does not provision infrastructure, qualify legacy entries, grant paid access,
-- release unknown operations or delete any installation. The existing capacity,
-- lease/fence, publication and native proof guards remain authoritative.
alter table site_admin_pilot.site_sql_pool_policy add column minimum_free_ready integer not null default 10;
alter table site_admin_pilot.site_sql_pool_policy alter column target_free_slots set default 50;
update site_admin_pilot.site_sql_pool_policy set target_free_slots=greatest(target_free_slots,50),global_max_parallel=least(global_max_parallel,2),version=version+1,updated_at=clock_timestamp();
alter table site_admin_pilot.site_sql_pool_policy drop constraint site_sql_pool_policy_target_free_slots_check;
alter table site_admin_pilot.site_sql_pool_policy add constraint site_sql_pool_policy_target_free_slots_check check(target_free_slots between 50 and 1000);
alter table site_admin_pilot.site_sql_pool_policy add constraint site_sql_pool_policy_minimum_free_ready_check check(minimum_free_ready between 10 and target_free_slots);
alter table site_admin_pilot.site_sql_pool_policy drop constraint site_sql_pool_policy_global_max_parallel_check;
alter table site_admin_pilot.site_sql_pool_policy add constraint site_sql_pool_policy_global_max_parallel_check check(global_max_parallel between 1 and 2);
alter table site_admin_pilot.site_sql_authorities alter column max_parallel set default 1;
-- Any larger existing per-authority allowance needs its explicit, matching,
-- freshly observed runtime budget review. No worker lease is discarded.
update site_admin_pilot.site_sql_authorities a set max_parallel=1,version=version+1
 where a.max_parallel>1 and not(site_admin_pilot.site_sql_pool_runtime_fresh(a.id)and exists(
  select 1 from site_admin_pilot.site_sql_pool_runtime_policy_events e where e.authority_id=a.id and e.configuration @> jsonb_build_object(
   'maxParallel',a.max_parallel,'memoryLimitBytes',a.memory_limit_bytes,'memoryHeadroomBytes',a.memory_headroom_bytes,'workerMemoryBudgetBytes',a.worker_memory_budget_bytes,
   'connectionLimit',a.connection_limit,'connectionHeadroom',a.connection_headroom,'workerConnectionBudget',a.worker_connection_budget)));
drop function site_admin_pilot.site_sql_pool_set_policy(integer,integer,integer);
create function site_admin_pilot.site_sql_pool_set_policy(p_expected_version integer,p_target_free_slots integer,p_global_max_parallel integer,p_minimum_free_ready integer default 10)returns jsonb language plpgsql security invoker set search_path=''as $$
declare p site_admin_pilot.site_sql_pool_policy%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 select * into p from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 if not found or p.version is distinct from p_expected_version then raise exception 'SITE_SQL_CONFLICT';end if;
 if p_target_free_slots is null or p_target_free_slots not between 50 and 1000 or p_minimum_free_ready is null or p_minimum_free_ready not between 10 and p_target_free_slots
  or p_global_max_parallel is null or p_global_max_parallel not between 1 and 2 then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 update site_admin_pilot.site_sql_pool_policy set target_free_slots=p_target_free_slots,minimum_free_ready=p_minimum_free_ready,global_max_parallel=p_global_max_parallel,version=version+1,updated_at=clock_timestamp()where id=1 returning * into p;
 return jsonb_build_object('version',p.version,'targetFreeSlots',p.target_free_slots,'minimumFreeReady',p.minimum_free_ready,'globalMaxParallel',p.global_max_parallel);
end;$$;
create or replace function site_admin_pilot.site_sql_pool_ensure(p_authority_id uuid,p_request_id uuid) returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare p site_admin_pilot.site_sql_pool_policy%rowtype;a site_admin_pilot.site_sql_authorities%rowtype;previous jsonb;free_count integer;inflight integer;waiting_count integer;
 desired integer;candidate uuid;sid uuid;queued jsonb='[]'::jsonb;result jsonb;blocked boolean=false;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if p_request_id is null then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 select * into p from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 if not exists(select 1 from site_admin_pilot.site_sql_authorities where id=p_authority_id) then raise exception 'SITE_SQL_AUTHORITY_REQUIRED';end if;
 select r.result into previous from site_admin_pilot.site_sql_pool_refills r where r.authority_id=p_authority_id and r.request_id=p_request_id;
 if found then return previous;end if;
 -- One policy row serializes budgets across every WCD and every hosting.
 perform 1 from site_admin_pilot.site_sql_authorities order by id for update;
 perform 1 from site_admin_pilot.site_sql_hosting_resources order by hosting_key for update;
 select count(*) into free_count from site_admin_pilot.site_sql_pool_slots s where site_admin_pilot.site_sql_pool_common_eligible(s.pool_id,true)
  and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.pool_id=s.pool_id and x.status in('reserved','assigned'));
 select count(*) into inflight from site_admin_pilot.site_sql_pool_slots s where s.phase in('queued','provisioning','verifying','reconciling') and site_admin_pilot.site_sql_pool_can_supply(s.authority_id);
 select count(distinct d.account_id) into waiting_count from site_admin_pilot.site_sql_pool_demands d where d.status='waiting'
  and site_admin_pilot.site_sql_pool_demand_eligible(d.account_id,d.actor_id)
  and not exists(select 1 from site_admin_pilot.site_wordpress_connections c where c.account_id=d.account_id)
  and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.account_id=d.account_id and x.status in('reserved','assigned'));
 desired=greatest(0,p.target_free_slots+waiting_count-free_count-inflight);
 for i in 1..p.max_enqueue_per_pass loop
  -- Balance only the real global deficit. Recovery never creates stock merely to equalize WCD counts.
  if desired=0 then exit;end if;
  select aa.id into candidate from site_admin_pilot.site_sql_authorities aa where site_admin_pilot.site_sql_pool_capacity(aa.id,1)
   order by (select count(*) from site_admin_pilot.site_sql_pool_slots s where s.authority_id=aa.id and (
    s.phase in('queued','provisioning','verifying','reconciling') or site_admin_pilot.site_sql_pool_common_eligible(s.pool_id,true)
    and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.pool_id=s.pool_id and x.status in('reserved','assigned')))),aa.resource_key,aa.id limit 1;
  if candidate is null then blocked=true;exit;end if;
  select * into a from site_admin_pilot.site_sql_authorities where id=candidate;
  sid=gen_random_uuid();
  if exists(select 1 from site_admin_pilot.site_sql_pool_slots where authority_id=a.id and database_user='inrcy_s_'||substr(replace(sid::text,'-',''),1,8))then raise exception 'SITE_SQL_NAMESPACE_COLLISION';end if;
  insert into site_admin_pilot.site_sql_pool_slots(id,authority_id,prefix,schema_name,database_user,sql_credential_policy_version,budget_bytes,table_budget)
   values(sid,a.id,'inrcy_pool_'||substr(replace(sid::text,'-',''),1,10)||'_','inrcy_site_'||substr(replace(sid::text,'-',''),1,10),'inrcy_s_'||substr(replace(sid::text,'-',''),1,8),2,a.slot_budget_bytes,a.slot_table_budget);
  queued=queued||jsonb_build_array(sid);desired=greatest(0,desired-1);
 end loop;
 result=jsonb_build_object('authorityId',p_authority_id,'requestId',p_request_id,'readyFree',free_count,'inFlight',inflight,
  'targetFreeSlots',p.target_free_slots,'minimumFreeReady',p.minimum_free_ready,'waiting',waiting_count,'queuedSlotIds',queued,'capacityBlocked',blocked or desired>0,
  'capacityFresh',exists(select 1 from site_admin_pilot.site_sql_authorities aa where site_admin_pilot.site_sql_pool_capacity(aa.id,0)),'global',true);
 insert into site_admin_pilot.site_sql_pool_refills(authority_id,request_id,result)values(p_authority_id,p_request_id,result);return result;
end;$$;
alter function site_admin_pilot.site_sql_pool_status()rename to site_sql_pool_before_fifty_status;
create function site_admin_pilot.site_sql_pool_status()returns jsonb language sql stable security invoker set search_path=''as $$
 select jsonb_set(s,'{global}',s->'global'||jsonb_build_object('minimumFreeReady',p.minimum_free_ready))
 from(select site_admin_pilot.site_sql_pool_before_fifty_status()s)snapshot cross join site_admin_pilot.site_sql_pool_policy p where p.id=1;
$$;
revoke all on function site_admin_pilot.site_sql_pool_set_policy(integer,integer,integer,integer),site_admin_pilot.site_sql_pool_ensure(uuid,uuid),site_admin_pilot.site_sql_pool_status()from public,anon,authenticated;
grant execute on function site_admin_pilot.site_sql_pool_set_policy(integer,integer,integer,integer),site_admin_pilot.site_sql_pool_ensure(uuid,uuid),site_admin_pilot.site_sql_pool_status()to service_role;
comment on table site_admin_pilot.site_sql_pool_policy is 'Global ready/free reserve target default50; safety threshold minimum10 is an alert floor, not inaccessible stock. Allocation continues for eligible demands. Shared worker maximum2; authority default1 unless an explicit attested budget allows more. No infrastructure purchase.';
comment on column site_admin_pilot.site_sql_pool_policy.minimum_free_ready is 'Safety alert threshold. This does not withhold free sites from eligible projects; refill aims at target_free_slots plus durable eligible backlog.';


-- SOURCE 20261209101205_site_nonblocking_reserve_refill.sql; SHA256 99850a2b9b0d2e9789697fe90d2049d2ee7893dde5f90d41b9d6ef0f2bd0fc80
-- Short contention is deferred, never a lost project or a cached busy result.
-- No timeouts are increased. No provider/WordPress operation runs in these RPCs.
create or replace function site_admin_pilot.site_sql_pool_ensure(p_authority_id uuid,p_request_id uuid) returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare p site_admin_pilot.site_sql_pool_policy%rowtype;a site_admin_pilot.site_sql_authorities%rowtype;previous jsonb;free_count integer;inflight integer;waiting_count integer;
 desired integer;candidate uuid;sid uuid;queued jsonb='[]'::jsonb;result jsonb;blocked boolean=false;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if p_request_id is null then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 if not exists(select 1 from site_admin_pilot.site_sql_authorities where id=p_authority_id) then raise exception 'SITE_SQL_AUTHORITY_REQUIRED';end if;
 select * into p from site_admin_pilot.site_sql_pool_policy where id=1 for update nowait;
 select r.result into previous from site_admin_pilot.site_sql_pool_refills r where r.authority_id=p_authority_id and r.request_id=p_request_id;
 if found then return previous;end if;
 -- One policy row serializes budgets across every WCD and every hosting.
 perform 1 from site_admin_pilot.site_sql_authorities order by id for update;
 perform 1 from site_admin_pilot.site_sql_hosting_resources order by hosting_key for update;
 select count(*) into free_count from site_admin_pilot.site_sql_pool_slots s where site_admin_pilot.site_sql_pool_common_eligible(s.pool_id,true)
  and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.pool_id=s.pool_id and x.status in('reserved','assigned'));
 select count(*) into inflight from site_admin_pilot.site_sql_pool_slots s where s.phase in('queued','provisioning','verifying','reconciling') and site_admin_pilot.site_sql_pool_can_supply(s.authority_id);
 select count(distinct d.account_id) into waiting_count from site_admin_pilot.site_sql_pool_demands d where d.status='waiting'
  and site_admin_pilot.site_sql_pool_demand_eligible(d.account_id,d.actor_id)
  and not exists(select 1 from site_admin_pilot.site_wordpress_connections c where c.account_id=d.account_id)
  and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.account_id=d.account_id and x.status in('reserved','assigned'));
 desired=greatest(0,p.target_free_slots+waiting_count-free_count-inflight);
 for i in 1..p.max_enqueue_per_pass loop
  -- Balance only the real global deficit. Recovery never creates stock merely to equalize WCD counts.
  if desired=0 then exit;end if;
  select aa.id into candidate from site_admin_pilot.site_sql_authorities aa where site_admin_pilot.site_sql_pool_capacity(aa.id,1)
   order by (select count(*) from site_admin_pilot.site_sql_pool_slots s where s.authority_id=aa.id and (
    s.phase in('queued','provisioning','verifying','reconciling') or site_admin_pilot.site_sql_pool_common_eligible(s.pool_id,true)
    and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.pool_id=s.pool_id and x.status in('reserved','assigned')))),aa.resource_key,aa.id limit 1;
  if candidate is null then blocked=true;exit;end if;
  select * into a from site_admin_pilot.site_sql_authorities where id=candidate;
  sid=gen_random_uuid();
  if exists(select 1 from site_admin_pilot.site_sql_pool_slots where authority_id=a.id and database_user='inrcy_s_'||substr(replace(sid::text,'-',''),1,8))then raise exception 'SITE_SQL_NAMESPACE_COLLISION';end if;
  insert into site_admin_pilot.site_sql_pool_slots(id,authority_id,prefix,schema_name,database_user,sql_credential_policy_version,budget_bytes,table_budget)
   values(sid,a.id,'inrcy_pool_'||substr(replace(sid::text,'-',''),1,10)||'_','inrcy_site_'||substr(replace(sid::text,'-',''),1,10),'inrcy_s_'||substr(replace(sid::text,'-',''),1,8),2,a.slot_budget_bytes,a.slot_table_budget);
  queued=queued||jsonb_build_array(sid);desired=greatest(0,desired-1);
 end loop;
 result=jsonb_build_object('authorityId',p_authority_id,'requestId',p_request_id,'readyFree',free_count,'inFlight',inflight,
  'targetFreeSlots',p.target_free_slots,'minimumFreeReady',p.minimum_free_ready,'waiting',waiting_count,'queuedSlotIds',queued,'capacityBlocked',blocked or desired>0,
  'capacityFresh',exists(select 1 from site_admin_pilot.site_sql_authorities aa where site_admin_pilot.site_sql_pool_capacity(aa.id,0)),'global',true);
 insert into site_admin_pilot.site_sql_pool_refills(authority_id,request_id,result)values(p_authority_id,p_request_id,result);return result;
exception when lock_not_available then
 -- This block rolls back every partial SQL write. A deferred attempt is never
 -- cached; retrying the same request ID can later perform the real calculation.
 return jsonb_build_object('authorityId',p_authority_id,'requestId',p_request_id,'status','deferred','reason','control_plane_busy','queuedSlotIds','[]'::jsonb);
end;$$;
create or replace function site_admin_pilot.site_sql_pool_request_internal(p_account_id uuid,p_actor_id uuid,p_idempotency_key uuid,p_request_hash text,p_project_hash text,p_project_serialized text default null,p_publication_idempotency_key uuid default null,p_publication_expected_version integer default null) returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare d site_admin_pilot.site_sql_pool_demands%rowtype;aid uuid;sid uuid;project_value jsonb;expected_version integer;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 perform 1 from public.inrcy_accounts where id=p_account_id for update;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 perform 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id for key share;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 if p_idempotency_key is null or coalesce(p_request_hash,'')!~'^[a-f0-9]{64}$' or coalesce(p_project_hash,'')!~'^[a-f0-9]{64}$'then raise exception 'SITE_POOL_INVALID_REQUEST';end if;
 if p_publication_expected_version<0 or p_publication_expected_version is not null and p_publication_idempotency_key is null then raise exception 'SITE_POOL_INVALID_REQUEST';end if;
 if p_project_serialized is not null then
  if octet_length(p_project_serialized)>500000 or pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p_project_serialized,'UTF8')),'hex')<>p_project_hash then raise exception 'SITE_POOL_INVALID_REQUEST';end if;
  begin project_value=p_project_serialized::jsonb;exception when others then raise exception 'SITE_POOL_INVALID_REQUEST';end;
  if jsonb_typeof(project_value) is distinct from 'object' then raise exception 'SITE_POOL_INVALID_REQUEST';end if;
 elsif p_publication_idempotency_key is not null then raise exception 'SITE_POOL_INVALID_REQUEST';end if;
 select * into d from site_admin_pilot.site_sql_pool_demands where account_id=p_account_id and idempotency_key=p_idempotency_key for update;
 if found then
  if d.request_hash<>p_request_hash or d.project_hash<>p_project_hash
   or d.project_serialized is not null and p_project_serialized is not null and d.project_serialized<>p_project_serialized
   or d.publication_idempotency_key is not null and p_publication_idempotency_key is not null and d.publication_idempotency_key<>p_publication_idempotency_key
   or d.publication_expected_version is not null and p_publication_expected_version is not null and d.publication_expected_version<>p_publication_expected_version then raise exception 'SITE_POOL_CONFLICT';end if;
  expected_version=d.publication_expected_version;
  if d.publication_idempotency_key is null and p_publication_idempotency_key is not null then
   expected_version=p_publication_expected_version;
   if expected_version is null then
    if exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments where account_id=p_account_id and status='assigned')then raise exception 'SITE_POOL_INVALID_REQUEST';end if;expected_version=0;
   end if;
  end if;
  if d.project_serialized is null and p_project_serialized is not null or d.publication_idempotency_key is null and p_publication_idempotency_key is not null then
   update site_admin_pilot.site_sql_pool_demands set project_serialized=coalesce(project_serialized,p_project_serialized),project=coalesce(project,project_value),
    publication_idempotency_key=coalesce(publication_idempotency_key,p_publication_idempotency_key),
    publication_expected_version=expected_version,
    publication_intent_hash=case when publication_idempotency_key is null and p_publication_idempotency_key is not null then site_admin_pilot.site_sql_pool_publication_intent_hash(idempotency_key,project_hash,p_publication_idempotency_key,expected_version)else publication_intent_hash end,
    publish_requested_at=case when publication_idempotency_key is null and p_publication_idempotency_key is not null then clock_timestamp()else publish_requested_at end,
    updated_at=clock_timestamp() where id=d.id returning * into d;
  end if;
 else
  select id into sid from site_admin_pilot.site_wordpress_pool_assignments where account_id=p_account_id and status='assigned';
  if p_publication_idempotency_key is not null then
   expected_version=p_publication_expected_version;if expected_version is null then if sid is not null then raise exception 'SITE_POOL_INVALID_REQUEST';end if;expected_version=0;end if;
  end if;
  insert into site_admin_pilot.site_sql_pool_demands(account_id,actor_id,idempotency_key,reservation_key,request_hash,project_hash,status,assignment_id,project_serialized,project,publication_idempotency_key,publish_requested_at,publication_expected_version,publication_intent_hash)
   values(p_account_id,p_actor_id,p_idempotency_key,p_idempotency_key,p_request_hash,p_project_hash,case when sid is null then 'waiting'else 'reserved'end,sid,p_project_serialized,project_value,p_publication_idempotency_key,case when p_publication_idempotency_key is not null then clock_timestamp()end,expected_version,site_admin_pilot.site_sql_pool_publication_intent_hash(p_idempotency_key,p_project_hash,p_publication_idempotency_key,expected_version))returning * into d;
 end if;
 if d.status='waiting' and site_admin_pilot.site_sql_pool_demand_eligible(p_account_id,p_actor_id)then
  -- The snapshot above is durable even if this optional allocation cannot enter.
  -- Acquiring NOWAIT after the account lock cannot wait in reverse lock order.
  begin
   perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update nowait;
  begin
   select id into sid from site_admin_pilot.site_wordpress_pool_assignments where account_id=p_account_id and status='assigned';
   if sid is null then sid=site_admin_pilot.site_wordpress_pool_reserve(p_account_id,p_actor_id,d.reservation_key,p_request_hash);end if;
   update site_admin_pilot.site_sql_pool_demands set status='reserved',assignment_id=sid,updated_at=clock_timestamp() where id=d.id returning * into d;
  exception when raise_exception then if sqlerrm<>'SITE_POOL_UNAVAILABLE' then raise;end if;end;
  exception when lock_not_available then
   -- The allocation subtransaction is rolled back; the snapshot is outside it.
   select * into d from site_admin_pilot.site_sql_pool_demands where id=d.id;
  end;
 end if;
 return jsonb_build_object('id',d.id,'status',d.status,'projectHash',d.project_hash,'assignmentId',d.assignment_id,'project',d.project,'idempotencyKey',d.idempotency_key,'publicationKey',d.publication_idempotency_key,'publicationExpectedVersion',d.publication_expected_version);
end;$$;
create or replace function site_admin_pilot.site_sql_pool_request(p_account_id uuid,p_actor_id uuid,p_idempotency_key uuid,p_request_hash text,p_project_hash text,p_project_serialized text default null,p_publication_idempotency_key uuid default null,p_publication_expected_version integer default null)returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 perform 1 from public.inrcy_accounts where id=p_account_id for update;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 perform 1 from public.inrcy_account_members where account_id=p_account_id and auth_user_id=p_actor_id for key share;if not found then raise exception 'SITE_POOL_CONFLICT';end if;
 if p_publication_idempotency_key is not null and exists(
  select 1 from site_admin_pilot.site_sql_pool_demands d where d.account_id=p_account_id and d.idempotency_key<>p_idempotency_key and d.publication_idempotency_key is not null
   and not exists(select 1 from site_admin_pilot.site_sql_pool_publication_jobs j where j.demand_id=d.id and j.status='completed')
 )then raise exception 'SITE_POOL_CONFLICT';end if;
 return site_admin_pilot.site_sql_pool_request_internal(p_account_id,p_actor_id,p_idempotency_key,p_request_hash,p_project_hash,p_project_serialized,p_publication_idempotency_key,p_publication_expected_version);
end;$$;
-- The assignment/demand rows themselves are durable refill signals. The cron
-- ALWAYS recalculates global target+backlog; it never relies on a lossy flag.
-- Do not run a large stock calculation while holding an interactive account.
create or replace function site_admin_pilot.site_sql_pool_refill_on_reservation()returns trigger language plpgsql security invoker set search_path=''as $$
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid); return new;end;$$;
-- CREATE OR REPLACE preserves the existing service-only function grants.
comment on function site_admin_pilot.site_sql_pool_ensure(uuid,uuid)is 'Global calculation under NOWAIT policy mutex. Contention returns deferred without counts or persisted refill cache; same request ID can retry. Partial SQL changes roll back before a deferred response.';
comment on function site_admin_pilot.site_sql_pool_request(uuid,uuid,uuid,text,text,text,uuid,integer)is 'Account-scoped durable intent first; optional allocation takes policy NOWAIT. Exact hashes, immutable publication keys/version and single active intent remain enforced. Refill is periodic from durable demands/assignments, outside this account lock.';


-- SOURCE 20261209123700_site_shared_ssl_safety.sql; SHA256 7b666a8446f155307dd5ac452a3c36ade7b24699208afe6e6d0784b40df50471
-- STAGING ONLY. No HTTP, cron, paid resource, authority or certificate is created.
-- A local rate window is not the CA/provider's remaining issuance balance.
create table site_admin_pilot.site_ssl_domains(
 registered_domain text primary key check(registered_domain ~ '^[a-z0-9][a-z0-9.-]+$'),
 local_attempt_limit integer not null default 50 check(local_attempt_limit between 1 and 50),
 local_window_seconds integer not null default 604800 check(local_window_seconds>=604800),
 min_interval_seconds integer not null default 60 check(min_interval_seconds>=60),
 serial_wire_limit integer not null default 1 check(serial_wire_limit=1),
 dispatch_lease_seconds integer not null default 45 check(dispatch_lease_seconds between 10 and 45),
 certificate_max_age_seconds integer not null default 3600 check(certificate_max_age_seconds between 60 and 3600),
 minimum_validity_seconds integer not null default 604800 check(minimum_validity_seconds>=604800),
 next_dispatch_at timestamptz,active_effect_id uuid references site_admin_pilot.site_native_gateway_effects(id),
 active_permit_id uuid,active_permit_expires_at timestamptz,
 check((active_permit_id is null)=(active_permit_expires_at is null))
);
insert into site_admin_pilot.site_ssl_domains(registered_domain)values('inrcy.fr');
create table site_admin_pilot.site_ssl_effects(
 effect_id uuid primary key references site_admin_pilot.site_native_gateway_effects(id)on delete restrict,
 authority_id uuid not null references site_admin_pilot.site_sql_authorities(id),slot_id uuid not null references site_admin_pilot.site_sql_pool_slots(id),
 registered_domain text not null references site_admin_pilot.site_ssl_domains(registered_domain),hostname text not null,
 technical_url text not null,action text not null check(action in('sslcreate','regenerate')),
 generation integer not null default 1 check(generation>0),created_at timestamptz not null default clock_timestamp()
);
create table site_admin_pilot.site_ssl_attempts(
 effect_id uuid not null references site_admin_pilot.site_ssl_effects(effect_id),generation integer not null check(generation>0),
 state text not null default 'not_dispatched'check(state in('not_dispatched','dispatching','accepted','unknown','completed','known_rejected')),
 permit_id uuid unique,permit_expires_at timestamptz,not_before timestamptz,last_dispatch_at timestamptz,
 http_status integer check(http_status between 100 and 599),safe_reason text,safe_failure jsonb,failure_at timestamptz,
 result jsonb,task_id bigint check(task_id between 1 and 9007199254740991),read_proof jsonb,
 created_at timestamptz not null default clock_timestamp(),updated_at timestamptz not null default clock_timestamp(),
 primary key(effect_id,generation),check(result is null or octet_length(result::text)<=1048576),
 check(safe_failure is null or octet_length(safe_failure::text)<=8192),check(read_proof is null or octet_length(read_proof::text)<=8192)
);
create table site_admin_pilot.site_ssl_dispatches(
 permit_id uuid primary key,effect_id uuid not null,generation integer not null,
 registered_domain text not null references site_admin_pilot.site_ssl_domains(registered_domain),
 marked_at timestamptz not null default clock_timestamp(),mutation_dispatched boolean,
 resolution text,proof_hash text check(proof_hash ~ '^[a-f0-9]{64}$'),
 foreign key(effect_id,generation)references site_admin_pilot.site_ssl_attempts(effect_id,generation)
);
create index site_ssl_dispatch_window on site_admin_pilot.site_ssl_dispatches(registered_domain,marked_at);
create index site_ssl_hostname_unresolved on site_admin_pilot.site_ssl_effects(registered_domain,hostname);
alter table site_admin_pilot.site_sql_pool_slots add column next_attempt_at timestamptz;
create index site_sql_pool_ssl_retry on site_admin_pilot.site_sql_pool_slots(next_attempt_at)where phase='reconciling';
create table site_admin_pilot.site_ssl_certificates(
 pool_id uuid primary key references site_admin_pilot.site_wordpress_pool(id)on delete restrict,technical_url text not null,
 observed_at timestamptz not null,valid_until timestamptz,tls_verified boolean not null,
 certificate_sha256 text check(certificate_sha256 ~ '^[a-f0-9]{64}$'),proof_hash text not null check(proof_hash ~ '^[a-f0-9]{64}$'),
 check(not tls_verified or valid_until is not null and certificate_sha256 is not null)
);
do $$declare t text;begin
 foreach t in array array['site_ssl_domains','site_ssl_effects','site_ssl_attempts','site_ssl_dispatches','site_ssl_certificates']loop
  execute 'alter table site_admin_pilot.'||quote_ident(t)||' enable row level security';
  execute 'revoke all on site_admin_pilot.'||quote_ident(t)||' from public,anon,authenticated,service_role';
  execute 'grant select,insert,update on site_admin_pilot.'||quote_ident(t)||' to service_role';
 end loop;
end;$$;
create function site_admin_pilot.site_ssl_scope_guard()returns trigger language plpgsql security invoker set search_path=''as $$
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if tg_table_name='site_ssl_effects'then
 if(new.effect_id,new.authority_id,new.slot_id,new.registered_domain,new.hostname,new.technical_url,new.action,new.created_at)
  is distinct from(old.effect_id,old.authority_id,old.slot_id,old.registered_domain,old.hostname,old.technical_url,old.action,old.created_at)
 then raise exception 'SITE_SQL_SSL_SCOPE_CONFLICT';end if;
 elsif tg_table_name='site_ssl_certificates'then
 if(new.pool_id,new.technical_url)is distinct from(old.pool_id,old.technical_url)then raise exception 'SITE_SQL_SSL_SCOPE_CONFLICT';end if;
 end if;
 return new;
end;$$;
create trigger site_ssl_effect_scope_immutable before update on site_admin_pilot.site_ssl_effects for each row execute function site_admin_pilot.site_ssl_scope_guard();
create trigger site_ssl_certificate_scope_immutable before update on site_admin_pilot.site_ssl_certificates for each row execute function site_admin_pilot.site_ssl_scope_guard();
-- Scope lock order: global policy -> slot -> domain -> SSL/native effect.
create function site_admin_pilot.site_ssl_assert_scope(p_authority_id uuid,p_effect_id uuid,p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer,p_action text)returns jsonb language plpgsql security invoker set search_path=''as $$
declare s site_admin_pilot.site_sql_pool_slots%rowtype;a site_admin_pilot.site_sql_authorities%rowtype;h site_admin_pilot.site_sql_hosting_resources%rowtype;e site_admin_pilot.site_native_gateway_effects%rowtype;url text;host text;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 perform site_admin_pilot.site_native_gateway_assert_lease(p_authority_id,p_slot_id,p_epoch,p_fence,p_expected_version,false);
 select * into s from site_admin_pilot.site_sql_pool_slots where id=p_slot_id;
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id;
 select * into h from site_admin_pilot.site_sql_hosting_resources where hosting_key=a.hosting_key;
 url=s.placement->>'technicalUrl';host='s-'||replace(s.id::text,'-','')||'.'||h.technical_domain;
 if p_action not in('sslcreate','regenerate')or s.kind<>'provision_blank'or h.state<>'verified'
  or url is distinct from 'https://'||host||'/'or s.placement->>'hostingKey'is distinct from h.hosting_key
  or not exists(select 1 from site_admin_pilot.site_ssl_domains where registered_domain=h.technical_domain)
 then raise exception 'SITE_SQL_SSL_SCOPE_REJECTED';end if;
 select * into e from site_admin_pilot.site_native_gateway_effects where id=p_effect_id;
 if not found or e.authority_id<>a.id or e.slot_id is distinct from s.id or e.operation<>'ovh'
  or e.effect_key is distinct from s.operation_id::text||':ovh:'||p_action then raise exception 'SITE_SQL_SSL_SCOPE_REJECTED';end if;
 return jsonb_build_object('registeredDomain',h.technical_domain,'hostname',host,'technicalUrl',url);
end;$$;
create function site_admin_pilot.site_ssl_admission_dto(p_head site_admin_pilot.site_ssl_effects,p_attempt site_admin_pilot.site_ssl_attempts,p_state text,p_reason text default null,p_not_before timestamptz default null)returns jsonb language sql stable security invoker set search_path=''as $$
 select jsonb_build_object('state',p_state,'generation',p_head.generation,
  'permitId',case when p_state='admitted'then p_attempt.permit_id else null end,
  'permitExpiresAt',case when p_state='admitted'then p_attempt.permit_expires_at else null end,
  'notBefore',coalesce(p_not_before,p_attempt.not_before),'reason',p_reason,'result',p_attempt.result,
  'taskId',p_attempt.task_id,'attemptState',p_attempt.state);
$$;
create function site_admin_pilot.site_ssl_expire_wire(p_domain text)returns void language plpgsql security invoker set search_path=''as $$
declare d site_admin_pilot.site_ssl_domains%rowtype;a site_admin_pilot.site_ssl_attempts%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 select * into d from site_admin_pilot.site_ssl_domains where registered_domain=p_domain for update;
 if d.active_permit_id is not null and d.active_permit_expires_at<=clock_timestamp()then
  select * into a from site_admin_pilot.site_ssl_attempts where permit_id=d.active_permit_id for update;
  if a.state='dispatching'then
   update site_admin_pilot.site_ssl_attempts set state='unknown',safe_reason='SSL_WIRE_OUTCOME_UNKNOWN',updated_at=clock_timestamp()where effect_id=a.effect_id and generation=a.generation;
   update site_admin_pilot.site_native_gateway_effects set state='unknown',result=null where id=a.effect_id and state='processing';
  end if;
  update site_admin_pilot.site_ssl_domains set active_effect_id=null,active_permit_id=null,active_permit_expires_at=null where registered_domain=d.registered_domain and active_permit_id=d.active_permit_id;
 end if;
end;$$;
create function site_admin_pilot.site_ssl_finish(p_authority_id uuid,p_effect_id uuid,p_permit_id uuid,p_outcome text,p_result jsonb,p_safe_failure jsonb default null)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare h site_admin_pilot.site_ssl_effects%rowtype;a site_admin_pilot.site_ssl_attempts%rowtype;d site_admin_pilot.site_ssl_domains%rowtype;w site_admin_pilot.site_ssl_dispatches%rowtype;
 retry_at timestamptz;http integer;reason text;task bigint;ack_id bigint;kind text;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if p_outcome not in('accepted','unknown','not_dispatched','known_rejected')or p_permit_id is null or octet_length(p_result::text)>1048576 then raise exception 'SITE_SQL_SSL_INVALID_REQUEST';end if;
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into h from site_admin_pilot.site_ssl_effects where effect_id=p_effect_id;
 if not found or h.authority_id<>p_authority_id then raise exception 'SITE_SQL_SSL_SCOPE_REJECTED';end if;
 perform 1 from site_admin_pilot.site_sql_pool_slots where id=h.slot_id for update;
 select * into d from site_admin_pilot.site_ssl_domains where registered_domain=h.registered_domain for update;
 perform 1 from site_admin_pilot.site_ssl_effects where effect_id=h.effect_id for update;
 select * into a from site_admin_pilot.site_ssl_attempts where permit_id=p_permit_id for update;
 if not found or a.effect_id<>h.effect_id or a.generation<>h.generation then raise exception 'SITE_SQL_SSL_PERMIT_CONFLICT';end if;
 select * into w from site_admin_pilot.site_ssl_dispatches where permit_id=p_permit_id for update;
 if p_safe_failure is not null then
  if jsonb_typeof(p_safe_failure)is distinct from'object'or octet_length(p_safe_failure::text)>8192
   or coalesce(p_safe_failure->>'reason','')!~'^[A-Z_]{3,100}$'then raise exception 'SITE_SQL_SSL_INVALID_REQUEST';end if;
  begin retry_at=(p_safe_failure->>'retryNotBefore')::timestamptz;http=(p_safe_failure->>'httpStatus')::integer;exception when others then raise exception 'SITE_SQL_SSL_INVALID_REQUEST';end;
  if http is not null and http not between 100 and 599 then raise exception 'SITE_SQL_SSL_INVALID_REQUEST';end if;
  reason=p_safe_failure->>'reason';
 end if;
 retry_at=greatest(d.next_dispatch_at,retry_at,clock_timestamp()+make_interval(secs=>d.min_interval_seconds));
 if a.state in('accepted','completed')then
  if p_outcome<>'accepted'or a.result is distinct from coalesce(p_result,'null'::jsonb)then raise exception 'SITE_SQL_SSL_OUTCOME_CONFLICT';end if;
  return site_admin_pilot.site_ssl_admission_dto(h,a,'completed');
 end if;
 if p_outcome='not_dispatched'then
  if p_safe_failure->'mutationDispatched'is distinct from'false'::jsonb or coalesce(p_safe_failure->>'proofHash','')!~'^[a-f0-9]{64}$'
   or w.mutation_dispatched is true or a.state='known_rejected' then raise exception 'SITE_SQL_SSL_NOT_DISPATCHED_UNPROVED';end if;
  update site_admin_pilot.site_ssl_dispatches set mutation_dispatched=false,resolution='not_dispatched',proof_hash=p_safe_failure->>'proofHash'where permit_id=p_permit_id;
  update site_admin_pilot.site_native_gateway_effects set state='processing',result=null where id=h.effect_id and state<>'completed';
  kind='not_dispatched';
 elsif p_outcome='known_rejected'then
  if w.permit_id is null or http is distinct from 429 or p_safe_failure->>'providerOrigin'is distinct from'https://api.eu.ovhcloud.com/1.0'
   or p_safe_failure->'providerErrorEnvelopeVerified'is distinct from'true'::jsonb or p_safe_failure->'acceptanceReceiptAbsent'is distinct from'true'::jsonb
   or p_safe_failure->'mutationDispatched'is distinct from'true'::jsonb or coalesce(p_safe_failure->>'proofHash','')!~'^[a-f0-9]{64}$'
   or coalesce(p_safe_failure->>'sourceHash','')!~'^[a-f0-9]{64}$'or a.task_id is not null or p_result is not null and p_result<>'null'::jsonb
   then raise exception 'SITE_SQL_SSL_REJECTION_UNPROVED';end if;
  update site_admin_pilot.site_ssl_dispatches set mutation_dispatched=true,resolution='known_rejected',proof_hash=p_safe_failure->>'proofHash'where permit_id=p_permit_id;
  update site_admin_pilot.site_native_gateway_effects set state='unknown',result=null where id=h.effect_id and state<>'completed';
  kind='known_rejected';
 elsif p_outcome='accepted'then
  if w.permit_id is null or a.state='known_rejected'or http is not null and http not between 200 and 299 then raise exception 'SITE_SQL_SSL_ACCEPTANCE_UNPROVED';end if;
  if jsonb_typeof(p_result)='object'then
   if p_result ? 'taskId'then
    if jsonb_typeof(p_result->'taskId')is distinct from'number'or coalesce(p_result->>'taskId','')!~'^[0-9]{1,16}$'then raise exception 'SITE_SQL_SSL_INVALID_TASK';end if;
    task=(p_result->>'taskId')::bigint;
    if task not between 1 and 9007199254740991 then raise exception 'SITE_SQL_SSL_INVALID_TASK';end if;
   end if;
   if p_result ? 'id'then
    if jsonb_typeof(p_result->'id')is distinct from'number'or coalesce(p_result->>'id','')!~'^[0-9]{1,16}$'then raise exception 'SITE_SQL_SSL_INVALID_TASK';end if;
    ack_id=(p_result->>'id')::bigint;
    if ack_id not between 1 and 9007199254740991 or task is not null and task<>ack_id then raise exception 'SITE_SQL_SSL_INVALID_TASK';end if;
    task=ack_id;
   end if;
  end if;
  update site_admin_pilot.site_ssl_dispatches set mutation_dispatched=true,resolution='accepted'where permit_id=p_permit_id;
  update site_admin_pilot.site_native_gateway_effects set state='completed',result=coalesce(p_result,'null'::jsonb),completed_at=clock_timestamp()where id=h.effect_id;
  kind='accepted';
 else
  if w.permit_id is null then raise exception 'SITE_SQL_SSL_DISPATCH_UNPROVED';end if;
  update site_admin_pilot.site_ssl_dispatches set mutation_dispatched=true,resolution='unknown',proof_hash=case when p_safe_failure->>'proofHash'~'^[a-f0-9]{64}$'then p_safe_failure->>'proofHash'else null end where permit_id=p_permit_id;
  update site_admin_pilot.site_native_gateway_effects set state='unknown',result=null where id=h.effect_id and state<>'completed';
  kind='unknown';
 end if;
 update site_admin_pilot.site_ssl_attempts set state=kind,not_before=retry_at,http_status=http,safe_reason=reason,safe_failure=p_safe_failure,failure_at=case when kind='accepted'then failure_at else clock_timestamp()end,
  result=case when kind='accepted'then coalesce(p_result,'null'::jsonb)else null end,task_id=coalesce(task,task_id),updated_at=clock_timestamp()
  where effect_id=a.effect_id and generation=a.generation returning * into a;
 -- A late response can only release the exact permit it originally held.
 update site_admin_pilot.site_ssl_domains set active_effect_id=null,active_permit_id=null,active_permit_expires_at=null,next_dispatch_at=greatest(next_dispatch_at,retry_at)
  where registered_domain=d.registered_domain and active_permit_id=p_permit_id;
 if not found then update site_admin_pilot.site_ssl_domains set next_dispatch_at=greatest(next_dispatch_at,retry_at)where registered_domain=d.registered_domain;end if;
 return site_admin_pilot.site_ssl_admission_dto(h,a,case when kind='accepted'then'completed'when kind='not_dispatched'then'deferred'else'inspect'end,reason,retry_at);
end;$$;
create function site_admin_pilot.site_ssl_reconcile(p_authority_id uuid,p_effect_id uuid,p_slot_id uuid,p_expected_generation integer,p_verified_read jsonb,p_result jsonb default null)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare h site_admin_pilot.site_ssl_effects%rowtype;a site_admin_pilot.site_ssl_attempts%rowtype;d site_admin_pilot.site_ssl_domains%rowtype;s site_admin_pilot.site_sql_pool_slots%rowtype;e site_admin_pilot.site_native_gateway_effects%rowtype;
 observed timestamptz;status text;read_task bigint;done boolean;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into s from site_admin_pilot.site_sql_pool_slots where id=p_slot_id and authority_id=p_authority_id for update;
 if not found then raise exception 'SITE_SQL_SSL_SCOPE_REJECTED';end if;
 select * into h from site_admin_pilot.site_ssl_effects where effect_id=p_effect_id and authority_id=p_authority_id and slot_id=s.id;
 if not found then raise exception 'SITE_SQL_SSL_SCOPE_REJECTED';end if;
 select * into d from site_admin_pilot.site_ssl_domains where registered_domain=h.registered_domain for update;
 perform 1 from site_admin_pilot.site_ssl_effects where effect_id=h.effect_id for update;
 select * into a from site_admin_pilot.site_ssl_attempts where effect_id=h.effect_id and generation=h.generation for update;
 if p_expected_generation is distinct from h.generation then raise exception 'SITE_SQL_SSL_GENERATION_CONFLICT';end if;
 if jsonb_typeof(p_verified_read)is distinct from'object'or p_verified_read->>'technicalUrl'is distinct from h.technical_url
  or h.technical_url is distinct from s.placement->>'technicalUrl'or p_verified_read->>'providerOrigin'is distinct from'https://api.eu.ovhcloud.com/1.0'
  or p_verified_read->>'source'is distinct from'scoped_ovh_read'or coalesce(p_verified_read->>'sourceHash','')!~'^[a-f0-9]{64}$'
  or coalesce(p_verified_read->>'proofHash','')!~'^[a-f0-9]{64}$'or p_verified_read->>'status'not in('created','creating','regenerating','absent','unknown','error')
  or p_verified_read->'taskDone'not in('true'::jsonb,'false'::jsonb)then raise exception 'SITE_SQL_SSL_READ_PROOF_REJECTED';end if;
 begin observed=(p_verified_read->>'observedAt')::timestamptz;read_task=(p_verified_read->>'taskId')::bigint;done=(p_verified_read->>'taskDone')::boolean;exception when others then raise exception 'SITE_SQL_SSL_READ_PROOF_REJECTED';end;
 if not site_admin_pilot.site_sql_pool_observation_current(observed,180)or observed<coalesce(a.last_dispatch_at,h.created_at)or read_task not between 1 and 9007199254740991
  or a.task_id is not null and read_task is not null and read_task<>a.task_id then raise exception 'SITE_SQL_SSL_READ_PROOF_REJECTED';end if;
 status=p_verified_read->>'status';
 if status='error'then
  if a.task_id is null or read_task is distinct from a.task_id then raise exception 'SITE_SQL_SSL_OWNED_TASK_REQUIRED';end if;
  update site_admin_pilot.site_ssl_attempts set state='unknown',safe_reason='SSL_PROVIDER_TASK_FAILED',read_proof=p_verified_read,failure_at=clock_timestamp(),
   not_before=greatest(not_before,d.next_dispatch_at,clock_timestamp()+make_interval(secs=>d.min_interval_seconds)),updated_at=clock_timestamp()
   where effect_id=h.effect_id and generation=h.generation returning *into a;
  update site_admin_pilot.site_ssl_domains set next_dispatch_at=greatest(next_dispatch_at,a.not_before)where registered_domain=d.registered_domain;
  return site_admin_pilot.site_ssl_admission_dto(h,a,'inspect','SSL_PROVIDER_TASK_FAILED');
 end if;
 if status='created'and(h.action='sslcreate'or a.task_id is not null and read_task=a.task_id and done)then
  select * into e from site_admin_pilot.site_native_gateway_effects where id=h.effect_id for update;
  update site_admin_pilot.site_native_gateway_effects set state='completed',result=coalesce(p_result,'null'::jsonb),completed_at=clock_timestamp()where id=h.effect_id and state<>'completed';
  update site_admin_pilot.site_ssl_attempts set state='completed',read_proof=p_verified_read,result=coalesce(result,p_result,'null'::jsonb),updated_at=clock_timestamp()
   where effect_id=h.effect_id and generation=h.generation returning * into a;
  -- A read proving this exact effect complete releases only its own wire permit.
  update site_admin_pilot.site_ssl_domains set active_effect_id=null,active_permit_id=null,active_permit_expires_at=null
   where registered_domain=d.registered_domain and active_effect_id=h.effect_id and active_permit_id=a.permit_id;
  return site_admin_pilot.site_ssl_admission_dto(h,a,'completed');
 end if;
 if a.state='known_rejected'and status='absent'and clock_timestamp()>=a.not_before and observed>=a.not_before then
  update site_admin_pilot.site_ssl_attempts set read_proof=p_verified_read,updated_at=clock_timestamp()where effect_id=h.effect_id and generation=h.generation;
  update site_admin_pilot.site_ssl_effects set generation=generation+1 where effect_id=h.effect_id returning * into h;
  insert into site_admin_pilot.site_ssl_attempts(effect_id,generation,not_before,read_proof)values(h.effect_id,h.generation,greatest(a.not_before,d.next_dispatch_at),p_verified_read)returning * into a;
  update site_admin_pilot.site_native_gateway_effects set state='processing',result=null where id=h.effect_id and state='unknown';
  return site_admin_pilot.site_ssl_admission_dto(h,a,'deferred','SSL_KNOWN_REJECTION_RETRY');
 end if;
 if status in('creating','regenerating')and read_task is not null then
  update site_admin_pilot.site_ssl_attempts set task_id=coalesce(task_id,read_task),read_proof=p_verified_read,updated_at=clock_timestamp()where effect_id=h.effect_id and generation=h.generation returning * into a;
 else update site_admin_pilot.site_ssl_attempts set read_proof=p_verified_read,updated_at=clock_timestamp()where effect_id=h.effect_id and generation=h.generation returning * into a;end if;
 return site_admin_pilot.site_ssl_admission_dto(h,a,'inspect',case when status='absent'then'SSL_ABSENCE_NOT_NO_EFFECT'when h.action='regenerate'and status='created'then'SSL_OWNED_TASK_REQUIRED'else'SSL_PROVIDER_PENDING'end);
end;$$;
create function site_admin_pilot.site_ssl_current_effect(p_authority_id uuid,p_slot_id uuid)returns jsonb language plpgsql stable security invoker set search_path=''as $$
declare h site_admin_pilot.site_ssl_effects%rowtype;a site_admin_pilot.site_ssl_attempts%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 select x.*into h from site_admin_pilot.site_ssl_effects x join site_admin_pilot.site_ssl_attempts y on y.effect_id=x.effect_id and y.generation=x.generation
  where x.authority_id=p_authority_id and x.slot_id=p_slot_id order by case y.state when'unknown'then 0 when'known_rejected'then 1 when'dispatching'then 2 when'accepted'then 3 when'not_dispatched'then 4 else 5 end,x.created_at desc limit 1;
 if not found then return null;end if;
 select *into a from site_admin_pilot.site_ssl_attempts where effect_id=h.effect_id and generation=h.generation;
 return site_admin_pilot.site_ssl_admission_dto(h,a,case when a.state in('accepted','completed')then'completed'when a.state='not_dispatched'then'deferred'else'inspect'end,a.safe_reason)||jsonb_build_object('effectId',h.effect_id,'action',h.action);
end;$$;
create function site_admin_pilot.site_ssl_task_owned(p_authority_id uuid,p_slot_id uuid,p_task_id bigint)returns boolean language sql stable security invoker set search_path=''as $$
 select p_task_id between 1 and 9007199254740991 and exists(select 1 from site_admin_pilot.site_ssl_effects h join site_admin_pilot.site_ssl_attempts a on a.effect_id=h.effect_id where h.authority_id=p_authority_id and h.slot_id=p_slot_id and a.task_id=p_task_id);
$$;
create function site_admin_pilot.site_ssl_defer_slot(p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer,p_not_before timestamptz,p_reason text)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare s site_admin_pilot.site_sql_pool_slots%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 s=site_admin_pilot.site_sql_pool_assert_lease(p_slot_id,p_epoch,p_fence,p_expected_version);
 if s.phase not in('provisioning','verifying','reconciling')or p_not_before is null or p_not_before<=clock_timestamp()or p_not_before>clock_timestamp()+interval '366 days'
  or coalesce(p_reason,'')!~'^SSL_[A-Z_]{3,80}$'then raise exception 'SITE_SQL_SSL_DEFER_REJECTED';end if;
 update site_admin_pilot.site_sql_pool_slots set next_attempt_at=greatest(next_attempt_at,p_not_before),phase='reconciling',lease_expires_at=clock_timestamp()-interval '1 millisecond',
  version=version+1,last_error_code=p_reason,updated_at=clock_timestamp()where id=s.id returning *into s;
 return jsonb_build_object('slotId',s.id,'version',s.version,'phase',s.phase,'notBefore',s.next_attempt_at);
end;$$;
create function site_admin_pilot.site_ssl_record_certificate(p_pool_id uuid,p_technical_url text,p_observed_at timestamptz,p_valid_until timestamptz,p_tls_verified boolean,p_certificate_sha256 text,p_proof_hash text)returns jsonb language plpgsql security invoker set search_path=''as $$
declare u site_admin_pilot.site_wordpress_pool%rowtype;c site_admin_pilot.site_ssl_certificates%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select *into u from site_admin_pilot.site_wordpress_pool where id=p_pool_id for update;
 if not found or p_technical_url is distinct from u.technical_url or not site_admin_pilot.site_sql_pool_observation_current(p_observed_at,300)
  or p_tls_verified is null or coalesce(p_proof_hash,'')!~'^[a-f0-9]{64}$'or p_certificate_sha256 is not null and p_certificate_sha256!~'^[a-f0-9]{64}$'
  or p_tls_verified and(p_valid_until is null or p_valid_until<=p_observed_at or p_certificate_sha256 is null)then raise exception 'SITE_SQL_SSL_CERTIFICATE_REJECTED';end if;
 select *into c from site_admin_pilot.site_ssl_certificates where pool_id=u.id for update;
 if found and(c.technical_url<>p_technical_url or p_observed_at<c.observed_at or p_observed_at=c.observed_at and(c.valid_until,c.tls_verified,c.certificate_sha256,c.proof_hash)is distinct from(p_valid_until,p_tls_verified,p_certificate_sha256,p_proof_hash))then raise exception 'SITE_SQL_SSL_CERTIFICATE_CONFLICT';end if;
 insert into site_admin_pilot.site_ssl_certificates(pool_id,technical_url,observed_at,valid_until,tls_verified,certificate_sha256,proof_hash)
  values(u.id,p_technical_url,p_observed_at,p_valid_until,p_tls_verified,p_certificate_sha256,p_proof_hash)
  on conflict(pool_id)do update set observed_at=excluded.observed_at,valid_until=excluded.valid_until,tls_verified=excluded.tls_verified,certificate_sha256=excluded.certificate_sha256,proof_hash=excluded.proof_hash;
 return jsonb_build_object('poolId',u.id,'technicalUrl',p_technical_url,'observedAt',p_observed_at,'validUntil',p_valid_until,'tlsVerified',p_tls_verified);
end;$$;
create function site_admin_pilot.site_ssl_certificate_current(p_pool_id uuid)returns boolean language sql stable security invoker set search_path=''as $$
 select coalesce((select c.tls_verified and c.technical_url=u.technical_url and c.certificate_sha256 is not null
  and c.observed_at<=statement_timestamp()+interval '5 seconds'and c.observed_at>statement_timestamp()-make_interval(secs=>d.certificate_max_age_seconds)
  and c.valid_until>=statement_timestamp()+make_interval(secs=>d.minimum_validity_seconds)
  from site_admin_pilot.site_ssl_certificates c join site_admin_pilot.site_wordpress_pool u on u.id=c.pool_id cross join site_admin_pilot.site_ssl_domains d where c.pool_id=p_pool_id and d.registered_domain='inrcy.fr'),false);
$$;
create function site_admin_pilot.site_ssl_certificate_due(p_limit integer default 20)returns jsonb language sql stable security invoker set search_path=''as $$
 select coalesce(jsonb_agg(jsonb_build_object('poolId',x.id,'technicalUrl',x.technical_url)order by x.priority,x.observed_at nulls first,x.id),'[]'::jsonb)
 from(select u.id,u.technical_url,c.observed_at,case when not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments a where a.pool_id=u.id and a.status in('reserved','assigned'))then 0 else 1 end priority
  from site_admin_pilot.site_wordpress_pool u left join site_admin_pilot.site_ssl_certificates c on c.pool_id=u.id
  where u.qualification_status='ready'and not site_admin_pilot.site_ssl_certificate_current(u.id)order by priority,c.observed_at nulls first,u.id limit greatest(1,least(20,coalesce(p_limit,20))))x;
$$;
-- Preserve the OID of the central predicate so existing compiled callers gain
-- the SSL guard too, rather than retaining a renamed pre-SSL function binding.
do $$declare definition text;begin
 definition=pg_get_functiondef('site_admin_pilot.site_sql_pool_common_eligible(uuid,boolean)'::regprocedure);
 definition=replace(definition,'FUNCTION site_admin_pilot.site_sql_pool_common_eligible(','FUNCTION site_admin_pilot.site_ssl_before_common_eligible(');
 if position('FUNCTION site_admin_pilot.site_ssl_before_common_eligible('in definition)=0 then raise exception 'SITE_SQL_SSL_MIGRATION_BOUNDARY';end if;
 execute definition;
end;$$;
create or replace function site_admin_pilot.site_sql_pool_common_eligible(p_pool_id uuid,p_fresh_capacity boolean default true)returns boolean language sql stable security invoker set search_path=''as $$
 select site_admin_pilot.site_ssl_before_common_eligible(p_pool_id,p_fresh_capacity)and site_admin_pilot.site_ssl_certificate_current(p_pool_id);
$$;
-- Generic finish cannot bypass the SSL dispatch/reconcile protocol.
alter function site_admin_pilot.site_native_gateway_finish(uuid,uuid,text,jsonb)rename to site_ssl_before_gateway_finish;
create function site_admin_pilot.site_native_gateway_finish(p_authority_id uuid,p_effect_id uuid,p_state text,p_result jsonb)returns boolean language plpgsql security invoker set search_path=''as $$
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if exists(select 1 from site_admin_pilot.site_native_gateway_effects e where e.id=p_effect_id and e.authority_id=p_authority_id and(e.effect_key~':ovh:(sslcreate|regenerate)$'or exists(select 1 from site_admin_pilot.site_ssl_effects h where h.effect_id=e.id)))then raise exception 'SITE_SQL_SSL_PROTOCOL_REQUIRED';end if;
 return site_admin_pilot.site_ssl_before_gateway_finish(p_authority_id,p_effect_id,p_state,p_result);
end;$$;
create function site_admin_pilot.site_ssl_admit(p_authority_id uuid,p_effect_id uuid,p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer,p_action text)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare scope jsonb;d site_admin_pilot.site_ssl_domains%rowtype;h site_admin_pilot.site_ssl_effects%rowtype;a site_admin_pilot.site_ssl_attempts%rowtype;e site_admin_pilot.site_native_gateway_effects%rowtype;n integer;next_time timestamptz;permit uuid;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 scope=site_admin_pilot.site_ssl_assert_scope(p_authority_id,p_effect_id,p_slot_id,p_epoch,p_fence,p_expected_version,p_action);
 select * into d from site_admin_pilot.site_ssl_domains where registered_domain=scope->>'registeredDomain'for update;
 perform site_admin_pilot.site_ssl_expire_wire(d.registered_domain);
 select * into d from site_admin_pilot.site_ssl_domains where registered_domain=d.registered_domain;
 select * into h from site_admin_pilot.site_ssl_effects where effect_id=p_effect_id for update;
 if not found then raise exception 'SITE_SQL_SSL_TRACKING_REQUIRED';end if;
 if(h.authority_id,h.slot_id,h.action,h.hostname)is distinct from(p_authority_id,p_slot_id,p_action,scope->>'hostname')then raise exception 'SITE_SQL_SSL_SCOPE_CONFLICT';end if;
 select * into a from site_admin_pilot.site_ssl_attempts where effect_id=h.effect_id and generation=h.generation for update;
 select * into e from site_admin_pilot.site_native_gateway_effects where id=h.effect_id for update;
 if a.state in('accepted','completed')then return site_admin_pilot.site_ssl_admission_dto(h,a,'completed');end if;
 if a.state in('unknown','known_rejected','dispatching')then return site_admin_pilot.site_ssl_admission_dto(h,a,'inspect',coalesce(a.safe_reason,'SSL_OUTCOME_INSPECTION_REQUIRED'));end if;
 if e.state='completed'then
  update site_admin_pilot.site_ssl_attempts set state='accepted',result=e.result,updated_at=clock_timestamp()where effect_id=h.effect_id and generation=h.generation returning * into a;
  return site_admin_pilot.site_ssl_admission_dto(h,a,'completed');
 end if;
 if e.state='unknown'then return site_admin_pilot.site_ssl_admission_dto(h,a,'inspect','SSL_LEGACY_OUTCOME_UNKNOWN');end if;
 if exists(select 1 from site_admin_pilot.site_ssl_effects other join site_admin_pilot.site_ssl_attempts x on x.effect_id=other.effect_id and x.generation=other.generation
  where other.registered_domain=h.registered_domain and other.hostname=h.hostname and other.effect_id<>h.effect_id and x.state in('dispatching','accepted','unknown','known_rejected'))then
  return site_admin_pilot.site_ssl_admission_dto(h,a,'deferred','SSL_HOSTNAME_UNRESOLVED',clock_timestamp()+interval '1 minute');
 end if;
 if not site_admin_pilot.site_sql_pool_can_supply(p_authority_id)then return site_admin_pilot.site_ssl_admission_dto(h,a,'deferred','SSL_CAPACITY_DEFERRED',clock_timestamp()+interval '1 minute');end if;
 if d.active_permit_id is not null then
  if d.active_effect_id=h.effect_id and d.active_permit_id=a.permit_id and a.permit_expires_at>clock_timestamp()then return site_admin_pilot.site_ssl_admission_dto(h,a,'admitted');end if;
  return site_admin_pilot.site_ssl_admission_dto(h,a,'deferred','SSL_WIRE_BUSY',d.active_permit_expires_at);
 end if;
 next_time=greatest(d.next_dispatch_at,a.not_before);
 select count(*)into n from site_admin_pilot.site_ssl_dispatches where registered_domain=d.registered_domain and marked_at>clock_timestamp()-make_interval(secs=>d.local_window_seconds);
 if n>=d.local_attempt_limit then
  select min(marked_at)+make_interval(secs=>d.local_window_seconds)into next_time from site_admin_pilot.site_ssl_dispatches where registered_domain=d.registered_domain and marked_at>clock_timestamp()-make_interval(secs=>d.local_window_seconds);
  return site_admin_pilot.site_ssl_admission_dto(h,a,'deferred','SSL_LOCAL_WINDOW_FULL',next_time);
 end if;
 if next_time>clock_timestamp()then return site_admin_pilot.site_ssl_admission_dto(h,a,'deferred','SSL_DOMAIN_COOLDOWN',next_time);end if;
 permit=gen_random_uuid();
 update site_admin_pilot.site_ssl_attempts set permit_id=permit,permit_expires_at=clock_timestamp()+make_interval(secs=>d.dispatch_lease_seconds),updated_at=clock_timestamp()where effect_id=h.effect_id and generation=h.generation returning * into a;
 update site_admin_pilot.site_ssl_domains set active_effect_id=h.effect_id,active_permit_id=permit,active_permit_expires_at=a.permit_expires_at where registered_domain=d.registered_domain;
 return site_admin_pilot.site_ssl_admission_dto(h,a,'admitted');
end;$$;
-- Stable native effect and SSL tracking are committed atomically, BEFORE the
-- caller can send HTTP. An old untracked effect cannot be presumed unsent.
create function site_admin_pilot.site_ssl_begin(p_authority_id uuid,p_request_id text,p_request_hash text,p_effect_key text,p_payload_hash text,p_operation text,p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer,p_action text)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare claim jsonb;scope jsonb;h site_admin_pilot.site_ssl_effects%rowtype;s site_admin_pilot.site_sql_pool_slots%rowtype;a site_admin_pilot.site_sql_authorities%rowtype;hosting site_admin_pilot.site_sql_hosting_resources%rowtype;host text;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 perform site_admin_pilot.site_native_gateway_assert_lease(p_authority_id,p_slot_id,p_epoch,p_fence,p_expected_version,false);
 if p_operation is distinct from'ovh'or p_action not in('sslcreate','regenerate')then raise exception 'SITE_SQL_SSL_SCOPE_REJECTED';end if;
 select *into s from site_admin_pilot.site_sql_pool_slots where id=p_slot_id;
 select *into a from site_admin_pilot.site_sql_authorities where id=p_authority_id;
 select *into hosting from site_admin_pilot.site_sql_hosting_resources where hosting_key=a.hosting_key;
 host='s-'||replace(s.id::text,'-','')||'.'||hosting.technical_domain;
 if s.kind<>'provision_blank'or hosting.state<>'verified'or s.placement->>'technicalUrl'is distinct from'https://'||host||'/'
  or s.placement->>'hostingKey'is distinct from hosting.hosting_key or p_effect_key is distinct from s.operation_id::text||':ovh:'||p_action then raise exception 'SITE_SQL_SSL_SCOPE_REJECTED';end if;
 -- Lock the shared domain BEFORE the native effect, matching every SSL RPC.
 perform 1 from site_admin_pilot.site_ssl_domains where registered_domain=hosting.technical_domain for update;
 if not found then raise exception 'SITE_SQL_SSL_SCOPE_REJECTED';end if;
 claim=site_admin_pilot.site_native_gateway_begin(p_authority_id,p_request_id,p_request_hash,p_effect_key,p_payload_hash,p_operation,p_slot_id);
 scope=site_admin_pilot.site_ssl_assert_scope(p_authority_id,(claim->>'id')::uuid,p_slot_id,p_epoch,p_fence,p_expected_version,p_action);
 if(claim->>'claimed')::boolean then
  insert into site_admin_pilot.site_ssl_effects(effect_id,authority_id,slot_id,registered_domain,hostname,technical_url,action)
   values((claim->>'id')::uuid,p_authority_id,p_slot_id,scope->>'registeredDomain',scope->>'hostname',scope->>'technicalUrl',p_action)returning *into h;
  insert into site_admin_pilot.site_ssl_attempts(effect_id,generation)values(h.effect_id,1);
 else select *into h from site_admin_pilot.site_ssl_effects where effect_id=(claim->>'id')::uuid;end if;
 return claim||jsonb_build_object('tracked',h.effect_id is not null);
end;$$;
do $$declare definition text;begin
 definition=pg_get_functiondef('site_admin_pilot.site_sql_pool_status()'::regprocedure);
 definition=replace(definition,'FUNCTION site_admin_pilot.site_sql_pool_status(','FUNCTION site_admin_pilot.site_ssl_before_pool_status(');
 if position('FUNCTION site_admin_pilot.site_ssl_before_pool_status('in definition)=0 then raise exception 'SITE_SQL_SSL_MIGRATION_BOUNDARY';end if;
 execute definition;
end;$$;
-- This only rejects malformed envelopes. It is NOT AES-GCM authentication;
-- authenticated decryption and known crypto-failure quarantine stay backend-only.
create function site_admin_pilot.site_ssl_credential_envelope_possible(p_encrypted text)returns boolean language plpgsql immutable security invoker set search_path=''as $$
begin
 if p_encrypted is null or length(p_encrypted)not between 40 and 16384 or length(p_encrypted)%4<>0 or p_encrypted!~'^[A-Za-z0-9+/]+={0,2}$'then return false;end if;
 return octet_length(decode(p_encrypted,'base64'))>28;
exception when others then return false;
end;$$;
create function site_admin_pilot.site_ssl_certificate_pending(p_pool_id uuid)returns boolean language sql stable security invoker set search_path=''as $$
 select coalesce((select site_admin_pilot.site_ssl_before_common_eligible(u.id,true)
  and site_admin_pilot.site_ssl_credential_envelope_possible(u.credential_enc)
  and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments a where a.pool_id=u.id and a.status in('reserved','assigned'))
  and not exists(select 1 from site_admin_pilot.site_sql_pool_quarantines q where q.pool_id=u.id)
  and(c.pool_id is null or c.observed_at<=statement_timestamp()+interval '5 seconds'
    and(c.valid_until is null or c.valid_until>=statement_timestamp()+make_interval(secs=>d.minimum_validity_seconds))
    and c.observed_at<=statement_timestamp()-make_interval(secs=>d.certificate_max_age_seconds))
  from site_admin_pilot.site_wordpress_pool u left join site_admin_pilot.site_ssl_certificates c on c.pool_id=u.id cross join site_admin_pilot.site_ssl_domains d
  where u.id=p_pool_id and d.registered_domain='inrcy.fr'),false);
$$;
create function site_admin_pilot.site_ssl_pending_summary()returns jsonb language sql stable security invoker set search_path=''as $$
 select jsonb_build_object('certificatePending',count(*),'certificatePendingOldestAt',min(coalesce(c.observed_at,u.qualified_at,u.created_at)),
 'certificatePendingOldestAgeSeconds',case when count(*)=0 then null else greatest(0,floor(extract(epoch from statement_timestamp()-min(coalesce(c.observed_at,u.qualified_at,u.created_at)))))end)
 from site_admin_pilot.site_wordpress_pool u left join site_admin_pilot.site_ssl_certificates c on c.pool_id=u.id where site_admin_pilot.site_ssl_certificate_pending(u.id);
$$;
create function site_admin_pilot.site_ssl_certificate_summary(p_registered_domain text default null)returns jsonb language sql stable security invoker set search_path=''as $$
 select jsonb_build_object(
 'unknownCertificates',count(*)filter(where c.pool_id is null or c.observed_at<=statement_timestamp()-make_interval(secs=>d.certificate_max_age_seconds)or c.observed_at>statement_timestamp()+interval '5 seconds'),
 'ineligibleCertificates',count(*)filter(where not site_admin_pilot.site_ssl_certificate_current(u.id)),
 'expiryWarnings',count(*)filter(where c.valid_until>statement_timestamp()and c.valid_until<=statement_timestamp()+interval '14 days'),
 'expiredCertificates',count(*)filter(where c.valid_until<=statement_timestamp()),
 'failedCertificates',count(*)filter(where not c.tls_verified and c.observed_at>statement_timestamp()-make_interval(secs=>d.certificate_max_age_seconds)and c.observed_at<=statement_timestamp()+interval '5 seconds'))
 from site_admin_pilot.site_wordpress_pool u left join site_admin_pilot.site_ssl_certificates c on c.pool_id=u.id cross join site_admin_pilot.site_ssl_domains d
 where u.qualification_status='ready'and d.registered_domain='inrcy.fr'
 and(p_registered_domain is null or substring(u.technical_url from '^https://([^/:?#]+)')=p_registered_domain
 or right(substring(u.technical_url from '^https://([^/:?#]+)'),length(p_registered_domain)+1)='.'||p_registered_domain);
$$;
create or replace function site_admin_pilot.site_sql_pool_status()returns jsonb language sql stable security invoker set search_path=''as $$
 with snapshot as(select site_admin_pilot.site_ssl_before_pool_status()s)select jsonb_set(s,'{global}',s->'global'||site_admin_pilot.site_ssl_pending_summary())||jsonb_build_object('sslCertificates',site_admin_pilot.site_ssl_certificate_summary(null),'sslDomains',coalesce((select jsonb_agg(
 jsonb_build_object('registeredDomain',d.registered_domain,'providerRemaining',null,'localAttemptLimit',d.local_attempt_limit,'localWindowSeconds',d.local_window_seconds,
 'localAttemptsInWindow',(select count(*)from site_admin_pilot.site_ssl_dispatches w where w.registered_domain=d.registered_domain and w.marked_at>statement_timestamp()-make_interval(secs=>d.local_window_seconds)),
 'nextDispatchAt',d.next_dispatch_at,'activeNetworkPermits',case when d.active_permit_id is not null and d.active_permit_expires_at>statement_timestamp()then 1 else 0 end,
 'unresolvedEffects',(select count(*)from site_admin_pilot.site_ssl_effects h join site_admin_pilot.site_ssl_attempts a on a.effect_id=h.effect_id and a.generation=h.generation where h.registered_domain=d.registered_domain and a.state in('dispatching','unknown','accepted','known_rejected')),
 'unknownEffects',(select count(*)from site_admin_pilot.site_ssl_effects h join site_admin_pilot.site_ssl_attempts a on a.effect_id=h.effect_id and a.generation=h.generation where h.registered_domain=d.registered_domain and(a.state='unknown'or a.state='dispatching'and a.permit_expires_at<=statement_timestamp()))+
 (select count(*)from site_admin_pilot.site_native_gateway_effects e join site_admin_pilot.site_sql_pool_slots s on s.id=e.slot_id join site_admin_pilot.site_sql_authorities au on au.id=s.authority_id join site_admin_pilot.site_sql_hosting_resources ho on ho.hosting_key=au.hosting_key where ho.technical_domain=d.registered_domain and e.effect_key~':ovh:(sslcreate|regenerate)$'and e.state in('unknown','processing')and not exists(select 1 from site_admin_pilot.site_ssl_effects x where x.effect_id=e.id)),
 'knownRejectedEffects',(select count(*)from site_admin_pilot.site_ssl_effects h join site_admin_pilot.site_ssl_attempts a on a.effect_id=h.effect_id and a.generation=h.generation where h.registered_domain=d.registered_domain and a.state='known_rejected'),
 'lastHttpStatus',(select a.http_status from site_admin_pilot.site_ssl_effects h join site_admin_pilot.site_ssl_attempts a on a.effect_id=h.effect_id where h.registered_domain=d.registered_domain and a.http_status is not null order by a.updated_at desc limit 1),
 'lastFailureAt',(select max(a.failure_at)from site_admin_pilot.site_ssl_effects h join site_admin_pilot.site_ssl_attempts a on a.effect_id=h.effect_id where h.registered_domain=d.registered_domain),
 'retryNotBefore',(select max(a.not_before)from site_admin_pilot.site_ssl_effects h join site_admin_pilot.site_ssl_attempts a on a.effect_id=h.effect_id and a.generation=h.generation where h.registered_domain=d.registered_domain and a.state in('unknown','known_rejected','not_dispatched')and a.not_before>statement_timestamp()),
 'minimumValiditySeconds',d.minimum_validity_seconds,'certificateMaxAgeSeconds',d.certificate_max_age_seconds)||site_admin_pilot.site_ssl_certificate_summary(d.registered_domain)
 order by d.registered_domain)from site_admin_pilot.site_ssl_domains d),'[]'::jsonb)) from snapshot;
$$;
create function site_admin_pilot.site_ssl_dispatch(p_authority_id uuid,p_effect_id uuid,p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer,p_action text,p_permit_id uuid)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare scope jsonb;d site_admin_pilot.site_ssl_domains%rowtype;h site_admin_pilot.site_ssl_effects%rowtype;a site_admin_pilot.site_ssl_attempts%rowtype;n integer;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 scope=site_admin_pilot.site_ssl_assert_scope(p_authority_id,p_effect_id,p_slot_id,p_epoch,p_fence,p_expected_version,p_action);
 select * into d from site_admin_pilot.site_ssl_domains where registered_domain=scope->>'registeredDomain'for update;
 select * into h from site_admin_pilot.site_ssl_effects where effect_id=p_effect_id for update;
 select * into a from site_admin_pilot.site_ssl_attempts where effect_id=p_effect_id and generation=h.generation for update;
 if a.state is distinct from'not_dispatched'or p_permit_id is null or a.permit_id is distinct from p_permit_id or a.permit_expires_at<=clock_timestamp()
  or d.active_permit_id is distinct from p_permit_id or d.active_effect_id is distinct from p_effect_id then raise exception 'SITE_SQL_SSL_DISPATCH_REJECTED';end if;
 if d.next_dispatch_at>clock_timestamp()or not site_admin_pilot.site_sql_pool_can_supply(p_authority_id)then
  update site_admin_pilot.site_ssl_attempts set not_before=greatest(d.next_dispatch_at,clock_timestamp()+interval '1 minute')where effect_id=h.effect_id and generation=h.generation returning *into a;
  update site_admin_pilot.site_ssl_domains set active_effect_id=null,active_permit_id=null,active_permit_expires_at=null where registered_domain=d.registered_domain and active_permit_id=p_permit_id;
  return site_admin_pilot.site_ssl_admission_dto(h,a,'deferred','SSL_DISPATCH_DEFERRED')||jsonb_build_object('dispatchMarked',false);
 end if;
 select count(*)into n from site_admin_pilot.site_ssl_dispatches where registered_domain=d.registered_domain and marked_at>clock_timestamp()-make_interval(secs=>d.local_window_seconds);
 if n>=d.local_attempt_limit then
  update site_admin_pilot.site_ssl_attempts set not_before=(select min(marked_at)+make_interval(secs=>d.local_window_seconds)from site_admin_pilot.site_ssl_dispatches where registered_domain=d.registered_domain and marked_at>clock_timestamp()-make_interval(secs=>d.local_window_seconds))
   where effect_id=h.effect_id and generation=h.generation returning *into a;
  update site_admin_pilot.site_ssl_domains set active_effect_id=null,active_permit_id=null,active_permit_expires_at=null where registered_domain=d.registered_domain and active_permit_id=p_permit_id;
  return site_admin_pilot.site_ssl_admission_dto(h,a,'deferred','SSL_LOCAL_WINDOW_FULL')||jsonb_build_object('dispatchMarked',false);
 end if;
 insert into site_admin_pilot.site_ssl_dispatches(permit_id,effect_id,generation,registered_domain)values(p_permit_id,p_effect_id,h.generation,d.registered_domain);
 update site_admin_pilot.site_ssl_attempts set state='dispatching',last_dispatch_at=clock_timestamp(),updated_at=clock_timestamp()where effect_id=a.effect_id and generation=a.generation;
 update site_admin_pilot.site_ssl_domains set next_dispatch_at=greatest(next_dispatch_at,clock_timestamp()+make_interval(secs=>min_interval_seconds))where registered_domain=d.registered_domain;
 return jsonb_build_object('effectId',p_effect_id,'generation',h.generation,'permitId',p_permit_id,'dispatchMarked',true,'providerBalanceKnown',false);
end;$$;
-- Original combined-admission claim; only retry-date selection is added.
create or replace function site_admin_pilot.site_sql_pool_claim(p_authority_id uuid,p_worker_id uuid)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare p site_admin_pilot.site_sql_pool_policy%rowtype;a site_admin_pilot.site_sql_authorities%rowtype;s site_admin_pilot.site_sql_pool_slots%rowtype;c site_admin_pilot.site_sql_pool_claims%rowtype;n integer;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if p_worker_id is null then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 select * into p from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id for update;if not found then raise exception 'SITE_SQL_AUTHORITY_REQUIRED';end if;
 select * into c from site_admin_pilot.site_sql_pool_claims where worker_id=p_worker_id;
 if found then
  select * into s from site_admin_pilot.site_sql_pool_slots where id=c.slot_id;
  if s.authority_id<>a.id or s.epoch<>c.epoch or s.fence<>c.fence or s.phase='blocked'or s.phase<>'ready'and s.lease_expires_at<=clock_timestamp()then raise exception 'SITE_SQL_LEASE_CONFLICT';end if;
  return site_admin_pilot.site_sql_pool_slot_dto(s);
 end if;
 if not site_admin_pilot.site_sql_pool_worker_admission(a.id,1)then return null;end if;
 if not site_admin_pilot.site_sql_pool_capacity(a.id,0)or not site_admin_pilot.site_sql_pool_worker_capacity(a.id,1)then raise exception 'SITE_SQL_CAPACITY_UNAVAILABLE';end if;
 select count(*)into n from site_admin_pilot.site_sql_pool_slots where lease_expires_at>clock_timestamp()and phase in('provisioning','verifying','reconciling');if n>=p.global_max_parallel then return null;end if;
 select count(*)into n from site_admin_pilot.site_sql_pool_slots where authority_id=a.id and lease_expires_at>clock_timestamp()and phase in('provisioning','verifying','reconciling');if n>=a.max_parallel then return null;end if;
 select * into s from site_admin_pilot.site_sql_pool_slots where authority_id=a.id and(phase='queued'or phase in('provisioning','verifying','reconciling')and lease_expires_at<=clock_timestamp())
  and(next_attempt_at is null or next_attempt_at<=clock_timestamp())
  order by case when phase='queued'then 1 else 0 end,created_at,id limit 1 for update skip locked;
 if not found then return null;end if;
 update site_admin_pilot.site_sql_pool_slots set phase=case when s.phase='queued'then'provisioning'else'reconciling'end,epoch=epoch+1,fence=gen_random_uuid(),worker_id=p_worker_id,
  lease_expires_at=clock_timestamp()+interval '2 minutes',version=version+1,updated_at=clock_timestamp()where id=s.id returning * into s;
 insert into site_admin_pilot.site_sql_pool_claims(worker_id,slot_id,epoch,fence)values(p_worker_id,s.id,s.epoch,s.fence);return site_admin_pilot.site_sql_pool_slot_dto(s);
end;$$;
do $$declare f record;begin
 for f in select p.oid::regprocedure name from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='site_admin_pilot'and(p.proname like 'site_ssl_%'or p.proname in('site_sql_pool_common_eligible','site_sql_pool_status','site_sql_pool_claim','site_native_gateway_finish'))loop
  execute 'revoke all on function '||f.name||' from public,anon,authenticated';
  execute 'grant execute on function '||f.name||' to service_role';
 end loop;
end;$$;
-- Same frozen NOWAIT ensure/CAS/fences; only pending-observation deficit credit.
create or replace function site_admin_pilot.site_sql_pool_ensure(p_authority_id uuid,p_request_id uuid) returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare p site_admin_pilot.site_sql_pool_policy%rowtype;a site_admin_pilot.site_sql_authorities%rowtype;previous jsonb;free_count integer;inflight integer;waiting_count integer;
 certificate_pending integer;desired integer;candidate uuid;sid uuid;queued jsonb='[]'::jsonb;result jsonb;blocked boolean=false;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if p_request_id is null then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 if not exists(select 1 from site_admin_pilot.site_sql_authorities where id=p_authority_id) then raise exception 'SITE_SQL_AUTHORITY_REQUIRED';end if;
 select * into p from site_admin_pilot.site_sql_pool_policy where id=1 for update nowait;
 select r.result into previous from site_admin_pilot.site_sql_pool_refills r where r.authority_id=p_authority_id and r.request_id=p_request_id;
 if found then return previous;end if;
 -- One policy row serializes budgets across every WCD and every hosting.
 perform 1 from site_admin_pilot.site_sql_authorities order by id for update;
 perform 1 from site_admin_pilot.site_sql_hosting_resources order by hosting_key for update;
 select count(*) into free_count from site_admin_pilot.site_sql_pool_slots s where site_admin_pilot.site_sql_pool_common_eligible(s.pool_id,true)
  and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.pool_id=s.pool_id and x.status in('reserved','assigned'));
 select count(*) into inflight from site_admin_pilot.site_sql_pool_slots s where s.phase in('queued','provisioning','verifying','reconciling') and site_admin_pilot.site_sql_pool_can_supply(s.authority_id);
 select count(distinct d.account_id) into waiting_count from site_admin_pilot.site_sql_pool_demands d where d.status='waiting'
  and site_admin_pilot.site_sql_pool_demand_eligible(d.account_id,d.actor_id)
  and not exists(select 1 from site_admin_pilot.site_wordpress_connections c where c.account_id=d.account_id)
  and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.account_id=d.account_id and x.status in('reserved','assigned'));
 select count(*)into certificate_pending from site_admin_pilot.site_wordpress_pool u where site_admin_pilot.site_ssl_certificate_pending(u.id);
 desired=greatest(0,p.target_free_slots+waiting_count-free_count-inflight-certificate_pending);
 for i in 1..p.max_enqueue_per_pass loop
  -- Balance only the real global deficit. Recovery never creates stock merely to equalize WCD counts.
  if desired=0 then exit;end if;
  select aa.id into candidate from site_admin_pilot.site_sql_authorities aa where site_admin_pilot.site_sql_pool_capacity(aa.id,1)
   order by (select count(*) from site_admin_pilot.site_sql_pool_slots s where s.authority_id=aa.id and (
    s.phase in('queued','provisioning','verifying','reconciling') or site_admin_pilot.site_sql_pool_common_eligible(s.pool_id,true)
    and not exists(select 1 from site_admin_pilot.site_wordpress_pool_assignments x where x.pool_id=s.pool_id and x.status in('reserved','assigned')))),aa.resource_key,aa.id limit 1;
  if candidate is null then blocked=true;exit;end if;
  select * into a from site_admin_pilot.site_sql_authorities where id=candidate;
  sid=gen_random_uuid();
  if exists(select 1 from site_admin_pilot.site_sql_pool_slots where authority_id=a.id and database_user='inrcy_s_'||substr(replace(sid::text,'-',''),1,8))then raise exception 'SITE_SQL_NAMESPACE_COLLISION';end if;
  insert into site_admin_pilot.site_sql_pool_slots(id,authority_id,prefix,schema_name,database_user,sql_credential_policy_version,budget_bytes,table_budget)
   values(sid,a.id,'inrcy_pool_'||substr(replace(sid::text,'-',''),1,10)||'_','inrcy_site_'||substr(replace(sid::text,'-',''),1,10),'inrcy_s_'||substr(replace(sid::text,'-',''),1,8),2,a.slot_budget_bytes,a.slot_table_budget);
  queued=queued||jsonb_build_array(sid);desired=greatest(0,desired-1);
 end loop;
 result=jsonb_build_object('authorityId',p_authority_id,'requestId',p_request_id,'readyFree',free_count,'inFlight',inflight,
  'certificatePending',certificate_pending,'targetFreeSlots',p.target_free_slots,'minimumFreeReady',p.minimum_free_ready,'waiting',waiting_count,'queuedSlotIds',queued,'capacityBlocked',blocked or desired>0,
  'capacityFresh',exists(select 1 from site_admin_pilot.site_sql_authorities aa where site_admin_pilot.site_sql_pool_capacity(aa.id,0)),'global',true);
 insert into site_admin_pilot.site_sql_pool_refills(authority_id,request_id,result)values(p_authority_id,p_request_id,result);return result;
exception when lock_not_available then
 -- This block rolls back every partial SQL write. A deferred attempt is never
 -- cached; retrying the same request ID can later perform the real calculation.
 return jsonb_build_object('authorityId',p_authority_id,'requestId',p_request_id,'status','deferred','reason','control_plane_busy','queuedSlotIds','[]'::jsonb);
end;$$;
revoke all on function site_admin_pilot.site_ssl_credential_envelope_possible(text),site_admin_pilot.site_ssl_certificate_pending(uuid),site_admin_pilot.site_ssl_pending_summary(),site_admin_pilot.site_sql_pool_ensure(uuid,uuid)from public,anon,authenticated;
grant execute on function site_admin_pilot.site_ssl_credential_envelope_possible(text),site_admin_pilot.site_ssl_certificate_pending(uuid),site_admin_pilot.site_ssl_pending_summary(),site_admin_pilot.site_sql_pool_ensure(uuid,uuid)to service_role;


-- SOURCE 20261209125846_site_hosting_observation_window.sql; SHA256 3eece4140a837b8c3bf2170315a02d16bcd04883092bdc0fba815e1b1f4a13a0
-- Additive hosting-only measurement horizon. Does not change a policy value,
-- observation timestamp, WCD/runtime/health helper or any external resource.
-- Set an explicit hosting horizon (e.g.900) only after reviewing scan duration.
alter table site_admin_pilot.site_sql_hosting_resources drop constraint site_sql_hosting_resources_max_observation_age_seconds_check;
alter table site_admin_pilot.site_sql_hosting_resources add constraint site_sql_hosting_resources_max_observation_age_seconds_check check(max_observation_age_seconds between 30 and 3600);
create function site_admin_pilot.site_sql_pool_hosting_observation_current(p_observed_at timestamptz,p_max_age_seconds integer)returns boolean language sql stable security invoker set search_path=''as $$
 select coalesce(p_max_age_seconds between 30 and 3600
  and p_observed_at>statement_timestamp()-make_interval(secs=>p_max_age_seconds)
  and p_observed_at<=statement_timestamp()+interval '5 seconds',false);
$$;
create or replace function site_admin_pilot.site_sql_pool_record_storage_capacity(p_authority_id uuid,p_expected_version integer,p_authority_fingerprint text,p_managed_bytes bigint,p_server_bytes bigint,p_tables integer,p_observed_at timestamptz,p_proof_hash text,p_tls_verified boolean,p_hosting jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a site_admin_pilot.site_sql_authorities%rowtype;h site_admin_pilot.site_sql_hosting_resources%rowtype;r jsonb;ht timestamptz;hb bigint;hs integer;hm bigint;hn integer;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id for update;
 if not found or a.hosting_key is null or jsonb_typeof(p_hosting) is distinct from 'object'
  or p_hosting->>'hostingKey' is distinct from a.hosting_key
  or coalesce(p_hosting->>'observedBytes','')!~'^[0-9]{1,16}$' or coalesce(p_hosting->>'observedSlots','')!~'^[0-9]{1,8}$'
  or coalesce(p_hosting->>'proofHash','')!~'^[a-f0-9]{64}$'
  then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end if;
 begin ht=(p_hosting->>'observedAt')::timestamptz;hb=(p_hosting->>'observedBytes')::bigint;hs=(p_hosting->>'observedSlots')::integer;
  hm=(p_hosting->>'observedManagedBytes')::bigint;hn=(p_hosting->>'observedManagedSlots')::integer;
 exception when others then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end;
 select * into h from site_admin_pilot.site_sql_hosting_resources where hosting_key=a.hosting_key for update;
 if not found or not site_admin_pilot.site_sql_pool_hosting_observation_current(ht,h.max_observation_age_seconds)
  or h.observed_at is not null and ht<h.observed_at or a.health_observed_at is not null and p_observed_at<a.health_observed_at
  or hm<0 or hm>hb or hn<0 or hn>hs
  then raise exception 'SITE_SQL_OBSERVATION_REJECTED';end if;
 r=site_admin_pilot.site_sql_pool_record_observation(p_authority_id,p_expected_version,p_authority_fingerprint,p_managed_bytes,p_server_bytes,p_tables,p_observed_at,p_proof_hash,p_tls_verified);
 update site_admin_pilot.site_sql_hosting_resources set observed_bytes=hb,observed_slots=hs,observed_managed_bytes=hm,observed_managed_slots=hn,observed_at=ht,observation_proof_hash=p_hosting->>'proofHash',version=version+1 where hosting_key=h.hosting_key;
 update site_admin_pilot.site_sql_authorities set health_state='healthy',health_observed_at=p_observed_at,health_proof_hash=p_proof_hash where id=a.id;
 return r;
end;$$;
create or replace function site_admin_pilot.site_sql_pool_hosting_fresh(p_hosting_key text) returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce((select h.state='verified' and h.observation_proof_hash is not null and h.observed_bytes is not null and h.observed_slots is not null
  and site_admin_pilot.site_sql_pool_hosting_observation_current(h.observed_at,h.max_observation_age_seconds)
  from site_admin_pilot.site_sql_hosting_resources h where h.hosting_key=p_hosting_key),false);
$$;
revoke all on function site_admin_pilot.site_sql_pool_hosting_observation_current(timestamptz,integer)from public,anon,authenticated;
grant execute on function site_admin_pilot.site_sql_pool_hosting_observation_current(timestamptz,integer)to service_role;
comment on function site_admin_pilot.site_sql_pool_hosting_observation_current(timestamptz,integer)is 'Hosting disk observation only: explicit30..3600seconds from actual scan START. No observation restamping. Does not extend SQL/WCD/RAM/connection/health freshness.';


-- Final private eligibility intentionally has no billing upgrade/Founder grants.
CREATE OR REPLACE FUNCTION site_admin_pilot.site_creation_entitlement_is_admin(p_actor_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT p_actor_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid AND EXISTS(SELECT 1 FROM public.profiles p JOIN public.inrcy_account_members m ON m.auth_user_id=p.user_id
 WHERE p.user_id=p_actor_id AND p.role='admin' AND m.account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid AND m.role='owner' AND m.is_default IS TRUE);
$$;
CREATE OR REPLACE FUNCTION site_admin_pilot.site_sql_pool_demand_eligible(p_account_id uuid,p_actor_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT coalesce(p_account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid AND p_actor_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid AND site_admin_pilot.site_creation_entitlement_is_admin(p_actor_id),false);
$$;
-- Defence for direct service-role table writes and account-less claim RPCs.
DO $scope_constraints$ DECLARE c record; BEGIN
 FOR c IN SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='site_admin_pilot' AND udt_name='uuid'
 AND column_name IN('account_id','user_id','actor_id','created_by','requested_by','approved_by','created_by_auth_user_id','updated_by','qualified_by','applied_by') LOOP
 EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I CHECK (%I IS NULL OR %I = %L::uuid)',
 'site_admin_pilot',c.table_name,'admin_scope_'||c.column_name,c.column_name,c.column_name,'636340f6-2017-4b1c-b698-49b3e1c7c482');
 END LOOP;
END;$scope_constraints$;
-- Explicit final ACL hardening: PostgreSQL functions otherwise default PUBLIC EXECUTE.
REVOKE ALL ON ALL TABLES IN SCHEMA site_admin_pilot FROM PUBLIC,anon,authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA site_admin_pilot FROM PUBLIC,anon,authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA site_admin_pilot FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA site_admin_pilot TO service_role;
COMMENT ON SCHEMA site_admin_pilot IS 'Isolated SiteWeb admin pilot for actor/account 636340f6-2017-4b1c-b698-49b3e1c7c482. Public billing, legacy stock and other accounts are not modified.';
COMMIT;
