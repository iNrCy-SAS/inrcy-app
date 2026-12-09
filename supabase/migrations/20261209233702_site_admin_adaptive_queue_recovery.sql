-- Additive adaptive worker queue. Both pilot CHECKs and all public permissions remain unchanged.
BEGIN;
ALTER TABLE site_admin_pilot.site_sql_authorities DROP CONSTRAINT site_sql_authorities_max_parallel_check;
ALTER TABLE site_admin_pilot.site_sql_authorities ADD CONSTRAINT site_sql_authorities_max_parallel_check CHECK(max_parallel BETWEEN 1 AND 16);
ALTER TABLE site_admin_pilot.site_sql_pool_policy DROP CONSTRAINT site_sql_pool_policy_global_max_parallel_check;
ALTER TABLE site_admin_pilot.site_sql_pool_policy ADD CONSTRAINT site_sql_pool_policy_global_max_parallel_check CHECK(global_max_parallel BETWEEN 1 AND 32);
ALTER TABLE site_admin_pilot.site_sql_pool_policy DROP CONSTRAINT site_sql_pool_policy_publication_max_parallel_check;
ALTER TABLE site_admin_pilot.site_sql_pool_policy ADD CONSTRAINT site_sql_pool_policy_publication_max_parallel_check CHECK(publication_max_parallel BETWEEN 1 AND 32);
ALTER TABLE site_admin_pilot.site_sql_pool_publication_claims DROP CONSTRAINT site_sql_pool_publication_claims_jobs_check;
ALTER TABLE site_admin_pilot.site_sql_pool_publication_claims ADD CONSTRAINT site_sql_pool_publication_claims_jobs_check CHECK(jsonb_typeof(jobs)='array' AND jsonb_array_length(jobs)<=16);
create or replace function site_admin_pilot.site_sql_pool_configure_runtime(p_authority_id uuid,p_expected_version integer,p_request_id uuid,p_approved_by uuid,p_configuration jsonb,p_evidence_hash text)returns jsonb language plpgsql security invoker set search_path=''set lock_timeout='2s'as $$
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
  or p_configuration->'provisioningEnabled'not in('true'::jsonb,'false'::jsonb)or coalesce(p_configuration->>'maxParallel','')!~'^(?:[1-9]|1[0-6])$'
  then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 begin memory_limit=(p_configuration->>'memoryLimitBytes')::bigint;memory_headroom=(p_configuration->>'memoryHeadroomBytes')::bigint;worker_memory=(p_configuration->>'workerMemoryBudgetBytes')::bigint;
  conn_limit=(p_configuration->>'connectionLimit')::integer;conn_headroom=(p_configuration->>'connectionHeadroom')::integer;worker_conn=(p_configuration->>'workerConnectionBudget')::integer;
  enabled=(p_configuration->>'provisioningEnabled')::boolean;parallel=(p_configuration->>'maxParallel')::integer;
 exception when others then raise exception 'SITE_SQL_INVALID_REQUEST';end;
 if memory_headroom>=memory_limit or conn_headroom>=conn_limit or worker_memory<0 or worker_conn<=0 or enabled and(worker_memory is null or worker_conn is null)then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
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
create or replace function site_admin_pilot.site_sql_pool_set_policy(p_expected_version integer,p_target_free_slots integer,p_global_max_parallel integer,p_minimum_free_ready integer default 10)returns jsonb language plpgsql security invoker set search_path=''as $$
declare p site_admin_pilot.site_sql_pool_policy%rowtype;
begin
 perform site_admin_pilot.assert_admin_scope('636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid,'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid);
 select * into p from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 if not found or p.version is distinct from p_expected_version then raise exception 'SITE_SQL_CONFLICT';end if;
 if p_target_free_slots is null or p_target_free_slots not between 50 and 1000 or p_minimum_free_ready is null or p_minimum_free_ready not between 10 and p_target_free_slots
  or p_global_max_parallel is null or p_global_max_parallel not between 1 and 32 then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 update site_admin_pilot.site_sql_pool_policy set target_free_slots=p_target_free_slots,minimum_free_ready=p_minimum_free_ready,global_max_parallel=p_global_max_parallel,version=version+1,updated_at=clock_timestamp()where id=1 returning * into p;
 return jsonb_build_object('version',p.version,'targetFreeSlots',p.target_free_slots,'minimumFreeReady',p.minimum_free_ready,'globalMaxParallel',p.global_max_parallel);
end;$$;
create or replace function site_admin_pilot.site_sql_pool_active_work()returns table(authority_id uuid,kind text)language sql stable security invoker set search_path=''as $$
 select s.authority_id,'native'::text from site_admin_pilot.site_sql_pool_slots s
  where s.phase in('provisioning','verifying','reconciling')
 union all
 select p.authority_id,'publication'::text from site_admin_pilot.site_creation_publication_permits p
  where p.status in('leased','unknown');
$$;
create or replace function site_admin_pilot.site_sql_pool_worker_admission(p_authority_id uuid,p_add_workers integer default 0)returns boolean language sql stable security invoker set search_path=''as $$
 select coalesce((select p_add_workers>=0 and w.local_n+p_add_workers<=a.max_parallel
  and w.global_n+p_add_workers<=p.global_max_parallel
  from site_admin_pilot.site_sql_authorities a cross join site_admin_pilot.site_sql_pool_policy p
  cross join lateral(select count(*)filter(where x.authority_id IN(SELECT aa.id FROM site_admin_pilot.site_sql_authorities aa WHERE aa.hosting_key=a.hosting_key))local_n,count(*)global_n from site_admin_pilot.site_sql_pool_active_work()x)w
  where a.id=p_authority_id and p.id=1),false);
$$;

CREATE FUNCTION site_admin_pilot.site_admin_pool_concurrency_available(p_authority_id uuid,p_recover_slot_id uuid DEFAULT null) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT coalesce((SELECT w.host_n<limits.host_limit AND w.global_n<p.global_max_parallel
 FROM site_admin_pilot.site_sql_authorities a CROSS JOIN site_admin_pilot.site_sql_pool_policy p
 CROSS JOIN LATERAL(SELECT min(aa.max_parallel)host_limit FROM site_admin_pilot.site_sql_authorities aa WHERE aa.hosting_key=a.hosting_key AND aa.state='verified')limits
 CROSS JOIN LATERAL(SELECT count(*)FILTER(WHERE aa.hosting_key=a.hosting_key)host_n,count(*)global_n FROM(
  SELECT s.authority_id FROM site_admin_pilot.site_sql_pool_slots s WHERE s.phase IN('provisioning','verifying','reconciling') AND(p_recover_slot_id IS NULL OR s.id<>p_recover_slot_id)
  UNION ALL SELECT z.authority_id FROM site_admin_pilot.site_creation_publication_permits z WHERE z.status IN('leased','unknown'))work JOIN site_admin_pilot.site_sql_authorities aa ON aa.id=work.authority_id)w
 WHERE a.id=p_authority_id AND p.id=1),false);$$;

CREATE OR REPLACE FUNCTION site_admin_pilot.site_admin_pool_prepare(p_account_id uuid,p_actor_id uuid,p_demand_id uuid,p_authority_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE d site_admin_pilot.site_sql_pool_demands%rowtype;a site_admin_pilot.site_sql_authorities%rowtype;
 r site_admin_pilot.site_admin_pool_runs%rowtype;s site_admin_pilot.site_sql_pool_slots%rowtype;sid uuid;
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 IF p_demand_id IS NULL OR p_authority_id IS NULL THEN RAISE EXCEPTION 'SITE_SQL_INVALID_REQUEST';END IF;
 -- The existing policy lock serializes every instance; no in-memory-only lock.
 PERFORM 1 FROM site_admin_pilot.site_sql_pool_policy WHERE id=1 FOR UPDATE NOWAIT;
 IF NOT FOUND THEN RAISE EXCEPTION 'SITE_SQL_STORAGE_UNAVAILABLE';END IF;
 SELECT * INTO d FROM site_admin_pilot.site_sql_pool_demands WHERE id=p_demand_id AND account_id=p_account_id AND actor_id=p_actor_id FOR UPDATE;
 IF NOT FOUND OR NOT site_admin_pilot.site_sql_pool_demand_eligible(p_account_id,p_actor_id) THEN RAISE EXCEPTION 'SITE_ADMIN_PILOT_SCOPE_DENIED' USING ERRCODE='42501';END IF;
 IF d.status='reserved' OR EXISTS(SELECT 1 FROM site_admin_pilot.site_wordpress_connections WHERE account_id=p_account_id) THEN RETURN jsonb_build_object('status','idle','slotId',null);END IF;
 IF d.status<>'waiting' THEN RAISE EXCEPTION 'SITE_SQL_CONFLICT';END IF;
 SELECT * INTO a FROM site_admin_pilot.site_sql_authorities WHERE id=p_authority_id AND state='verified' AND tls_verified FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SITE_SQL_AUTHORITY_REQUIRED';END IF;
 SELECT * INTO r FROM site_admin_pilot.site_admin_pool_runs WHERE demand_id=d.id;
 IF FOUND THEN
  IF r.account_id<>p_account_id OR r.actor_id<>p_actor_id OR r.demand_id<>d.id OR r.authority_id<>a.id THEN RAISE EXCEPTION 'SITE_SQL_CONFLICT';END IF;
  SELECT * INTO s FROM site_admin_pilot.site_sql_pool_slots WHERE id=r.slot_id AND authority_id=a.id;
  IF NOT FOUND OR s.phase='blocked' THEN RAISE EXCEPTION 'SITE_SQL_RECONCILIATION_REQUIRED';END IF;
  RETURN jsonb_build_object('status',CASE WHEN s.phase='ready' THEN 'ready' ELSE 'planned' END,'slotId',s.id);
 END IF;
 -- Existing allocatable stock wins over any new infrastructure.
 IF EXISTS(SELECT 1 FROM site_admin_pilot.site_wordpress_pool u WHERE site_admin_pilot.site_sql_pool_common_eligible(u.id,true)
  AND NOT EXISTS(SELECT 1 FROM site_admin_pilot.site_wordpress_pool_assignments x WHERE x.pool_id=u.id AND x.status IN('reserved','assigned'))) THEN
  RETURN jsonb_build_object('status','ready','slotId',null);
 END IF;
 IF NOT site_admin_pilot.site_admin_pool_concurrency_available(a.id,null) THEN RETURN jsonb_build_object('status','busy','slotId',null);END IF;
 SELECT * INTO s FROM site_admin_pilot.site_sql_pool_slots WHERE authority_id=a.id AND phase IN('queued','provisioning','verifying','reconciling')
  AND NOT EXISTS(SELECT 1 FROM site_admin_pilot.site_admin_pool_runs occupied WHERE occupied.slot_id=site_sql_pool_slots.id)
  ORDER BY created_at,id LIMIT 1 FOR UPDATE;
 IF FOUND THEN sid=s.id;
 ELSE
  -- Keep the exact existing RAM, connection, disk, freshness and opt-in gates.
  IF NOT site_admin_pilot.site_sql_pool_capacity(a.id,1) THEN RAISE EXCEPTION 'SITE_SQL_CAPACITY_UNAVAILABLE';END IF;
  sid=gen_random_uuid();
  IF EXISTS(SELECT 1 FROM site_admin_pilot.site_sql_pool_slots WHERE authority_id=a.id AND database_user='inrcy_s_'||substr(replace(sid::text,'-',''),1,8)) THEN RAISE EXCEPTION 'SITE_SQL_NAMESPACE_COLLISION';END IF;
  INSERT INTO site_admin_pilot.site_sql_pool_slots(id,authority_id,prefix,schema_name,database_user,sql_credential_policy_version,budget_bytes,table_budget)
   VALUES(sid,a.id,'inrcy_pool_'||substr(replace(sid::text,'-',''),1,10)||'_','inrcy_site_'||substr(replace(sid::text,'-',''),1,10),'inrcy_s_'||substr(replace(sid::text,'-',''),1,8),2,a.slot_budget_bytes,a.slot_table_budget);
 END IF;
 INSERT INTO site_admin_pilot.site_admin_pool_runs(account_id,actor_id,demand_id,authority_id,slot_id) VALUES(p_account_id,p_actor_id,d.id,a.id,sid);
 RETURN jsonb_build_object('status','planned','slotId',sid);
EXCEPTION WHEN lock_not_available THEN RETURN jsonb_build_object('status','busy','slotId',null);
END;$$;
CREATE OR REPLACE FUNCTION site_admin_pilot.site_admin_pool_claim(p_account_id uuid,p_actor_id uuid,p_demand_id uuid,p_authority_id uuid,p_slot_id uuid,p_worker_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE s site_admin_pilot.site_sql_pool_slots%rowtype;c site_admin_pilot.site_sql_pool_claims%rowtype;
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 IF p_worker_id IS NULL OR p_slot_id IS NULL THEN RAISE EXCEPTION 'SITE_SQL_INVALID_REQUEST';END IF;
 PERFORM 1 FROM site_admin_pilot.site_sql_pool_policy WHERE id=1 FOR UPDATE NOWAIT;
 IF NOT EXISTS(SELECT 1 FROM site_admin_pilot.site_admin_pool_runs r JOIN site_admin_pilot.site_sql_pool_demands d ON d.id=r.demand_id
  WHERE r.account_id=p_account_id AND r.actor_id=p_actor_id AND r.demand_id=p_demand_id AND r.authority_id=p_authority_id AND r.slot_id=p_slot_id
  AND d.account_id=p_account_id AND d.actor_id=p_actor_id AND d.status='waiting') THEN RAISE EXCEPTION 'SITE_SQL_CONFLICT';END IF;
 IF NOT site_admin_pilot.site_sql_pool_demand_eligible(p_account_id,p_actor_id) THEN RAISE EXCEPTION 'SITE_ADMIN_PILOT_SCOPE_DENIED' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM site_admin_pilot.site_sql_authorities WHERE id=p_authority_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SITE_SQL_AUTHORITY_REQUIRED';END IF;
 SELECT * INTO s FROM site_admin_pilot.site_sql_pool_slots WHERE id=p_slot_id AND authority_id=p_authority_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SITE_SQL_CONFLICT';END IF;
 SELECT * INTO c FROM site_admin_pilot.site_sql_pool_claims WHERE worker_id=p_worker_id;
 IF FOUND THEN
  IF c.slot_id<>s.id OR c.epoch<>s.epoch OR c.fence<>s.fence OR s.phase='blocked' OR s.phase<>'ready' AND s.lease_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'SITE_SQL_LEASE_CONFLICT';END IF;
  RETURN site_admin_pilot.site_sql_pool_slot_dto(s);
 END IF;
 IF s.phase='ready' THEN RETURN null;END IF;
 IF s.phase='blocked' THEN RAISE EXCEPTION 'SITE_SQL_RECONCILIATION_REQUIRED';END IF;
 -- Expiry is not proof the native process stopped. Reconcile this same slot;
 -- never admit another slot on its hosting while an outcome is unsettled.
 IF s.lease_expires_at>clock_timestamp() THEN RETURN null;END IF;
 IF NOT site_admin_pilot.site_admin_pool_concurrency_available(p_authority_id,s.id) THEN RETURN null;END IF;
 IF NOT site_admin_pilot.site_sql_pool_worker_admission(p_authority_id,CASE WHEN s.phase='queued' THEN 1 ELSE 0 END) THEN RETURN null;END IF;
 IF NOT site_admin_pilot.site_sql_pool_capacity(p_authority_id,0) OR NOT site_admin_pilot.site_sql_pool_worker_capacity(p_authority_id,CASE WHEN s.phase='queued' THEN 1 ELSE 0 END) THEN RAISE EXCEPTION 'SITE_SQL_CAPACITY_UNAVAILABLE';END IF;
 IF s.phase NOT IN('queued','provisioning','verifying','reconciling') OR s.next_attempt_at>clock_timestamp() THEN RETURN null;END IF;
 UPDATE site_admin_pilot.site_sql_pool_slots SET phase=CASE WHEN s.phase='queued' THEN 'provisioning' ELSE 'reconciling' END,
  epoch=epoch+1,fence=gen_random_uuid(),worker_id=p_worker_id,lease_expires_at=clock_timestamp()+interval '2 minutes',version=version+1,updated_at=clock_timestamp()
  WHERE id=s.id RETURNING * INTO s;
 INSERT INTO site_admin_pilot.site_sql_pool_claims(worker_id,slot_id,epoch,fence) VALUES(p_worker_id,s.id,s.epoch,s.fence);
 RETURN site_admin_pilot.site_sql_pool_slot_dto(s);
EXCEPTION WHEN lock_not_available THEN RETURN null;
END;$$;
create or replace function site_admin_pilot.site_admin_pool_prepare_next(p_account_id uuid,p_actor_id uuid,p_authority_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE d site_admin_pilot.site_sql_pool_demands%rowtype;r jsonb;
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 IF p_authority_id IS NULL THEN RAISE EXCEPTION 'SITE_SQL_AUTHORITY_REQUIRED';END IF;
 PERFORM 1 FROM site_admin_pilot.site_sql_pool_policy WHERE id=1 FOR UPDATE NOWAIT;
 IF NOT site_admin_pilot.site_sql_pool_capacity(p_authority_id,0) THEN
  RETURN jsonb_build_object('status','waiting_capacity','slotId',null);
 END IF;
 SELECT dd.* INTO d FROM site_admin_pilot.site_sql_pool_demands dd LEFT JOIN site_admin_pilot.site_admin_pool_runs rr ON rr.demand_id=dd.id
 LEFT JOIN site_admin_pilot.site_sql_pool_slots own_slot ON own_slot.id=rr.slot_id
 WHERE dd.status='waiting' AND site_admin_pilot.site_sql_pool_demand_eligible(dd.account_id,dd.actor_id)
  AND(rr.demand_id IS NULL OR rr.authority_id=p_authority_id AND own_slot.phase<>'blocked'
   AND(own_slot.phase='ready' OR own_slot.lease_expires_at IS NULL OR own_slot.lease_expires_at<=clock_timestamp()))
  AND NOT EXISTS(SELECT 1 FROM site_admin_pilot.site_wordpress_connections c WHERE c.account_id=dd.account_id)
  AND NOT EXISTS(SELECT 1 FROM site_admin_pilot.site_wordpress_pool_assignments a WHERE a.account_id=dd.account_id AND a.status IN('reserved','assigned'))
 ORDER BY CASE WHEN rr.demand_id IS NULL THEN 1 ELSE 0 END,dd.created_at,dd.id LIMIT 1 FOR UPDATE OF dd SKIP LOCKED;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','idle','slotId',null);END IF;
 -- Re-read authorization for the selected durable request, never just the caller.
 PERFORM site_admin_pilot.assert_admin_scope(d.account_id,d.actor_id);
 BEGIN r=site_admin_pilot.site_admin_pool_prepare(d.account_id,d.actor_id,d.id,p_authority_id);
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM='SITE_SQL_CAPACITY_UNAVAILABLE' THEN RETURN jsonb_build_object('status','waiting_capacity','slotId',null);END IF;RAISE;
 END;
 RETURN r||jsonb_build_object('accountId',d.account_id,'actorId',d.actor_id,'demandId',d.id,'authorityId',p_authority_id);
EXCEPTION WHEN lock_not_available THEN RETURN jsonb_build_object('status','busy','slotId',null);
END;$$;

CREATE FUNCTION site_admin_pilot.site_admin_pool_claim_next(p_account_id uuid,p_actor_id uuid,p_authority_id uuid,p_worker_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE plan jsonb;job jsonb;prior site_admin_pilot.site_admin_pool_runs%rowtype;
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 IF p_worker_id IS NULL THEN RAISE EXCEPTION 'SITE_SQL_INVALID_REQUEST';END IF;
 PERFORM 1 FROM site_admin_pilot.site_sql_pool_policy WHERE id=1 FOR UPDATE NOWAIT;
 SELECT r.* INTO prior FROM site_admin_pilot.site_admin_pool_runs r JOIN site_admin_pilot.site_sql_pool_claims c ON c.slot_id=r.slot_id WHERE c.worker_id=p_worker_id;
 IF FOUND THEN
  IF prior.account_id<>p_account_id OR prior.actor_id<>p_actor_id OR prior.authority_id<>p_authority_id THEN RAISE EXCEPTION 'SITE_SQL_CONFLICT';END IF;
  plan=jsonb_build_object('status','planned','accountId',prior.account_id,'actorId',prior.actor_id,'demandId',prior.demand_id,'authorityId',prior.authority_id,'slotId',prior.slot_id);
 ELSE plan=site_admin_pilot.site_admin_pool_prepare_next(p_account_id,p_actor_id,p_authority_id);END IF;
 IF plan->>'status'<>'planned' THEN RETURN jsonb_build_object('status',plan->>'status','plan',plan,'job',null);END IF;
 job=site_admin_pilot.site_admin_pool_claim((plan->>'accountId')::uuid,(plan->>'actorId')::uuid,(plan->>'demandId')::uuid,p_authority_id,(plan->>'slotId')::uuid,p_worker_id);
 RETURN jsonb_build_object('status',CASE WHEN job IS NULL THEN 'busy' ELSE 'claimed' END,'plan',plan,'job',job);
EXCEPTION WHEN lock_not_available THEN RETURN jsonb_build_object('status','busy','plan',null,'job',null);
END;$$;

create or replace function site_admin_pilot.site_admin_pool_publication_claim(p_account_id uuid,p_actor_id uuid,p_worker_id uuid,p_limit integer default 2) returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' as $$
declare p site_admin_pilot.site_sql_pool_policy%rowtype;j site_admin_pilot.site_sql_pool_publication_jobs%rowtype;c site_admin_pilot.site_sql_pool_publication_claims%rowtype;
 e jsonb;result jsonb='[]'::jsonb;journal jsonb='[]'::jsonb;n integer;available integer;
begin
 perform site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 if p_worker_id is null or p_limit is null or p_limit not between 1 and 16 then raise exception 'SITE_SQL_INVALID_REQUEST';end if;
 select * into p from site_admin_pilot.site_sql_pool_policy where id=1 for update;
 select * into c from site_admin_pilot.site_sql_pool_publication_claims where worker_id=p_worker_id;
 if found then
  for e in select value from jsonb_array_elements(c.jobs)loop
   select * into j from site_admin_pilot.site_sql_pool_publication_jobs where demand_id=(e->>'demandId')::uuid;
   if not found or not exists(select 1 from site_admin_pilot.site_sql_pool_demands own where own.id=j.demand_id and own.account_id=p_account_id and own.actor_id=p_actor_id and own.publication_idempotency_key is not null and own.project is not null) or j.epoch is distinct from(e->>'epoch')::integer or j.fence is distinct from(e->>'fence')::uuid
    or j.status='processing' and j.lease_expires_at<=clock_timestamp()then raise exception 'SITE_SQL_LEASE_CONFLICT';end if;
   if j.status='processing' then result=result||jsonb_build_array(site_admin_pilot.site_sql_pool_publication_dto(j));end if;
  end loop;
  return result;
 end if;
 select count(*) into n from site_admin_pilot.site_sql_pool_publication_jobs where status='processing' and lease_expires_at>clock_timestamp();
 available=least(p_limit,greatest(0,p.publication_max_parallel-n));
 for j in select jj.* from site_admin_pilot.site_sql_pool_publication_jobs jj join site_admin_pilot.site_sql_pool_demands d on d.id=jj.demand_id
  join site_admin_pilot.site_wordpress_pool_assignments a on a.id=d.assignment_id and a.account_id=d.account_id and a.status in('reserved','assigned')
  where d.account_id=p_account_id and d.actor_id=p_actor_id and d.status='reserved' and d.project is not null and d.project_serialized is not null and d.publication_idempotency_key is not null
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
ALTER FUNCTION site_admin_pilot.site_sql_pool_status() RENAME TO site_admin_pool_pre_adaptive_status;
CREATE FUNCTION site_admin_pilot.site_sql_pool_status() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_set(s,'{global}',s->'global'||jsonb_build_object('globalMaxParallel',p.global_max_parallel,'configuredGlobalMaxParallel',p.global_max_parallel)) FROM(SELECT site_admin_pilot.site_admin_pool_pre_adaptive_status()s)x CROSS JOIN site_admin_pilot.site_sql_pool_policy p WHERE p.id=1;$$;
REVOKE ALL ON FUNCTION site_admin_pilot.site_admin_pool_concurrency_available(uuid,uuid),site_admin_pilot.site_admin_pool_claim_next(uuid,uuid,uuid,uuid),site_admin_pilot.site_admin_pool_publication_claim(uuid,uuid,uuid,integer),site_admin_pilot.site_sql_pool_status() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION site_admin_pilot.site_admin_pool_concurrency_available(uuid,uuid),site_admin_pilot.site_admin_pool_claim_next(uuid,uuid,uuid,uuid),site_admin_pilot.site_admin_pool_publication_claim(uuid,uuid,uuid,integer),site_admin_pilot.site_sql_pool_status() TO service_role;
COMMENT ON FUNCTION site_admin_pilot.site_sql_pool_worker_admission(uuid,integer) IS 'Server-configured host/global limits, fresh measured runtime, and unsettled native/publication work. No hardcoded two-worker clamp. Existing global RAM margin and configured per-worker accounting are unchanged.';
COMMIT;
