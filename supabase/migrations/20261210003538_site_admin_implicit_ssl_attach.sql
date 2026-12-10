-- Additive private pilot-only correction: OVH attachment may issue SSL despite ssl:false.
-- No provider request, configuration activation, resource or customer write occurs here.
alter table site_admin_pilot.site_ssl_effects drop constraint site_ssl_effects_action_check;
alter table site_admin_pilot.site_ssl_effects add constraint site_ssl_effects_action_check check(action in('attach','sslcreate','regenerate'));
alter table site_admin_pilot.site_ssl_attempts add column implicit_ssl_task_id bigint check(implicit_ssl_task_id between 1 and 9007199254740991),add column implicit_ssl_seen boolean not null default false;
create or replace function site_admin_pilot.site_ssl_assert_scope(p_authority_id uuid,p_effect_id uuid,p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer,p_action text)returns jsonb language plpgsql security invoker set search_path=''as $$
declare s site_admin_pilot.site_sql_pool_slots%rowtype;a site_admin_pilot.site_sql_authorities%rowtype;h site_admin_pilot.site_sql_hosting_resources%rowtype;e site_admin_pilot.site_native_gateway_effects%rowtype;url text;host text;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 perform site_admin_pilot.site_native_gateway_assert_lease(p_authority_id,p_slot_id,p_epoch,p_fence,p_expected_version,false);
 select * into s from site_admin_pilot.site_sql_pool_slots where id=p_slot_id;
 select * into a from site_admin_pilot.site_sql_authorities where id=p_authority_id;
 select * into h from site_admin_pilot.site_sql_hosting_resources where hosting_key=a.hosting_key;
 url=s.placement->>'technicalUrl';host='s-'||replace(s.id::text,'-','')||'.'||h.technical_domain;
 if p_action not in('attach','sslcreate','regenerate')or s.kind<>'provision_blank'or h.state<>'verified'
  or url is distinct from 'https://'||host||'/'or s.placement->>'hostingKey'is distinct from h.hosting_key
  or not exists(select 1 from site_admin_pilot.site_ssl_domains where registered_domain=h.technical_domain)
 then raise exception 'SITE_SQL_SSL_SCOPE_REJECTED';end if;
 select * into e from site_admin_pilot.site_native_gateway_effects where id=p_effect_id;
 if not found or e.authority_id<>a.id or e.slot_id is distinct from s.id or e.operation<>'ovh'
  or e.effect_key is distinct from s.operation_id::text||':ovh:'||p_action then raise exception 'SITE_SQL_SSL_SCOPE_REJECTED';end if;
 return jsonb_build_object('registeredDomain',h.technical_domain,'hostname',host,'technicalUrl',url);
end;$$;
create or replace function site_admin_pilot.site_ssl_begin(p_authority_id uuid,p_request_id text,p_request_hash text,p_effect_key text,p_payload_hash text,p_operation text,p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer,p_action text)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare claim jsonb;scope jsonb;h site_admin_pilot.site_ssl_effects%rowtype;s site_admin_pilot.site_sql_pool_slots%rowtype;a site_admin_pilot.site_sql_authorities%rowtype;hosting site_admin_pilot.site_sql_hosting_resources%rowtype;host text;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 perform site_admin_pilot.site_native_gateway_assert_lease(p_authority_id,p_slot_id,p_epoch,p_fence,p_expected_version,false);
 if p_operation is distinct from'ovh'or p_action not in('attach','sslcreate','regenerate')then raise exception 'SITE_SQL_SSL_SCOPE_REJECTED';end if;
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
create or replace function site_admin_pilot.site_native_gateway_finish(p_authority_id uuid,p_effect_id uuid,p_state text,p_result jsonb)returns boolean language plpgsql security invoker set search_path=''as $$
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 if exists(select 1 from site_admin_pilot.site_native_gateway_effects e where e.id=p_effect_id and e.authority_id=p_authority_id and(e.effect_key~':ovh:(attach|sslcreate|regenerate)$'or exists(select 1 from site_admin_pilot.site_ssl_effects h where h.effect_id=e.id)))then raise exception 'SITE_SQL_SSL_PROTOCOL_REQUIRED';end if;
 return site_admin_pilot.site_ssl_before_gateway_finish(p_authority_id,p_effect_id,p_state,p_result);
end;$$;
create or replace function site_admin_pilot.site_ssl_admit(p_authority_id uuid,p_effect_id uuid,p_slot_id uuid,p_epoch integer,p_fence uuid,p_expected_version integer,p_action text)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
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
create function site_admin_pilot.site_ssl_attachment_status(p_authority_id uuid,p_slot_id uuid)returns jsonb language plpgsql stable security invoker set search_path=''as $$
declare h site_admin_pilot.site_ssl_effects%rowtype;a site_admin_pilot.site_ssl_attempts%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 select *into h from site_admin_pilot.site_ssl_effects where authority_id=p_authority_id and slot_id=p_slot_id and action='attach';
 if not found then return null;end if;
 select *into a from site_admin_pilot.site_ssl_attempts where effect_id=h.effect_id and generation=h.generation;
 return jsonb_build_object('effectId',h.effect_id,'generation',h.generation,'attemptState',a.state,'taskId',a.task_id,'sslTaskId',a.implicit_ssl_task_id,'result',a.result,'notBefore',a.not_before);
end;$$;

create function site_admin_pilot.site_ssl_attachment_reconcile(p_authority_id uuid,p_effect_id uuid,p_slot_id uuid,p_expected_generation integer,p_verified_read jsonb,p_attachment jsonb,p_ssl jsonb)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
declare h site_admin_pilot.site_ssl_effects%rowtype;a site_admin_pilot.site_ssl_attempts%rowtype;s site_admin_pilot.site_sql_pool_slots%rowtype;d site_admin_pilot.site_ssl_domains%rowtype;
 observed timestamptz;attach_task bigint;ssl_task bigint;attach_done boolean;certificate_created boolean;proved_no_implicit boolean;marker jsonb;native_result jsonb;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 perform 1 from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select *into h from site_admin_pilot.site_ssl_effects where effect_id=p_effect_id;
 if not found or h.action<>'attach' or h.authority_id<>p_authority_id or h.slot_id<>p_slot_id then raise exception 'SITE_SQL_SSL_SCOPE_REJECTED';end if;
 select *into s from site_admin_pilot.site_sql_pool_slots where id=p_slot_id and authority_id=p_authority_id for update;
 if not found or h.technical_url is distinct from s.placement->>'technicalUrl' then raise exception 'SITE_SQL_SSL_SCOPE_REJECTED';end if;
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

revoke all on function site_admin_pilot.site_ssl_attachment_status(uuid,uuid),site_admin_pilot.site_ssl_attachment_reconcile(uuid,uuid,uuid,integer,jsonb,jsonb,jsonb)from public,anon,authenticated;
grant execute on function site_admin_pilot.site_ssl_attachment_status(uuid,uuid),site_admin_pilot.site_ssl_attachment_reconcile(uuid,uuid,uuid,integer,jsonb,jsonb,jsonb)to service_role;
comment on column site_admin_pilot.site_ssl_attempts.implicit_ssl_task_id is 'Certificate issuance task from scoped SSL GET only. task_id remains the distinct attachment task for action attach.';

