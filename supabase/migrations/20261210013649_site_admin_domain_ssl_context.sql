-- Private pilot professional domain SSL context. No remote resource, credential, DNS or provider mutation.

-- This binding is server-only and account-bound. A professional alias never
-- borrows a native lease or relaxes the technical s-hex hostname guards.
create table site_admin_pilot.site_domain_ssl_bindings(
 effect_id uuid primary key references site_admin_pilot.site_ssl_effects(effect_id)on delete restrict,
 launch_id uuid not null references site_admin_pilot.site_domain_launches(id)on delete restrict,
 account_id uuid not null references public.inrcy_accounts(id)on delete restrict,
 actor_id uuid not null references auth.users(id)on delete restrict,
 action text not null check(action in('attach','sslcreate')),
 route_fingerprint text not null check(route_fingerprint~'^[a-f0-9]{64}$'),
 action_hash text not null check(action_hash~'^[a-f0-9]{64}$'),
 created_at timestamptz not null default clock_timestamp(),
 unique(launch_id,action),
 check(account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid),check(actor_id=account_id)
);
alter table site_admin_pilot.site_domain_ssl_bindings enable row level security;
revoke all on site_admin_pilot.site_domain_ssl_bindings from public,anon,authenticated,service_role;
grant select,insert on site_admin_pilot.site_domain_ssl_bindings to service_role;

create function site_admin_pilot.site_domain_ssl_assert_scope(p_account_id uuid,p_actor_id uuid,p_launch_id uuid,p_expected_version integer,p_effect_id uuid,p_action text,p_mutation boolean,p_proof jsonb)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare l site_admin_pilot.site_domain_launches%rowtype;a site_admin_pilot.site_wordpress_pool_assignments%rowtype;r site_admin_pilot.site_wordpress_pool_routes%rowtype;
 u site_admin_pilot.site_wordpress_pool%rowtype;c site_admin_pilot.site_wordpress_connections%rowtype;pub site_admin_pilot.site_creation_publications%rowtype;
 s site_admin_pilot.site_sql_pool_slots%rowtype;au site_admin_pilot.site_sql_authorities%rowtype;b site_admin_pilot.site_domain_ssl_bindings%rowtype;h site_admin_pilot.site_ssl_effects%rowtype;
 planned jsonb;observed timestamptz;action_key text;scope_domain text;expected_body jsonb;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select *into l from site_admin_pilot.site_domain_launches where id=p_launch_id and account_id=p_account_id and actor_id=p_actor_id for update;
 if not found or l.version is distinct from p_expected_version or l.phase='cancelled' or l.ownership_verified_at is null or p_mutation is null or p_action is null or p_action not in('attach','sslcreate')
  or p_mutation and l.phase<>'routing_requested' or not p_mutation and l.phase not in('routing_requested','routing_verified','wordpress_staging','wordpress_staged','activation_requested','live')
 then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 select *into a from site_admin_pilot.site_wordpress_pool_assignments where id=l.assignment_id and account_id=l.account_id and status='assigned' for key share;
 if not found or a.pool_id<>l.pool_id or a.connection_id is distinct from l.connection_id then raise exception 'SITE_DOMAIN_NOT_PREPARED';end if;
 select *into u from site_admin_pilot.site_wordpress_pool where id=l.pool_id for key share;
 select *into r from site_admin_pilot.site_wordpress_pool_routes where pool_id=l.pool_id for key share;
 select *into c from site_admin_pilot.site_wordpress_connections where id=l.connection_id and account_id=l.account_id for key share;
 if u.id is null or r.pool_id is null or c.id is null or u.qualification_status<>'ready' or u.technical_url is distinct from l.technical_url or r.technical_url is distinct from l.technical_url
  or u.qualification_revision<>r.qualification_revision or a.qualification_revision<>u.qualification_revision
 then raise exception 'SITE_DOMAIN_CONFIGURATION_REQUIRED';end if;
 select *into pub from site_admin_pilot.site_creation_publications where id=l.publication_id and account_id=l.account_id and assignment_id=l.assignment_id for key share;
 if not found or pub.id<>l.publication_id or pub.status<>'applied' or pub.project_hash<>l.project_hash or pub.expected_remote_version+1<>l.expected_remote_version or pub.receipt->>'projectHash'is distinct from l.project_hash
  or p_mutation and(pub.receipt->>'noindex'is distinct from'true'or pub.receipt->>'version'is distinct from l.expected_remote_version::text)
 then raise exception 'SITE_DOMAIN_NOT_PREPARED';end if;
 if p_mutation and exists(select 1 from site_admin_pilot.site_creation_publications later where later.account_id=l.account_id and later.assignment_id=l.assignment_id
  and(later.created_at,later.id)>(pub.created_at,pub.id))then raise exception 'SITE_DOMAIN_NOT_PREPARED';end if;
 select *into s from site_admin_pilot.site_sql_pool_slots where pool_id=l.pool_id and phase='ready' for key share;
 select *into au from site_admin_pilot.site_sql_authorities where id=s.authority_id and state='verified'and tls_verified and namespace_mode='database_per_site' for key share;
 if s.id is null or au.id is null or s.qualification_revision<>u.qualification_revision or not site_admin_pilot.site_sql_pool_common_eligible(l.pool_id,false) or s.placement->>'hostingKey'is distinct from r.ovh_service_name or s.placement->>'technicalUrl'is distinct from r.technical_url
  or r.installation_fingerprint is distinct from s.native_proof->>'installationHash' or regexp_replace(s.placement->>'root','^.*/','')is distinct from r.document_root or au.hosting_key is distinct from r.ovh_service_name
 then raise exception 'SITE_DOMAIN_CONFIGURATION_REQUIRED';end if;
 if l.route_plan->>'version'is distinct from'2' or l.route_plan->'target'->>'domain'is distinct from l.domain or l.route_plan->'target'->>'technicalUrl'is distinct from l.technical_url
  or l.route_plan->'target'->>'serviceName'is distinct from r.ovh_service_name or l.route_plan->'target'->>'documentRoot'is distinct from r.document_root
  or coalesce(l.route_plan->>'fingerprint','')!~'^[a-f0-9]{64}$'then raise exception 'SITE_DOMAIN_RECONCILIATION_REQUIRED';end if;
 action_key=case when p_action='attach'then'attachment'else'ssl'end;
 if(select count(*)from jsonb_array_elements(l.route_plan->'actions')v where v->>'key'=action_key)<>1 then raise exception 'SITE_DOMAIN_RECONCILIATION_REQUIRED';end if;
 select v into planned from jsonb_array_elements(l.route_plan->'actions')v where v->>'key'=action_key;
 if planned is null or planned->>'method'is distinct from'POST'or not exists(select 1 from jsonb_array_elements(l.routing_steps)v where v->>'key'=action_key
  and coalesce(v->>'requestHash','')~'^[a-f0-9]{64}$'and v->>'status'=case when p_mutation then'requested'else v->>'status'end)
 then raise exception 'SITE_DOMAIN_RECONCILIATION_REQUIRED';end if;
 expected_body=jsonb_build_object('domain',l.domain,'path',r.document_root,'ssl',false,'bypassDNSConfiguration',true,'cdn','none','ipLocation','FR');
 if p_action='attach'and(planned->>'path'is distinct from'/hosting/web/'||r.ovh_service_name||'/attachedDomain'or planned->'body'is distinct from expected_body)
  or p_action='sslcreate'and(planned->>'path'is distinct from'/hosting/web/'||r.ovh_service_name||'/attachedDomain/'||l.domain||'/ssl'or planned->'body'is distinct from'null'::jsonb)
 then raise exception 'SITE_DOMAIN_RECONCILIATION_REQUIRED';end if;
 -- Only a fresh server DNS observation, never browser fields or historical
 -- ownership_verified_at alone, can authorize an alias mutation.
 if p_mutation then
  if jsonb_typeof(p_proof)is distinct from'object'or p_proof->>'source'is distinct from'dns_txt_and_public_routing'
   or p_proof->>'domain'is distinct from l.domain or p_proof->>'challengeName'is distinct from l.challenge_name or p_proof->>'challengeValue'is distinct from l.challenge_value
   or p_proof->>'routeFingerprint'is distinct from l.route_plan->>'fingerprint'or p_proof->'ownershipVerified'is distinct from'true'::jsonb or p_proof->'routingVerified'is distinct from'true'::jsonb
   or coalesce(p_proof->>'proofHash','')!~'^[a-f0-9]{64}$'then raise exception 'SITE_DOMAIN_OWNERSHIP_REQUIRED';end if;
  begin observed=(p_proof->>'observedAt')::timestamptz;exception when others then raise exception 'SITE_DOMAIN_OWNERSHIP_REQUIRED';end;
  if not site_admin_pilot.site_sql_pool_observation_current(observed,180)then raise exception 'SITE_DOMAIN_OWNERSHIP_REQUIRED';end if;
 end if;
 -- PSL is derived by the trusted server, bound to the immutable plan and
 -- freshly rederived in the proof. Browser fields cannot provide this evidence.
 scope_domain=l.route_plan->>'sslBudgetScope';
 if coalesce(scope_domain,'')!~'^[a-z0-9][a-z0-9.-]+$'or l.route_plan->>'sslBudgetVersion'is distinct from'tldts-7.6.6'
  or coalesce(l.route_plan->>'sslBudgetSource','')not in('psl_icann','psl_private','unrecognized_suffix')
  or l.route_plan->>'sslBudgetSource'='unrecognized_suffix'and scope_domain<>'unrecognized-suffix.inrcy.invalid'
  or l.route_plan->>'sslBudgetSource'<> 'unrecognized_suffix'and not(l.domain=scope_domain or right(l.domain,length(scope_domain)+1)='.'||scope_domain)
  or p_mutation and(p_proof->>'registeredDomain'is distinct from scope_domain or p_proof->>'registeredDomainSource'is distinct from l.route_plan->>'sslBudgetSource'
    or p_proof->>'registeredDomainVersion'is distinct from l.route_plan->>'sslBudgetVersion')then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 if p_effect_id is not null then
  select *into b from site_admin_pilot.site_domain_ssl_bindings where effect_id=p_effect_id;
  select *into h from site_admin_pilot.site_ssl_effects where effect_id=p_effect_id;
  if b.effect_id is null or h.effect_id is null or(b.launch_id,b.account_id,b.actor_id,b.action,b.route_fingerprint)is distinct from(l.id,l.account_id,l.actor_id,p_action,l.route_plan->>'fingerprint')
   or(h.authority_id,h.slot_id,h.hostname,h.technical_url,h.action,h.registered_domain)is distinct from(au.id,s.id,l.domain,l.public_url,p_action,scope_domain)
  then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 end if;
 return jsonb_build_object('authorityId',au.id,'slotId',s.id,'hostname',l.domain,'technicalUrl',l.public_url,'registeredDomain',scope_domain,'routeFingerprint',l.route_plan->>'fingerprint','actionKey',action_key);
end;$$;

create function site_admin_pilot.site_domain_ssl_begin(p_account_id uuid,p_actor_id uuid,p_launch_id uuid,p_expected_version integer,p_action text,p_request_id text,p_request_hash text,p_payload_hash text,p_proof jsonb)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare scope jsonb;claim jsonb;h site_admin_pilot.site_ssl_effects%rowtype;b site_admin_pilot.site_domain_ssl_bindings%rowtype;l site_admin_pilot.site_domain_launches%rowtype;
begin
 scope=site_admin_pilot.site_domain_ssl_assert_scope(p_account_id,p_actor_id,p_launch_id,p_expected_version,null,p_action,true,p_proof);
 select *into l from site_admin_pilot.site_domain_launches where id=p_launch_id;
 if coalesce(p_payload_hash,'')!~'^[a-f0-9]{64}$'or not exists(select 1 from jsonb_array_elements(l.routing_steps)v where v->>'key'=scope->>'actionKey'and v->>'requestHash'=p_payload_hash)then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 insert into site_admin_pilot.site_ssl_domains(registered_domain)values(scope->>'registeredDomain')on conflict(registered_domain)do nothing;
 perform 1 from site_admin_pilot.site_ssl_domains where registered_domain=scope->>'registeredDomain'for update;
 claim=site_admin_pilot.site_native_gateway_begin((scope->>'authorityId')::uuid,p_request_id,p_request_hash,'domain:'||p_launch_id::text||':ovh:'||p_action,p_payload_hash,'ovh',(scope->>'slotId')::uuid);
 if(claim->>'claimed')::boolean then
  insert into site_admin_pilot.site_ssl_effects(effect_id,authority_id,slot_id,registered_domain,hostname,technical_url,action)
   values((claim->>'id')::uuid,(scope->>'authorityId')::uuid,(scope->>'slotId')::uuid,scope->>'registeredDomain',scope->>'hostname',scope->>'technicalUrl',p_action)returning *into h;
  insert into site_admin_pilot.site_domain_ssl_bindings(effect_id,launch_id,account_id,actor_id,action,route_fingerprint,action_hash)
   values(h.effect_id,p_launch_id,p_account_id,p_actor_id,p_action,scope->>'routeFingerprint',p_payload_hash);
  insert into site_admin_pilot.site_ssl_attempts(effect_id,generation)values(h.effect_id,1);
 else
  select *into b from site_admin_pilot.site_domain_ssl_bindings where effect_id=(claim->>'id')::uuid;
  if b.launch_id is distinct from p_launch_id or b.account_id is distinct from p_account_id or b.actor_id is distinct from p_actor_id or b.action_hash is distinct from p_payload_hash then raise exception 'SITE_DOMAIN_CONFLICT';end if;
 end if;
 return claim||scope||jsonb_build_object('tracked',true);
end;$$;



-- Every caller already holds the global policy mutex. These persisted rows,
-- not the duration of a transaction or HTTP lease, exclude another issuance.
create function site_admin_pilot.site_ssl_network_barrier(p_effect_id uuid)returns jsonb language plpgsql security invoker set search_path=''as $$
declare next_time timestamptz;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 if exists(select 1 from site_admin_pilot.site_ssl_effects h join site_admin_pilot.site_ssl_attempts a on a.effect_id=h.effect_id and a.generation=h.generation
   where h.effect_id<>p_effect_id and a.state in('dispatching','accepted','unknown'))
  or exists(select 1 from site_admin_pilot.site_native_gateway_effects e where e.effect_key~':ovh:(attach|sslcreate|regenerate)$'and e.id<>p_effect_id
   and e.state in('processing','unknown')and not exists(select 1 from site_admin_pilot.site_ssl_effects h where h.effect_id=e.id))then
  return jsonb_build_object('reason','SSL_IMPLICIT_ISSUANCE_UNRESOLVED','notBefore',clock_timestamp()+interval '1 minute');
 end if;
 select max(active_permit_expires_at)into next_time from site_admin_pilot.site_ssl_domains where active_effect_id<>p_effect_id and active_permit_expires_at>clock_timestamp();
 if next_time is not null then return jsonb_build_object('reason','SSL_WIRE_BUSY','notBefore',next_time);end if;
 select max(next_dispatch_at)into next_time from site_admin_pilot.site_ssl_domains;
 if next_time>clock_timestamp()then return jsonb_build_object('reason','SSL_DOMAIN_COOLDOWN','notBefore',next_time);end if;
 return null;
end;$$;


create or replace function site_admin_pilot.site_ssl_admit(p_authority_id uuid,p_effect_id uuid,p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer,p_action text)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare blocked jsonb;scope jsonb;d site_admin_pilot.site_ssl_domains%rowtype;h site_admin_pilot.site_ssl_effects%rowtype;a site_admin_pilot.site_ssl_attempts%rowtype;e site_admin_pilot.site_native_gateway_effects%rowtype;n integer;next_time timestamptz;permit uuid;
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
 -- Accepted/unknown implicit issuance remains a global reservation even when
 -- its short HTTP wire lease expired. It is not freed by the attachment task.
 if exists(select 1 from site_admin_pilot.site_ssl_effects other join site_admin_pilot.site_ssl_attempts x on x.effect_id=other.effect_id and x.generation=other.generation
  where other.registered_domain=h.registered_domain and other.action='attach' and other.effect_id<>h.effect_id and x.state in('dispatching','accepted','unknown'))
 or exists(select 1 from site_admin_pilot.site_native_gateway_effects old_e join site_admin_pilot.site_sql_pool_slots old_s on old_s.id=old_e.slot_id
  join site_admin_pilot.site_sql_authorities old_a on old_a.id=old_s.authority_id join site_admin_pilot.site_sql_hosting_resources old_h on old_h.hosting_key=old_a.hosting_key
  where old_h.technical_domain=h.registered_domain and old_e.effect_key~':ovh:attach$'and old_e.state in('processing','unknown')and old_e.id<>h.effect_id
  and not exists(select 1 from site_admin_pilot.site_ssl_effects tracked where tracked.effect_id=old_e.id))then
  return site_admin_pilot.site_ssl_admission_dto(h,a,'deferred','SSL_IMPLICIT_ISSUANCE_UNRESOLVED',clock_timestamp()+interval '1 minute');
 end if;
 blocked=site_admin_pilot.site_ssl_network_barrier(h.effect_id);
 if blocked is not null then return site_admin_pilot.site_ssl_admission_dto(h,a,'deferred',blocked->>'reason',(blocked->>'notBefore')::timestamptz);end if;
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

create or replace function site_admin_pilot.site_ssl_dispatch(p_authority_id uuid,p_effect_id uuid,p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer,p_action text,p_permit_id uuid)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare blocked jsonb;scope jsonb;d site_admin_pilot.site_ssl_domains%rowtype;h site_admin_pilot.site_ssl_effects%rowtype;a site_admin_pilot.site_ssl_attempts%rowtype;n integer;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 scope=site_admin_pilot.site_ssl_assert_scope(p_authority_id,p_effect_id,p_slot_id,p_epoch,p_fence,p_expected_version,p_action);
 select * into d from site_admin_pilot.site_ssl_domains where registered_domain=scope->>'registeredDomain'for update;
 select * into h from site_admin_pilot.site_ssl_effects where effect_id=p_effect_id for update;
 select * into a from site_admin_pilot.site_ssl_attempts where effect_id=p_effect_id and generation=h.generation for update;
 if a.state is distinct from'not_dispatched'or p_permit_id is null or a.permit_id is distinct from p_permit_id or a.permit_expires_at<=clock_timestamp()
  or d.active_permit_id is distinct from p_permit_id or d.active_effect_id is distinct from p_effect_id then raise exception 'SITE_SQL_SSL_DISPATCH_REJECTED';end if;
 blocked=site_admin_pilot.site_ssl_network_barrier(h.effect_id);
 if blocked is not null then
  update site_admin_pilot.site_ssl_domains set active_effect_id=null,active_permit_id=null,active_permit_expires_at=null where registered_domain=d.registered_domain and active_permit_id=p_permit_id;
  return site_admin_pilot.site_ssl_admission_dto(h,a,'deferred',blocked->>'reason',(blocked->>'notBefore')::timestamptz)||jsonb_build_object('dispatchMarked',false);
 end if;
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

create or replace function site_admin_pilot.site_ssl_finish(p_authority_id uuid,p_effect_id uuid,p_permit_id uuid,p_outcome text,p_result jsonb,p_safe_failure jsonb default null)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare h site_admin_pilot.site_ssl_effects%rowtype;a site_admin_pilot.site_ssl_attempts%rowtype;d site_admin_pilot.site_ssl_domains%rowtype;w site_admin_pilot.site_ssl_dispatches%rowtype;
 retry_at timestamptz;http integer;reason text;task bigint;ack_id bigint;kind text;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if exists(select 1 from site_admin_pilot.site_domain_ssl_bindings where effect_id=p_effect_id)then raise exception 'SITE_DOMAIN_SSL_PROTOCOL_REQUIRED';end if;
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

create or replace function site_admin_pilot.site_ssl_attachment_status(p_authority_id uuid,p_slot_id uuid)returns jsonb language plpgsql stable security invoker set search_path=''as $$
declare h site_admin_pilot.site_ssl_effects%rowtype;a site_admin_pilot.site_ssl_attempts%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 select *into h from site_admin_pilot.site_ssl_effects where authority_id=p_authority_id and slot_id=p_slot_id and action='attach'and not exists(select 1 from site_admin_pilot.site_domain_ssl_bindings b where b.effect_id=site_ssl_effects.effect_id);
 if not found then return null;end if;
 select *into a from site_admin_pilot.site_ssl_attempts where effect_id=h.effect_id and generation=h.generation;
 return jsonb_build_object('effectId',h.effect_id,'generation',h.generation,'attemptState',a.state,'taskId',a.task_id,'sslTaskId',a.implicit_ssl_task_id,'result',a.result,'notBefore',a.not_before);
end;$$;

create or replace function site_admin_pilot.site_ssl_current_effect(p_authority_id uuid,p_slot_id uuid)returns jsonb language plpgsql stable security invoker set search_path=''as $$
declare h site_admin_pilot.site_ssl_effects%rowtype;a site_admin_pilot.site_ssl_attempts%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 select x.*into h from site_admin_pilot.site_ssl_effects x join site_admin_pilot.site_ssl_attempts y on y.effect_id=x.effect_id and y.generation=x.generation
  where not exists(select 1 from site_admin_pilot.site_domain_ssl_bindings b where b.effect_id=x.effect_id)and x.authority_id=p_authority_id and x.slot_id=p_slot_id order by case y.state when'unknown'then 0 when'known_rejected'then 1 when'dispatching'then 2 when'accepted'then 3 when'not_dispatched'then 4 else 5 end,x.created_at desc limit 1;
 if not found then return null;end if;
 select *into a from site_admin_pilot.site_ssl_attempts where effect_id=h.effect_id and generation=h.generation;
 return site_admin_pilot.site_ssl_admission_dto(h,a,case when a.state in('accepted','completed')then'completed'when a.state='not_dispatched'then'deferred'else'inspect'end,a.safe_reason)||jsonb_build_object('effectId',h.effect_id,'action',h.action);
end;$$;

create or replace function site_admin_pilot.site_ssl_task_owned(p_authority_id uuid,p_slot_id uuid,p_task_id bigint)returns boolean language sql stable security invoker set search_path=''as $$
 select p_task_id between 1 and 9007199254740991 and exists(select 1 from site_admin_pilot.site_ssl_effects h join site_admin_pilot.site_ssl_attempts a on a.effect_id=h.effect_id
 where h.authority_id=p_authority_id and h.slot_id=p_slot_id and a.task_id=p_task_id and not exists(select 1 from site_admin_pilot.site_domain_ssl_bindings b where b.effect_id=h.effect_id));$$;

create or replace function site_admin_pilot.site_domain_ssl_admit(p_account_id uuid,p_actor_id uuid,p_launch_id uuid,p_expected_version integer,p_effect_id uuid,p_action text,p_proof jsonb)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare p_authority_id uuid;p_slot_id uuid;blocked jsonb;scope jsonb;d site_admin_pilot.site_ssl_domains%rowtype;h site_admin_pilot.site_ssl_effects%rowtype;a site_admin_pilot.site_ssl_attempts%rowtype;e site_admin_pilot.site_native_gateway_effects%rowtype;n integer;next_time timestamptz;permit uuid;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 scope=site_admin_pilot.site_domain_ssl_assert_scope(p_account_id,p_actor_id,p_launch_id,p_expected_version,p_effect_id,p_action,true,p_proof);
 p_authority_id=(scope->>'authorityId')::uuid;p_slot_id=(scope->>'slotId')::uuid;
 select * into d from site_admin_pilot.site_ssl_domains where registered_domain=scope->>'registeredDomain'for update;
 perform site_admin_pilot.site_ssl_expire_wire(d.registered_domain);
 select * into d from site_admin_pilot.site_ssl_domains where registered_domain=d.registered_domain;
 select * into h from site_admin_pilot.site_ssl_effects where effect_id=p_effect_id for update;
 if not found then raise exception 'SITE_SQL_SSL_TRACKING_REQUIRED';end if;
 if(h.authority_id,h.slot_id,h.action,h.hostname)is distinct from(p_authority_id,p_slot_id,p_action,scope->>'hostname')then raise exception 'SITE_SQL_SSL_SCOPE_CONFLICT';end if;
 select * into a from site_admin_pilot.site_ssl_attempts where effect_id=h.effect_id and generation=h.generation for update;
 select * into e from site_admin_pilot.site_native_gateway_effects where id=h.effect_id for update;
 if a.state='completed'then return site_admin_pilot.site_ssl_admission_dto(h,a,'completed');end if;
 if a.state in('accepted','unknown','known_rejected','dispatching')then return site_admin_pilot.site_ssl_admission_dto(h,a,'inspect',coalesce(a.safe_reason,'SSL_OUTCOME_INSPECTION_REQUIRED'));end if;
 if e.state='completed'then
  update site_admin_pilot.site_ssl_attempts set state='accepted',result=e.result,updated_at=clock_timestamp()where effect_id=h.effect_id and generation=h.generation returning * into a;
  return site_admin_pilot.site_ssl_admission_dto(h,a,'completed');
 end if;
 if e.state='unknown'then return site_admin_pilot.site_ssl_admission_dto(h,a,'inspect','SSL_LEGACY_OUTCOME_UNKNOWN');end if;
 if exists(select 1 from site_admin_pilot.site_ssl_effects other join site_admin_pilot.site_ssl_attempts x on x.effect_id=other.effect_id and x.generation=other.generation
  where other.registered_domain=h.registered_domain and other.hostname=h.hostname and other.effect_id<>h.effect_id and x.state in('dispatching','accepted','unknown','known_rejected'))then
  return site_admin_pilot.site_ssl_admission_dto(h,a,'deferred','SSL_HOSTNAME_UNRESOLVED',clock_timestamp()+interval '1 minute');
 end if;
 -- Accepted/unknown implicit issuance remains a global reservation even when
 -- its short HTTP wire lease expired. It is not freed by the attachment task.
 if exists(select 1 from site_admin_pilot.site_ssl_effects other join site_admin_pilot.site_ssl_attempts x on x.effect_id=other.effect_id and x.generation=other.generation
  where other.registered_domain=h.registered_domain and other.action='attach' and other.effect_id<>h.effect_id and x.state in('dispatching','accepted','unknown'))
 or exists(select 1 from site_admin_pilot.site_native_gateway_effects old_e join site_admin_pilot.site_sql_pool_slots old_s on old_s.id=old_e.slot_id
  join site_admin_pilot.site_sql_authorities old_a on old_a.id=old_s.authority_id join site_admin_pilot.site_sql_hosting_resources old_h on old_h.hosting_key=old_a.hosting_key
  where old_h.technical_domain=h.registered_domain and old_e.effect_key~':ovh:attach$'and old_e.state in('processing','unknown')and old_e.id<>h.effect_id
  and not exists(select 1 from site_admin_pilot.site_ssl_effects tracked where tracked.effect_id=old_e.id))then
  return site_admin_pilot.site_ssl_admission_dto(h,a,'deferred','SSL_IMPLICIT_ISSUANCE_UNRESOLVED',clock_timestamp()+interval '1 minute');
 end if;
 blocked=site_admin_pilot.site_ssl_network_barrier(h.effect_id);
 if blocked is not null then return site_admin_pilot.site_ssl_admission_dto(h,a,'deferred',blocked->>'reason',(blocked->>'notBefore')::timestamptz);end if;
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

create or replace function site_admin_pilot.site_domain_ssl_dispatch(p_account_id uuid,p_actor_id uuid,p_launch_id uuid,p_expected_version integer,p_effect_id uuid,p_action text,p_proof jsonb,p_permit_id uuid)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare p_authority_id uuid;p_slot_id uuid;blocked jsonb;scope jsonb;d site_admin_pilot.site_ssl_domains%rowtype;h site_admin_pilot.site_ssl_effects%rowtype;a site_admin_pilot.site_ssl_attempts%rowtype;n integer;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 scope=site_admin_pilot.site_domain_ssl_assert_scope(p_account_id,p_actor_id,p_launch_id,p_expected_version,p_effect_id,p_action,true,p_proof);
 p_authority_id=(scope->>'authorityId')::uuid;p_slot_id=(scope->>'slotId')::uuid;
 select * into d from site_admin_pilot.site_ssl_domains where registered_domain=scope->>'registeredDomain'for update;
 select * into h from site_admin_pilot.site_ssl_effects where effect_id=p_effect_id for update;
 select * into a from site_admin_pilot.site_ssl_attempts where effect_id=p_effect_id and generation=h.generation for update;
 if a.state is distinct from'not_dispatched'or p_permit_id is null or a.permit_id is distinct from p_permit_id or a.permit_expires_at<=clock_timestamp()
  or d.active_permit_id is distinct from p_permit_id or d.active_effect_id is distinct from p_effect_id then raise exception 'SITE_SQL_SSL_DISPATCH_REJECTED';end if;
 blocked=site_admin_pilot.site_ssl_network_barrier(h.effect_id);
 if blocked is not null then
  update site_admin_pilot.site_ssl_domains set active_effect_id=null,active_permit_id=null,active_permit_expires_at=null where registered_domain=d.registered_domain and active_permit_id=p_permit_id;
  return site_admin_pilot.site_ssl_admission_dto(h,a,'deferred',blocked->>'reason',(blocked->>'notBefore')::timestamptz)||jsonb_build_object('dispatchMarked',false);
 end if;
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

create or replace function site_admin_pilot.site_domain_ssl_finish(p_account_id uuid,p_actor_id uuid,p_launch_id uuid,p_expected_version integer,p_effect_id uuid,p_action text,p_proof jsonb,p_permit_id uuid,p_outcome text,p_result jsonb,p_safe_failure jsonb default null)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare scope jsonb;p_authority_id uuid;h site_admin_pilot.site_ssl_effects%rowtype;a site_admin_pilot.site_ssl_attempts%rowtype;d site_admin_pilot.site_ssl_domains%rowtype;w site_admin_pilot.site_ssl_dispatches%rowtype;
 retry_at timestamptz;http integer;reason text;task bigint;ack_id bigint;kind text;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 scope=site_admin_pilot.site_domain_ssl_assert_scope(p_account_id,p_actor_id,p_launch_id,p_expected_version,p_effect_id,p_action,false,null);p_authority_id=(scope->>'authorityId')::uuid;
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

create or replace function site_admin_pilot.site_domain_ssl_attachment_reconcile(p_account_id uuid,p_actor_id uuid,p_launch_id uuid,p_expected_version integer,p_effect_id uuid,p_action text,p_proof jsonb,p_expected_generation integer,p_verified_read jsonb,p_attachment jsonb,p_ssl jsonb)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare scope jsonb;p_authority_id uuid;p_slot_id uuid;h site_admin_pilot.site_ssl_effects%rowtype;a site_admin_pilot.site_ssl_attempts%rowtype;s site_admin_pilot.site_sql_pool_slots%rowtype;d site_admin_pilot.site_ssl_domains%rowtype;
 observed timestamptz;attach_task bigint;ssl_task bigint;attach_done boolean;certificate_created boolean;proved_no_implicit boolean;marker jsonb;native_result jsonb;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 scope=site_admin_pilot.site_domain_ssl_assert_scope(p_account_id,p_actor_id,p_launch_id,p_expected_version,p_effect_id,p_action,false,null);
 p_authority_id=(scope->>'authorityId')::uuid;p_slot_id=(scope->>'slotId')::uuid;
 select *into h from site_admin_pilot.site_ssl_effects where effect_id=p_effect_id;
 if not found or h.action<>'attach' or h.authority_id<>p_authority_id or h.slot_id<>p_slot_id then raise exception 'SITE_SQL_SSL_SCOPE_REJECTED';end if;
 select *into s from site_admin_pilot.site_sql_pool_slots where id=p_slot_id and authority_id=p_authority_id for update;
 if not found then raise exception 'SITE_SQL_SSL_SCOPE_REJECTED';end if;
 select *into d from site_admin_pilot.site_ssl_domains where registered_domain=h.registered_domain for update;
 perform 1 from site_admin_pilot.site_ssl_effects where effect_id=h.effect_id for update;
 select *into a from site_admin_pilot.site_ssl_attempts where effect_id=h.effect_id and generation=h.generation for update;
 if p_expected_generation is distinct from h.generation then raise exception 'SITE_SQL_SSL_GENERATION_CONFLICT';end if;
 -- An absence, task404 or foreign attachment can never prove completion.
 if jsonb_typeof(p_verified_read)is distinct from'object' or p_verified_read->>'technicalUrl'is distinct from h.technical_url
  or p_verified_read->>'providerOrigin'is distinct from'https://api.eu.ovhcloud.com/1.0' or p_verified_read->>'source'is distinct from'scoped_ovh_attachment_and_ssl_read'
  or coalesce(p_verified_read->>'attachmentHash','')!~'^[a-f0-9]{64}$' or coalesce(p_verified_read->>'sslHash','')!~'^[a-f0-9]{64}$'
  or coalesce(p_verified_read->>'proofHash','')!~'^[a-f0-9]{64}$' or jsonb_typeof(p_verified_read->'attachmentTaskDone')is distinct from'boolean'
  or jsonb_typeof(p_attachment)is distinct from'object' or p_attachment->>'domain'is distinct from h.hostname
  or p_attachment->>'path'is distinct from regexp_replace(s.placement->>'root','^.*/','') or p_attachment->>'status'is distinct from'created'
  or p_attachment->>'cdn'is distinct from'none' or p_attachment->>'ipLocation'is distinct from'FR' or jsonb_typeof(p_attachment->'ssl')is distinct from'boolean'
 then raise exception 'SITE_SQL_SSL_ATTACHMENT_READ_REJECTED';end if;
 begin observed=(p_verified_read->>'observedAt')::timestamptz;attach_task=(p_verified_read->>'attachmentTaskId')::bigint;ssl_task=(p_verified_read->>'sslTaskId')::bigint;attach_done=(p_verified_read->>'attachmentTaskDone')::boolean;
 exception when others then raise exception 'SITE_SQL_SSL_ATTACHMENT_READ_REJECTED';end;
 if not site_admin_pilot.site_sql_pool_observation_current(observed,180) or a.last_dispatch_at is null or observed<a.last_dispatch_at
  or attach_task is not null and attach_task not between 1 and 9007199254740991 or ssl_task is not null and ssl_task not between 1 and 9007199254740991
  or a.implicit_ssl_task_id is not null and ssl_task is not null and a.implicit_ssl_task_id<>ssl_task
  or a.task_id is distinct from attach_task or not exists(select 1 from site_admin_pilot.site_ssl_dispatches w where w.effect_id=h.effect_id and w.generation=h.generation and w.mutation_dispatched is distinct from false)
 then raise exception 'SITE_SQL_SSL_ATTACHMENT_READ_REJECTED';end if;
 if p_ssl is not null and p_ssl<>'null'::jsonb and(jsonb_typeof(p_ssl)is distinct from'object' or p_ssl->>'provider'is distinct from'LETSENCRYPT'
  or coalesce(p_ssl->>'status','')not in('created','creating','regenerating','deleting','importing'))then raise exception 'SITE_SQL_SSL_ATTACHMENT_READ_REJECTED';end if;
 if coalesce(p_ssl ? 'taskId',false) and(p_ssl->>'taskId')::bigint is distinct from ssl_task or not coalesce(p_ssl ? 'taskId',false)and ssl_task is not null then raise exception 'SITE_SQL_SSL_ATTACHMENT_READ_REJECTED';end if;
 if a.state not in('accepted','unknown','dispatching','completed')then raise exception 'SITE_SQL_SSL_ATTACHMENT_READ_REJECTED';end if;
 if a.state='completed'then return jsonb_build_object('effectId',h.effect_id,'generation',h.generation,'attemptState',a.state,'taskId',a.task_id,'sslTaskId',a.implicit_ssl_task_id,'result',a.result,'issuanceComplete',true);end if;
 certificate_created=coalesce(p_ssl->>'status'='created',false);
 -- This compound positive provider proof is deliberately stronger than SSL404.
 proved_no_implicit=not a.implicit_ssl_seen and p_attachment->'ssl'='false'::jsonb and(p_ssl is null or p_ssl='null'::jsonb)and a.task_id is not null and attach_done;
 marker=jsonb_build_object('attachmentReconciled',true,'attachment',p_attachment,'sslRequested',false,'sslObserved',p_attachment->'ssl','sslActivatedImplicitly',p_attachment->'ssl'='true'::jsonb);
 select result into native_result from site_admin_pilot.site_native_gateway_effects where id=h.effect_id for update;
 update site_admin_pilot.site_native_gateway_effects set state='completed',result=coalesce(native_result,marker),completed_at=coalesce(completed_at,clock_timestamp())where id=h.effect_id;
 update site_admin_pilot.site_ssl_attempts set state=case when certificate_created or proved_no_implicit then'completed'else'accepted'end,
  result=coalesce(result,native_result,marker),implicit_ssl_task_id=coalesce(ssl_task,implicit_ssl_task_id),implicit_ssl_seen=implicit_ssl_seen or(p_ssl is not null and p_ssl<>'null'::jsonb),read_proof=p_verified_read||jsonb_build_object('completedByPostconditions',certificate_created and not attach_done),
  safe_reason=case when certificate_created then'SSL_IMPLICIT_CERTIFICATE_CREATED'when proved_no_implicit then'SSL_IMPLICIT_NOT_REQUESTED_PROVED'else'SSL_IMPLICIT_ISSUANCE_PENDING'end,updated_at=clock_timestamp()
  where effect_id=h.effect_id and generation=h.generation returning *into a;
 if certificate_created or proved_no_implicit then
  update site_admin_pilot.site_ssl_domains set active_effect_id=null,active_permit_id=null,active_permit_expires_at=null where registered_domain=d.registered_domain and active_effect_id=h.effect_id and active_permit_id=a.permit_id;
 end if;
 return jsonb_build_object('effectId',h.effect_id,'generation',h.generation,'attemptState',a.state,'taskId',a.task_id,'sslTaskId',a.implicit_ssl_task_id,'result',coalesce(native_result,marker),'issuanceComplete',a.state='completed');
end;$$;

create or replace function site_admin_pilot.site_domain_ssl_reconcile(p_account_id uuid,p_actor_id uuid,p_launch_id uuid,p_expected_version integer,p_effect_id uuid,p_action text,p_proof jsonb,p_expected_generation integer,p_verified_read jsonb,p_result jsonb default null)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare scope jsonb;p_authority_id uuid;p_slot_id uuid;h site_admin_pilot.site_ssl_effects%rowtype;a site_admin_pilot.site_ssl_attempts%rowtype;d site_admin_pilot.site_ssl_domains%rowtype;s site_admin_pilot.site_sql_pool_slots%rowtype;e site_admin_pilot.site_native_gateway_effects%rowtype;
 observed timestamptz;status text;read_task bigint;done boolean;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 scope=site_admin_pilot.site_domain_ssl_assert_scope(p_account_id,p_actor_id,p_launch_id,p_expected_version,p_effect_id,p_action,false,null);
 p_authority_id=(scope->>'authorityId')::uuid;p_slot_id=(scope->>'slotId')::uuid;
 select * into s from site_admin_pilot.site_sql_pool_slots where id=p_slot_id and authority_id=p_authority_id for update;
 if not found then raise exception 'SITE_SQL_SSL_SCOPE_REJECTED';end if;
 select * into h from site_admin_pilot.site_ssl_effects where effect_id=p_effect_id and authority_id=p_authority_id and slot_id=s.id;
 if not found then raise exception 'SITE_SQL_SSL_SCOPE_REJECTED';end if;
 select * into d from site_admin_pilot.site_ssl_domains where registered_domain=h.registered_domain for update;
 perform 1 from site_admin_pilot.site_ssl_effects where effect_id=h.effect_id for update;
 select * into a from site_admin_pilot.site_ssl_attempts where effect_id=h.effect_id and generation=h.generation for update;
 if p_expected_generation is distinct from h.generation then raise exception 'SITE_SQL_SSL_GENERATION_CONFLICT';end if;
 if jsonb_typeof(p_verified_read)is distinct from'object'or p_verified_read->>'technicalUrl'is distinct from h.technical_url
  or p_verified_read->>'providerOrigin'is distinct from'https://api.eu.ovhcloud.com/1.0'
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
 if h.action='attach'and status<>'absent'then raise exception 'SITE_SQL_SSL_ATTACHMENT_READ_REJECTED';end if;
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
 if h.action='sslcreate'and status in('creating','regenerating')then
  update site_admin_pilot.site_ssl_attempts set state='accepted',implicit_ssl_seen=true,read_proof=p_verified_read,updated_at=clock_timestamp()where effect_id=h.effect_id and generation=h.generation returning *into a;
 end if;
 if status in('creating','regenerating')and read_task is not null then
  update site_admin_pilot.site_ssl_attempts set task_id=coalesce(task_id,read_task),read_proof=p_verified_read,updated_at=clock_timestamp()where effect_id=h.effect_id and generation=h.generation returning * into a;
 else update site_admin_pilot.site_ssl_attempts set read_proof=p_verified_read,updated_at=clock_timestamp()where effect_id=h.effect_id and generation=h.generation returning * into a;end if;
 return site_admin_pilot.site_ssl_admission_dto(h,a,'inspect',case when status='absent'then'SSL_ABSENCE_NOT_NO_EFFECT'when h.action='regenerate'and status='created'then'SSL_OWNED_TASK_REQUIRED'else'SSL_PROVIDER_PENDING'end);
end;$$;


create function site_admin_pilot.site_domain_ssl_status(p_account_id uuid,p_actor_id uuid,p_launch_id uuid,p_expected_version integer,p_effect_id uuid,p_action text,p_proof jsonb)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare scope jsonb;h site_admin_pilot.site_ssl_effects%rowtype;a site_admin_pilot.site_ssl_attempts%rowtype;
begin
 scope=site_admin_pilot.site_domain_ssl_assert_scope(p_account_id,p_actor_id,p_launch_id,p_expected_version,p_effect_id,p_action,false,null);
 select *into h from site_admin_pilot.site_ssl_effects where effect_id=p_effect_id;
 select *into a from site_admin_pilot.site_ssl_attempts where effect_id=h.effect_id and generation=h.generation;
 return site_admin_pilot.site_ssl_admission_dto(h,a,case when a.state='completed'then'completed'when a.state='not_dispatched'then'deferred'else'inspect'end,a.safe_reason)
 ||jsonb_build_object('effectId',h.effect_id,'action',h.action,'sslTaskId',a.implicit_ssl_task_id);
end;$$;



do $$declare f record;begin
 for f in select p.oid::regprocedure name from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='site_admin_pilot'and(p.proname like 'site_domain_ssl_%'or p.proname='site_ssl_network_barrier')loop
  execute 'revoke all on function '||f.name||' from public,anon,authenticated';execute 'grant execute on function '||f.name||' to service_role';
 end loop;
end;$$;
comment on table site_admin_pilot.site_domain_ssl_bindings is 'Pilot only, invoker/service-only. Professional aliases retain account ownership and ready assignment; native hostname guards and technical TLS cache remain separate.';
