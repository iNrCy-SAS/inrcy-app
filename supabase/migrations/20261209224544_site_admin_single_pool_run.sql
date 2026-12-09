-- Additive admin-only runner. The fleet reserve policy (50/10) is unchanged.
BEGIN;
CREATE TABLE site_admin_pilot.site_admin_pool_runs (
 account_id uuid PRIMARY KEY REFERENCES public.inrcy_accounts(id),
 actor_id uuid NOT NULL REFERENCES auth.users(id),
 demand_id uuid NOT NULL UNIQUE REFERENCES site_admin_pilot.site_sql_pool_demands(id),
 authority_id uuid NOT NULL REFERENCES site_admin_pilot.site_sql_authorities(id),
 slot_id uuid NOT NULL UNIQUE REFERENCES site_admin_pilot.site_sql_pool_slots(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid),
 CHECK(actor_id=account_id)
);
ALTER TABLE site_admin_pilot.site_admin_pool_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON site_admin_pilot.site_admin_pool_runs FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON site_admin_pilot.site_admin_pool_runs TO service_role;

CREATE FUNCTION site_admin_pilot.site_admin_pool_prepare(p_account_id uuid,p_actor_id uuid,p_demand_id uuid,p_authority_id uuid)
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
 SELECT * INTO r FROM site_admin_pilot.site_admin_pool_runs WHERE account_id=p_account_id;
 IF FOUND THEN
  IF r.actor_id<>p_actor_id OR r.demand_id<>d.id OR r.authority_id<>a.id THEN RAISE EXCEPTION 'SITE_SQL_CONFLICT';END IF;
  SELECT * INTO s FROM site_admin_pilot.site_sql_pool_slots WHERE id=r.slot_id AND authority_id=a.id;
  IF NOT FOUND OR s.phase='blocked' THEN RAISE EXCEPTION 'SITE_SQL_RECONCILIATION_REQUIRED';END IF;
  RETURN jsonb_build_object('status',CASE WHEN s.phase='ready' THEN 'ready' ELSE 'planned' END,'slotId',s.id);
 END IF;
 -- Existing allocatable stock wins over any new infrastructure.
 IF EXISTS(SELECT 1 FROM site_admin_pilot.site_wordpress_pool u WHERE site_admin_pilot.site_sql_pool_common_eligible(u.id,true)
  AND NOT EXISTS(SELECT 1 FROM site_admin_pilot.site_wordpress_pool_assignments x WHERE x.pool_id=u.id AND x.status IN('reserved','assigned'))) THEN
  RETURN jsonb_build_object('status','ready','slotId',null);
 END IF;
 IF EXISTS(SELECT 1 FROM site_admin_pilot.site_sql_pool_slots WHERE phase IN('provisioning','verifying','reconciling') AND lease_expires_at>clock_timestamp()) THEN
  RETURN jsonb_build_object('status','busy','slotId',null);
 END IF;
 SELECT * INTO s FROM site_admin_pilot.site_sql_pool_slots WHERE authority_id=a.id AND phase IN('queued','provisioning','verifying','reconciling') ORDER BY created_at,id LIMIT 1 FOR UPDATE;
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

CREATE FUNCTION site_admin_pilot.site_admin_pool_claim(p_account_id uuid,p_actor_id uuid,p_demand_id uuid,p_authority_id uuid,p_slot_id uuid,p_worker_id uuid)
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
 -- One active provisioning lease over the whole pilot, even across instances/authorities.
 IF EXISTS(SELECT 1 FROM site_admin_pilot.site_sql_pool_slots WHERE phase IN('provisioning','verifying','reconciling') AND lease_expires_at>clock_timestamp()) THEN RETURN null;END IF;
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

-- Exactly one persisted intent; no global resume/claim and no publication side effect.
CREATE FUNCTION site_admin_pilot.site_admin_pool_resume(p_account_id uuid,p_actor_id uuid,p_demand_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE d site_admin_pilot.site_sql_pool_demands%rowtype;
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 SELECT * INTO d FROM site_admin_pilot.site_sql_pool_demands WHERE id=p_demand_id AND account_id=p_account_id AND actor_id=p_actor_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'SITE_ADMIN_PILOT_SCOPE_DENIED' USING ERRCODE='42501';END IF;
 RETURN site_admin_pilot.site_sql_pool_request(d.account_id,d.actor_id,d.idempotency_key,d.request_hash,d.project_hash,d.project_serialized,d.publication_idempotency_key,d.publication_expected_version);
END;$$;
REVOKE ALL ON FUNCTION site_admin_pilot.site_admin_pool_prepare(uuid,uuid,uuid,uuid),site_admin_pilot.site_admin_pool_claim(uuid,uuid,uuid,uuid,uuid,uuid),site_admin_pilot.site_admin_pool_resume(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION site_admin_pilot.site_admin_pool_prepare(uuid,uuid,uuid,uuid),site_admin_pilot.site_admin_pool_claim(uuid,uuid,uuid,uuid,uuid,uuid),site_admin_pilot.site_admin_pool_resume(uuid,uuid,uuid) TO service_role;
COMMENT ON TABLE site_admin_pilot.site_admin_pool_runs IS 'One durable slot maximum for the sole approved admin account. Never authorizes the global stock refill or a publication.';
COMMIT;
