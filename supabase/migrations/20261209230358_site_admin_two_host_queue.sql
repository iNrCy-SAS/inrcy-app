-- Durable queue on two explicit server-configured hostings. No global stock fill.
BEGIN;
ALTER TABLE site_admin_pilot.site_admin_pool_runs DROP CONSTRAINT site_admin_pool_runs_pkey;
ALTER TABLE site_admin_pilot.site_admin_pool_runs DROP CONSTRAINT site_admin_pool_runs_demand_id_key;
ALTER TABLE site_admin_pilot.site_admin_pool_runs ADD PRIMARY KEY(demand_id);
CREATE INDEX site_admin_pool_runs_account ON site_admin_pilot.site_admin_pool_runs(account_id,demand_id);
-- Eligibility remains pilot-only, including BOTH existing relational CHECKs.
-- Fresh actor/account authorization is additionally re-read for every queued demand.
-- The registry is per demand, without widening access to another account.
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
 IF (SELECT count(*) FROM site_admin_pilot.site_sql_pool_slots WHERE phase IN('provisioning','verifying','reconciling'))>=2
  OR EXISTS(SELECT 1 FROM site_admin_pilot.site_sql_pool_slots ss JOIN site_admin_pilot.site_sql_authorities aa ON aa.id=ss.authority_id
    WHERE aa.hosting_key=a.hosting_key AND ss.phase IN('provisioning','verifying','reconciling')) THEN
  RETURN jsonb_build_object('status','busy','slotId',null);
 END IF;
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
 IF (SELECT count(*) FROM site_admin_pilot.site_sql_pool_slots WHERE id<>s.id AND phase IN('provisioning','verifying','reconciling'))>=2
  OR EXISTS(SELECT 1 FROM site_admin_pilot.site_sql_pool_slots ss JOIN site_admin_pilot.site_sql_authorities aa ON aa.id=ss.authority_id
   JOIN site_admin_pilot.site_sql_authorities target ON target.id=p_authority_id WHERE aa.hosting_key=target.hosting_key
   AND ss.id<>s.id AND ss.phase IN('provisioning','verifying','reconciling')) THEN RETURN null;END IF;
 IF NOT site_admin_pilot.site_sql_pool_worker_admission(p_authority_id,1) THEN RETURN null;END IF;
 IF NOT site_admin_pilot.site_sql_pool_capacity(p_authority_id,0) OR NOT site_admin_pilot.site_sql_pool_worker_capacity(p_authority_id,1) THEN RAISE EXCEPTION 'SITE_SQL_CAPACITY_UNAVAILABLE';END IF;
 IF s.phase NOT IN('queued','provisioning','verifying','reconciling') OR s.next_attempt_at>clock_timestamp() THEN RETURN null;END IF;
 UPDATE site_admin_pilot.site_sql_pool_slots SET phase=CASE WHEN s.phase='queued' THEN 'provisioning' ELSE 'reconciling' END,
  epoch=epoch+1,fence=gen_random_uuid(),worker_id=p_worker_id,lease_expires_at=clock_timestamp()+interval '2 minutes',version=version+1,updated_at=clock_timestamp()
  WHERE id=s.id RETURNING * INTO s;
 INSERT INTO site_admin_pilot.site_sql_pool_claims(worker_id,slot_id,epoch,fence) VALUES(p_worker_id,s.id,s.epoch,s.fence);
 RETURN site_admin_pilot.site_sql_pool_slot_dto(s);
EXCEPTION WHEN lock_not_available THEN RETURN null;
END;$$;

CREATE FUNCTION site_admin_pilot.site_admin_pool_prepare_next(p_account_id uuid,p_actor_id uuid,p_authority_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE d site_admin_pilot.site_sql_pool_demands%rowtype;r jsonb;
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 IF p_authority_id IS NULL THEN RAISE EXCEPTION 'SITE_SQL_AUTHORITY_REQUIRED';END IF;
 PERFORM 1 FROM site_admin_pilot.site_sql_pool_policy WHERE id=1 FOR UPDATE NOWAIT;
 IF NOT site_admin_pilot.site_sql_pool_capacity(p_authority_id,0) OR NOT site_admin_pilot.site_sql_pool_worker_capacity(p_authority_id,1) THEN
  RETURN jsonb_build_object('status','waiting_capacity','slotId',null);
 END IF;
 SELECT dd.* INTO d FROM site_admin_pilot.site_sql_pool_demands dd LEFT JOIN site_admin_pilot.site_admin_pool_runs rr ON rr.demand_id=dd.id
 LEFT JOIN site_admin_pilot.site_sql_pool_slots own_slot ON own_slot.id=rr.slot_id
 WHERE dd.status='waiting' AND site_admin_pilot.site_sql_pool_demand_eligible(dd.account_id,dd.actor_id)
  AND(rr.demand_id IS NULL OR rr.authority_id=p_authority_id AND own_slot.phase<>'blocked')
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
REVOKE ALL ON FUNCTION site_admin_pilot.site_admin_pool_prepare_next(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION site_admin_pilot.site_admin_pool_prepare_next(uuid,uuid,uuid) TO service_role;
COMMENT ON TABLE site_admin_pilot.site_admin_pool_runs IS 'One durable slot per demand. Queue eligibility stays admin-pilot only until separately opened. Global provisioning maximum2; one lease per hosting; no global reserve fill.';
COMMIT;
