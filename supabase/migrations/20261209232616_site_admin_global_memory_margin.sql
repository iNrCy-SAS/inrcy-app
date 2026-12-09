-- Private admin pilot only. User chose 256 MiB global headroom per WCD and zero RAM reservation per creation.
-- This migration permits zero; it does not change any observation, runtime policy value, enablement or concurrency.
-- Positive historical budgets remain compatible. Public schema and old migrations remain untouched.
BEGIN;
ALTER TABLE site_admin_pilot.site_sql_authorities
 DROP CONSTRAINT site_sql_authorities_worker_memory_budget_bytes_check;
ALTER TABLE site_admin_pilot.site_sql_authorities
 ADD CONSTRAINT site_sql_authorities_worker_memory_budget_bytes_check CHECK (worker_memory_budget_bytes >= 0);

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
  or p_configuration->'provisioningEnabled'not in('true'::jsonb,'false'::jsonb)or coalesce(p_configuration->>'maxParallel','')not in('1','2')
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
revoke all on function site_admin_pilot.site_sql_pool_configure_runtime(uuid,integer,uuid,uuid,jsonb,text)from public,anon,authenticated;
grant execute on function site_admin_pilot.site_sql_pool_configure_runtime(uuid,integer,uuid,uuid,jsonb,text)to service_role;
COMMIT;
