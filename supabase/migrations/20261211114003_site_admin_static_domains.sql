-- Static sites have their own identity and journal. No WordPress slot, database or credentials are allocated.
begin;
-- Fail before replacing a shared function if another release changed the reviewed baseline.
do $$declare expected record;actual text;
begin
 for expected in select * from (values
  ('site_ssl_network_barrier','5043c559bbfc7af2e746930f426dd631'),
  ('site_ssl_admit','625c2724bcc3c1df8cb18146c6ff4645'),
  ('site_ssl_dispatch','4c22c9a4927e4de34f3f73f7971b9b24'),
  ('site_domain_ssl_admit','68e64b4348f8ee43f171bea4db8df42d'),
  ('site_domain_ssl_dispatch','1cf98db911920fe2d2bff3e7845f6270')) as reviewed(name,source_md5) loop
  select md5(replace(p.prosrc,E'\r\n',E'\n')) into strict actual from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='site_admin_pilot' and p.proname=expected.name;
  if actual is distinct from expected.source_md5 then raise exception 'STATIC_SSL_BASELINE_CHANGED';end if;
 end loop;
end;$$;
create table site_admin_pilot.site_static_domain_launches (
 id uuid primary key default gen_random_uuid(),
 account_id uuid not null references public.inrcy_accounts(id), actor_id uuid not null references auth.users(id),
 site_id uuid not null references site_admin_pilot.site_static_sites(id),
 initial_publication_id uuid not null references site_admin_pilot.site_static_publications(id),
 project_hash text not null check(project_hash~'^[a-f0-9]{64}$'),
 idempotency_key uuid not null, domain text not null check(domain~'^[a-z0-9][a-z0-9.-]{1,251}[a-z0-9]$'),
 public_url text not null, mode text not null check(mode in('existing','choose','ai')),
 challenge_name text not null, challenge_value text not null, ownership_verified_at timestamptz,
 phase text not null default 'prepared' check(phase in('prepared','routing_requested','routing_verified','staging','staged','activating','live','cancelled')),
 safe_status text not null default 'needs_verification' check(safe_status in('needs_verification','needs_registration','needs_configuration','waiting_dns','waiting_tls','preparing','live','needs_attention')),
 route_plan jsonb, routing_steps jsonb not null default '[]', instructions jsonb not null default '[]',
 stage_key uuid not null default gen_random_uuid(), activate_key uuid not null default gen_random_uuid(),
 stage_publication_id uuid references site_admin_pilot.site_static_publications(id), activation_publication_id uuid references site_admin_pilot.site_static_publications(id),
 stage_verification_hash text check(stage_verification_hash~'^[a-f0-9]{64}$'),
 verification_hash text check(verification_hash~'^[a-f0-9]{64}$'), version integer not null default 1 check(version>0),
 created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
 unique(account_id,idempotency_key), check(public_url='https://'||domain||'/'),
 check(challenge_name='_inrcy-verification.'||domain), check(challenge_value~'^inrcy-v1=[a-f0-9]{64}$'),
 check(octet_length(coalesce(route_plan::text,''))<=65536), check(octet_length(routing_steps::text)<=32768),
 check(phase<>'live' or ownership_verified_at is not null and verification_hash is not null and activation_publication_id is not null)
);
create unique index site_static_domain_current_site on site_admin_pilot.site_static_domain_launches(site_id) where phase<>'cancelled';
create unique index site_static_domain_current_name on site_admin_pilot.site_static_domain_launches(domain) where phase<>'cancelled';
alter table site_admin_pilot.site_static_publications add constraint site_static_publication_domain_fk foreign key(domain_launch_id) references site_admin_pilot.site_static_domain_launches(id);

create table site_admin_pilot.site_static_ssl_effects (
 id uuid primary key default gen_random_uuid(), launch_id uuid not null references site_admin_pilot.site_static_domain_launches(id),
 account_id uuid not null references public.inrcy_accounts(id), action text not null check(action in('attachment','ssl')),
 registered_domain text not null references site_admin_pilot.site_ssl_domains(registered_domain),
 hostname text not null, action_hash text not null check(action_hash~'^[a-f0-9]{64}$'),
 generation integer not null default 1 check(generation>0), rejection_proof jsonb,rejected_generation integer,retry_not_before timestamptz,existing_only boolean not null default false,implicit_ssl_seen boolean not null default false,
 state text not null default 'not_dispatched' check(state in('not_dispatched','dispatching','accepted','unknown','completed','known_rejected')),
 permit_id uuid, permit_expires_at timestamptz, dispatched_at timestamptz, task_id bigint check(task_id between 1 and 9007199254740991),
 result jsonb, safe_reason text, observed_at timestamptz, proof_hash text,
 created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
 unique(launch_id,action), check((permit_id is null)=(permit_expires_at is null)), check(octet_length(coalesce(result::text,''))<=8192)
);
create index site_static_ssl_window on site_admin_pilot.site_static_ssl_effects(registered_domain,dispatched_at) where dispatched_at is not null;
alter table site_admin_pilot.site_static_domain_launches enable row level security;
alter table site_admin_pilot.site_static_ssl_effects enable row level security;
revoke all on site_admin_pilot.site_static_domain_launches,site_admin_pilot.site_static_ssl_effects from public,anon,authenticated,service_role;
grant select,insert,update on site_admin_pilot.site_static_domain_launches,site_admin_pilot.site_static_ssl_effects to service_role;

create table site_admin_pilot.site_static_ssl_dispatches (
 permit_id uuid primary key,effect_id uuid not null references site_admin_pilot.site_static_ssl_effects(id),generation integer not null check(generation>0),
 registered_domain text not null references site_admin_pilot.site_ssl_domains(registered_domain),marked_at timestamptz not null,retry_evidence jsonb,unique(effect_id,generation)
);
create index site_static_ssl_dispatch_window on site_admin_pilot.site_static_ssl_dispatches(registered_domain,marked_at);
alter table site_admin_pilot.site_static_ssl_dispatches enable row level security;
revoke all on site_admin_pilot.site_static_ssl_dispatches from public,anon,authenticated,service_role;
grant select,insert on site_admin_pilot.site_static_ssl_dispatches to service_role;
create function site_admin_pilot.site_static_ssl_dispatch_immutable() returns trigger language plpgsql security invoker set search_path='' as $$begin raise exception 'SITE_DOMAIN_CONFLICT';end;$$;
create trigger site_static_ssl_dispatch_immutable before update or delete on site_admin_pilot.site_static_ssl_dispatches for each row execute function site_admin_pilot.site_static_ssl_dispatch_immutable();

-- Both publishers count the same issuance attempts and observe the same global wire barrier.
create view site_admin_pilot.site_ssl_all_dispatches with(security_invoker=true) as
 select permit_id,effect_id,generation,registered_domain,marked_at from site_admin_pilot.site_ssl_dispatches
 union all
 select permit_id,effect_id,generation,registered_domain,marked_at from site_admin_pilot.site_static_ssl_dispatches;
revoke all on site_admin_pilot.site_ssl_all_dispatches from public,anon,authenticated;
grant select on site_admin_pilot.site_ssl_all_dispatches to service_role;

create or replace function site_admin_pilot.site_ssl_network_barrier(p_effect_id uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare next_time timestamptz;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 if exists(select 1 from site_admin_pilot.site_ssl_effects h join site_admin_pilot.site_ssl_attempts a on a.effect_id=h.effect_id and a.generation=h.generation
    where h.effect_id<>p_effect_id and a.state in('dispatching','accepted','unknown'))
  or exists(select 1 from site_admin_pilot.site_native_gateway_effects e where e.effect_key~':ovh:(attach|sslcreate|regenerate)$' and e.id<>p_effect_id
    and e.state in('processing','unknown') and not exists(select 1 from site_admin_pilot.site_ssl_effects h where h.effect_id=e.id))
  or exists(select 1 from site_admin_pilot.site_static_ssl_effects e where e.id<>p_effect_id and (e.state in('dispatching','accepted','unknown') or e.implicit_ssl_seen and e.state<>'completed')) then
  return jsonb_build_object('reason','SSL_IMPLICIT_ISSUANCE_UNRESOLVED','notBefore',clock_timestamp()+interval '1 minute');
 end if;
 select max(deadline) into next_time from (
  select active_permit_expires_at as deadline from site_admin_pilot.site_ssl_domains where active_effect_id<>p_effect_id and active_permit_expires_at>clock_timestamp()
  union all select permit_expires_at from site_admin_pilot.site_static_ssl_effects where id<>p_effect_id and permit_expires_at>clock_timestamp()
 ) permits;
 if next_time is not null then return jsonb_build_object('reason','SSL_WIRE_BUSY','notBefore',next_time);end if;
 select max(next_dispatch_at) into next_time from site_admin_pilot.site_ssl_domains;
 if next_time>clock_timestamp() then return jsonb_build_object('reason','SSL_DOMAIN_COOLDOWN','notBefore',next_time);end if;
 return null;
end;$$;

-- Preserve the four existing scope/lease/capacity guards verbatim. Only their read-only window source changes.
do $$declare signature text; definition text; revised text;
begin
 foreach signature in array array[
 'site_admin_pilot.site_ssl_admit(uuid,uuid,uuid,integer,uuid,integer,text)',
 'site_admin_pilot.site_ssl_dispatch(uuid,uuid,uuid,integer,uuid,integer,text,uuid)',
 'site_admin_pilot.site_domain_ssl_admit(uuid,uuid,uuid,integer,uuid,text,jsonb)',
 'site_admin_pilot.site_domain_ssl_dispatch(uuid,uuid,uuid,integer,uuid,text,jsonb,uuid)'] loop
  definition=pg_get_functiondef(signature::regprocedure);
  revised=replace(definition,'from site_admin_pilot.site_ssl_dispatches where','from site_admin_pilot.site_ssl_all_dispatches where');
  if revised=definition or position('insert into site_admin_pilot.site_ssl_all_dispatches' in revised)>0 then raise exception 'STATIC_SSL_WINDOW_SOURCE_CONFLICT';end if;
  execute revised;
 end loop;
end;$$;

create function site_admin_pilot.site_static_domain_begin(p_account_id uuid,p_actor_id uuid,p_site_id uuid,p_publication_id uuid,p_idempotency_key uuid,p_domain text,p_mode text,p_challenge_value text) returns uuid
language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare s site_admin_pilot.site_static_sites%rowtype;p site_admin_pilot.site_static_publications%rowtype;l site_admin_pilot.site_static_domain_launches%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 select * into s from site_admin_pilot.site_static_sites where id=p_site_id and account_id=p_account_id for update;
 if not found or s.state<>'ready' or s.current_publication_id<>p_publication_id then raise exception 'SITE_DOMAIN_NOT_PREPARED';end if;
 select * into p from site_admin_pilot.site_static_publications where id=p_publication_id and site_id=s.id and account_id=p_account_id and status='applied';
 if not found then raise exception 'SITE_DOMAIN_NOT_PREPARED';end if;
 select * into l from site_admin_pilot.site_static_domain_launches where site_id=s.id and phase<>'cancelled' for update;
 if found then
  if l.domain<>p_domain or l.initial_publication_id<>p_publication_id or l.mode<>p_mode then raise exception 'SITE_DOMAIN_CONFLICT';end if;
  return l.id;
 end if;
 insert into site_admin_pilot.site_static_domain_launches(account_id,actor_id,site_id,initial_publication_id,project_hash,idempotency_key,domain,public_url,mode,challenge_name,challenge_value)
 values(p_account_id,p_actor_id,s.id,p.id,p.project_hash,p_idempotency_key,p_domain,'https://'||p_domain||'/',p_mode,'_inrcy-verification.'||p_domain,p_challenge_value) returning id into l.id;
 update site_admin_pilot.site_static_sites set public_domain=p_domain,public_url='https://'||p_domain||'/',domain_state='pending',row_version=row_version+1,updated_at=clock_timestamp() where id=s.id;
 return l.id;
end;$$;

create function site_admin_pilot.site_static_domain_save(p_account_id uuid,p_actor_id uuid,p_id uuid,p_version integer,p_patch jsonb) returns integer
language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare l site_admin_pilot.site_static_domain_launches%rowtype;k text;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 select * into l from site_admin_pilot.site_static_domain_launches where id=p_id and account_id=p_account_id and actor_id=p_actor_id for update;
 if not found or l.version<>p_version or l.phase='cancelled' then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 if jsonb_typeof(p_patch)<>'object' then raise exception 'SITE_DOMAIN_INVALID_REQUEST';end if;
 for k in select jsonb_object_keys(p_patch) loop
  if k not in('phase','safe_status','route_plan','routing_steps','instructions','ownership_verified_at','stage_publication_id','activation_publication_id','stage_verification_hash','verification_hash') then raise exception 'SITE_DOMAIN_INVALID_REQUEST';end if;
 end loop;
 if l.route_plan is not null and p_patch?'route_plan' and p_patch->'route_plan' is distinct from l.route_plan then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 if l.ownership_verified_at is not null and p_patch?'ownership_verified_at' and (p_patch->>'ownership_verified_at')::timestamptz is distinct from l.ownership_verified_at then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 if l.phase='live' and (coalesce(p_patch->>'phase',l.phase)<>'live' or coalesce(p_patch->>'safe_status',l.safe_status)<>'live') then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 if p_patch?'phase' and p_patch->>'phase'<>l.phase and not (
   l.phase='prepared' and p_patch->>'phase'='routing_requested'
   or l.phase='routing_requested' and p_patch->>'phase'='routing_verified'
   or l.phase='routing_verified' and p_patch->>'phase'='staging'
   or l.phase='staging' and p_patch->>'phase'='staged'
   or l.phase='staged' and p_patch->>'phase'='activating'
   or l.phase='activating' and p_patch->>'phase'='live') then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 update site_admin_pilot.site_static_domain_launches set
  phase=coalesce(p_patch->>'phase',phase),safe_status=coalesce(p_patch->>'safe_status',safe_status),
  route_plan=case when p_patch?'route_plan' then p_patch->'route_plan' else route_plan end,
  routing_steps=coalesce(p_patch->'routing_steps',routing_steps),instructions=coalesce(p_patch->'instructions',instructions),
  ownership_verified_at=coalesce((p_patch->>'ownership_verified_at')::timestamptz,ownership_verified_at),
  stage_publication_id=coalesce((p_patch->>'stage_publication_id')::uuid,stage_publication_id),
  activation_publication_id=coalesce((p_patch->>'activation_publication_id')::uuid,activation_publication_id),
  stage_verification_hash=coalesce(p_patch->>'stage_verification_hash',stage_verification_hash),
  verification_hash=coalesce(p_patch->>'verification_hash',verification_hash),version=version+1,updated_at=clock_timestamp()
 where id=l.id returning * into l;
 if l.stage_publication_id is not null and not exists(select 1 from site_admin_pilot.site_static_publications p where p.id=l.stage_publication_id and p.site_id=l.site_id
  and p.account_id=l.account_id and p.domain_launch_id=l.id and p.project_hash=l.project_hash and p.idempotency_key=l.stage_key and p.base_url=l.public_url and not p.indexable and p.status='applied') then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 if l.phase in('activating','live') and (l.stage_publication_id is null or l.stage_verification_hash is null) then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 if l.phase='live' then
  if not exists(select 1 from site_admin_pilot.site_static_publications p join site_admin_pilot.site_static_sites s on s.current_publication_id=p.id
   where p.id=l.activation_publication_id and p.site_id=l.site_id and p.account_id=l.account_id and p.domain_launch_id=l.id
   and p.project_hash=l.project_hash and p.idempotency_key=l.activate_key and p.base_url=l.public_url and p.indexable and p.status='applied') then raise exception 'SITE_DOMAIN_CONFLICT';end if;
  update site_admin_pilot.site_static_sites set domain_state='live',domain_proof_hash=l.verification_hash,row_version=row_version+1,updated_at=clock_timestamp() where id=l.site_id and account_id=l.account_id;
 end if;
 return l.version;
end;$$;

create function site_admin_pilot.site_static_ssl_guard(p_account_id uuid,p_actor_id uuid,p_launch_id uuid,p_proof jsonb) returns jsonb
language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare l site_admin_pilot.site_static_domain_launches%rowtype;observed timestamptz;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into l from site_admin_pilot.site_static_domain_launches where id=p_launch_id and account_id=p_account_id and actor_id=p_actor_id for update;
 if not found or l.phase<>'routing_requested' or l.ownership_verified_at is null or l.route_plan is null
  or p_proof->>'domain' is distinct from l.domain or p_proof->>'routeFingerprint' is distinct from l.route_plan->>'fingerprint'
  or p_proof->>'registeredDomain' is distinct from l.route_plan->>'sslBudgetScope'
  or p_proof->>'ownershipVerified' is distinct from 'true' or p_proof->>'routingVerified' is distinct from 'true'
 then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 observed=(p_proof->>'observedAt')::timestamptz;
 if observed is null or observed<clock_timestamp()-interval '30 seconds' or observed>clock_timestamp()+interval '5 seconds' then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 if not exists(select 1 from site_admin_pilot.site_static_sites s where s.id=l.site_id and s.account_id=l.account_id and s.state='ready' and s.current_publication_id=l.initial_publication_id) then raise exception 'SITE_DOMAIN_NOT_PREPARED';end if;
 return jsonb_build_object('domain',l.domain,'registeredDomain',l.route_plan->>'sslBudgetScope');
end;$$;

create function site_admin_pilot.site_static_ssl_absence(p_read jsonb,p_effect_id uuid,p_generation integer,p_hostname text,p_action text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare observed timestamptz;
begin
 observed=(p_read->>'observedAt')::timestamptz;
 return observed is not null and observed>=clock_timestamp()-interval '30 seconds' and observed<=clock_timestamp()+interval '5 seconds'
  and p_read->>'effectId' is not distinct from p_effect_id::text and p_read->>'generation' is not distinct from p_generation::text
  and p_read->>'hostname' is not distinct from p_hostname and p_read->>'sslAbsent' is not distinct from 'true'
  and coalesce(p_read->>'proofHash','')~'^[a-f0-9]{64}$'
  and case p_action when 'attachment' then p_read->>'attachmentAbsent' is not distinct from 'true' and p_read->>'attachmentVerified' is not distinct from 'false'
   when 'ssl' then p_read->>'attachmentVerified' is not distinct from 'true' and p_read->>'attachmentAbsent' is not distinct from 'false' else false end;
end;$$;


create function site_admin_pilot.site_static_ssl_admit(p_account_id uuid,p_actor_id uuid,p_launch_id uuid,p_action text,p_action_hash text,p_proof jsonb) returns jsonb
language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare scope jsonb;e site_admin_pilot.site_static_ssl_effects%rowtype;d site_admin_pilot.site_ssl_domains%rowtype;blocked jsonb;n integer;
begin
 scope=site_admin_pilot.site_static_ssl_guard(p_account_id,p_actor_id,p_launch_id,p_proof);
 insert into site_admin_pilot.site_ssl_domains(registered_domain) values(scope->>'registeredDomain') on conflict do nothing;
 select * into d from site_admin_pilot.site_ssl_domains where registered_domain=scope->>'registeredDomain' for update;
 insert into site_admin_pilot.site_static_ssl_effects(launch_id,account_id,action,registered_domain,hostname,action_hash)
 values(p_launch_id,p_account_id,p_action,d.registered_domain,scope->>'domain',p_action_hash) on conflict(launch_id,action) do nothing;
 select * into e from site_admin_pilot.site_static_ssl_effects where launch_id=p_launch_id and action=p_action for update;
 if e.action_hash<>p_action_hash or e.account_id<>p_account_id then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 if e.state='known_rejected' then
  if e.implicit_ssl_seen or e.rejected_generation is distinct from e.generation or e.retry_not_before is null or e.retry_not_before>clock_timestamp()
   or e.rejection_proof->>'providerOrigin' is distinct from 'https://api.eu.ovhcloud.com/1.0'
   or e.rejection_proof->>'providerErrorEnvelopeVerified' is distinct from 'true'
   or e.rejection_proof->>'acceptanceReceiptAbsent' is distinct from 'true'
   or coalesce(e.rejection_proof->>'sourceHash','')!~'^[a-f0-9]{64}$' or coalesce(e.rejection_proof->>'proofHash','')!~'^[a-f0-9]{64}$'
   or not coalesce(site_admin_pilot.site_static_ssl_absence(p_proof->'providerRead',e.id,e.generation,e.hostname,e.action),false)
  then return to_jsonb(e)||jsonb_build_object('admitted',false,'reason','SSL_REJECTION_RECONCILIATION_REQUIRED');end if;
  -- The old generation remains in the immutable dispatch ledger. No unknown outcome reaches this transition.
  update site_admin_pilot.site_static_ssl_effects set generation=generation+1,state='not_dispatched',dispatched_at=null,task_id=null,result=null,
   permit_id=null,permit_expires_at=null,safe_reason=null,existing_only=false,updated_at=clock_timestamp() where id=e.id returning * into e;
 elsif e.state='not_dispatched' and e.dispatched_at is not null then
  -- A previous local pre-dispatch failure is positively unsent; still count every new marked generation.
  if not coalesce(site_admin_pilot.site_static_ssl_absence(p_proof->'providerRead',e.id,e.generation,e.hostname,e.action),false) then return to_jsonb(e)||jsonb_build_object('admitted',false);end if;
  update site_admin_pilot.site_static_ssl_effects set generation=generation+1,dispatched_at=null,task_id=null,result=null,permit_id=null,permit_expires_at=null,updated_at=clock_timestamp() where id=e.id returning * into e;
 end if;
 if e.state<>'not_dispatched' then return to_jsonb(e)||jsonb_build_object('admitted',false);end if;
 blocked=site_admin_pilot.site_ssl_network_barrier(e.id);
 select count(*) into n from site_admin_pilot.site_ssl_all_dispatches where registered_domain=d.registered_domain and marked_at>clock_timestamp()-make_interval(secs=>d.local_window_seconds);
 if blocked is not null or n>=d.local_attempt_limit then return to_jsonb(e)||jsonb_build_object('admitted',false,'reason',coalesce(blocked->>'reason','SSL_LOCAL_WINDOW_FULL'));end if;
 if e.permit_expires_at is null or e.permit_expires_at<=clock_timestamp() then
  update site_admin_pilot.site_static_ssl_effects set permit_id=gen_random_uuid(),permit_expires_at=clock_timestamp()+make_interval(secs=>d.dispatch_lease_seconds),updated_at=clock_timestamp() where id=e.id returning * into e;
 end if;
 return to_jsonb(e)||jsonb_build_object('admitted',true);
end;$$;

create function site_admin_pilot.site_static_ssl_dispatch(p_account_id uuid,p_actor_id uuid,p_launch_id uuid,p_effect_id uuid,p_permit_id uuid,p_proof jsonb) returns boolean
language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare scope jsonb;e site_admin_pilot.site_static_ssl_effects%rowtype;d site_admin_pilot.site_ssl_domains%rowtype;n integer;
begin
 scope=site_admin_pilot.site_static_ssl_guard(p_account_id,p_actor_id,p_launch_id,p_proof);
 select * into e from site_admin_pilot.site_static_ssl_effects where id=p_effect_id and launch_id=p_launch_id and account_id=p_account_id for update;
 if not found or p_permit_id is null or e.state<>'not_dispatched' or e.permit_id is distinct from p_permit_id or e.permit_expires_at<=clock_timestamp()
  or not coalesce(site_admin_pilot.site_static_ssl_absence(p_proof->'providerRead',e.id,e.generation,e.hostname,e.action),false) then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 select * into d from site_admin_pilot.site_ssl_domains where registered_domain=e.registered_domain for update;
 if site_admin_pilot.site_ssl_network_barrier(e.id) is not null then return false;end if;
 select count(*) into n from site_admin_pilot.site_ssl_all_dispatches where registered_domain=d.registered_domain and marked_at>clock_timestamp()-make_interval(secs=>d.local_window_seconds);
 if n>=d.local_attempt_limit then return false;end if;
 insert into site_admin_pilot.site_static_ssl_dispatches(permit_id,effect_id,generation,registered_domain,marked_at,retry_evidence)
 values(p_permit_id,e.id,e.generation,e.registered_domain,clock_timestamp(),case when e.generation>1 then jsonb_build_object('priorRejection',e.rejection_proof,'providerRead',p_proof->'providerRead') else null end);
 update site_admin_pilot.site_static_ssl_effects set state='dispatching',dispatched_at=clock_timestamp(),updated_at=clock_timestamp() where id=e.id;
 update site_admin_pilot.site_ssl_domains set next_dispatch_at=greatest(next_dispatch_at,clock_timestamp()+make_interval(secs=>min_interval_seconds)) where registered_domain=d.registered_domain;
 return true;
end;$$;

create function site_admin_pilot.site_static_ssl_finish(p_account_id uuid,p_actor_id uuid,p_effect_id uuid,p_permit_id uuid,p_outcome text,p_task_id bigint,p_result jsonb,p_safe_reason text) returns boolean
language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare e site_admin_pilot.site_static_ssl_effects%rowtype;d site_admin_pilot.site_ssl_domains%rowtype;rejection jsonb;retry_at timestamptz;observed timestamptz;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into e from site_admin_pilot.site_static_ssl_effects where id=p_effect_id and account_id=p_account_id for update;
 if not found or p_permit_id is null or e.permit_id is distinct from p_permit_id or p_outcome not in('accepted','unknown','known_rejected','not_dispatched') then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 if e.state not in('not_dispatched','dispatching') then return e.state=p_outcome;end if;
 if p_outcome in('accepted','unknown','known_rejected') and (e.state<>'dispatching' or not exists(select 1 from site_admin_pilot.site_static_ssl_dispatches where effect_id=e.id and generation=e.generation and permit_id=p_permit_id)) then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 if p_outcome='known_rejected' then
  rejection=p_result->'rejection';observed=(p_result->>'observedAt')::timestamptz;
  if jsonb_typeof(p_result) is distinct from 'object' or jsonb_typeof(rejection) is distinct from 'object'
   or exists(select 1 from jsonb_object_keys(p_result) k where k not in('providerStatus','rejection','retryNotBefore','observedAt'))
   or exists(select 1 from jsonb_object_keys(rejection) k where k not in('providerOrigin','providerErrorEnvelopeVerified','acceptanceReceiptAbsent','sourceHash','proofHash'))
   or p_task_id is not null or p_result->>'providerStatus' is distinct from '429' or observed is null or observed<clock_timestamp()-interval '30 seconds' or observed>clock_timestamp()+interval '5 seconds'
   or rejection->>'providerOrigin' is distinct from 'https://api.eu.ovhcloud.com/1.0'
   or rejection->>'providerErrorEnvelopeVerified' is distinct from 'true' or rejection->>'acceptanceReceiptAbsent' is distinct from 'true'
   or coalesce(rejection->>'sourceHash','')!~'^[a-f0-9]{64}$' or coalesce(rejection->>'proofHash','')!~'^[a-f0-9]{64}$' then raise exception 'SITE_DOMAIN_CONFLICT';end if;
  select * into d from site_admin_pilot.site_ssl_domains where registered_domain=e.registered_domain for update;
  retry_at=greatest((p_result->>'retryNotBefore')::timestamptz,d.next_dispatch_at,clock_timestamp()+make_interval(secs=>d.min_interval_seconds));
 end if;
 update site_admin_pilot.site_static_ssl_effects set state=p_outcome,task_id=p_task_id,result=p_result,safe_reason=p_safe_reason,permit_id=null,permit_expires_at=null,
  rejection_proof=case when p_outcome='known_rejected' then rejection else rejection_proof end,
  rejected_generation=case when p_outcome='known_rejected' then generation else rejected_generation end,
  retry_not_before=case when p_outcome='known_rejected' then retry_at else retry_not_before end,updated_at=clock_timestamp() where id=e.id;
 return true;
end;$$;

create function site_admin_pilot.site_static_ssl_observe(p_account_id uuid,p_actor_id uuid,p_effect_id uuid,p_observation jsonb) returns boolean
language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare e site_admin_pilot.site_static_ssl_effects%rowtype;observed timestamptz;existing boolean;seen boolean;complete boolean=false;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into e from site_admin_pilot.site_static_ssl_effects where id=p_effect_id and account_id=p_account_id for update;
 if not found or e.state not in('not_dispatched','accepted','unknown','dispatching','completed','known_rejected') then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 observed=(p_observation->>'observedAt')::timestamptz;
 if observed is null or observed<clock_timestamp()-interval '30 seconds' or observed>clock_timestamp()+interval '5 seconds'
  or p_observation->>'generation' is distinct from e.generation::text or p_observation->>'hostname' is distinct from e.hostname
  or p_observation->>'attachmentVerified' is distinct from 'true' or coalesce(p_observation->>'proofHash','')!~'^[a-f0-9]{64}$' then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 existing=e.state='not_dispatched' and e.dispatched_at is null and p_observation->>'existingOnly'='true'
  and not exists(select 1 from site_admin_pilot.site_static_ssl_dispatches where effect_id=e.id and generation=e.generation);
 seen=e.implicit_ssl_seen or p_observation->>'sslPresent'='true';
 if e.state='not_dispatched' and not coalesce(existing,false) then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 if p_observation->>'sslStatus'='verified' then complete=true;
 elsif e.action='attachment' and p_observation->>'sslStatus'='absent' and not coalesce(seen,true) then
  complete=coalesce(existing,false) or e.task_id is not null and p_observation->>'taskId'=e.task_id::text and p_observation->>'taskDone'='true';
 end if;
 -- An observed implicit issuance remains a global barrier even when this process sent no POST.
 update site_admin_pilot.site_static_ssl_effects set state=case when complete then 'completed' when coalesce(existing,false) and coalesce(seen,true) then 'accepted' else state end,
  existing_only=existing_only or coalesce(existing,false),implicit_ssl_seen=coalesce(seen,true),observed_at=observed,proof_hash=p_observation->>'proofHash',
  permit_id=case when complete or coalesce(existing,false) then null else permit_id end,
  permit_expires_at=case when complete or coalesce(existing,false) then null else permit_expires_at end,updated_at=clock_timestamp() where id=e.id;
 return complete;
end;$$;

do $$declare f record;
begin
 for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='site_admin_pilot' and p.proname like 'site_static_%' loop
  execute 'revoke all on function '||f.signature||' from public,anon,authenticated';
  execute 'grant execute on function '||f.signature||' to service_role';
 end loop;
end;$$;
commit;
