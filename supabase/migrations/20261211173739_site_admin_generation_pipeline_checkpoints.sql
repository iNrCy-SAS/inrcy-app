-- Additive, service-only Sites checkpoints. The final checkpoint and validated
-- parent result are committed atomically. Existing credit, draft and publishing
-- RPCs remain unchanged.
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='15s';

CREATE TABLE site_admin_pilot.site_generation_pipeline_runs (
 journal_id uuid NOT NULL REFERENCES site_admin_pilot.site_generation_journals(id) ON DELETE RESTRICT,
 attempt integer NOT NULL CHECK(attempt>0), account_id uuid NOT NULL REFERENCES public.inrcy_accounts(id),
 actor_id uuid NOT NULL REFERENCES auth.users(id), worker_id uuid NOT NULL, fence bigint NOT NULL CHECK(fence>0),
 input_hash text NOT NULL CHECK(input_hash~'^[a-f0-9]{64}$'),
 plan_serialized text NOT NULL CHECK(octet_length(plan_serialized)<=32768), plan_hash text NOT NULL CHECK(plan_hash~'^[a-f0-9]{64}$'),
 plan jsonb NOT NULL CHECK(jsonb_typeof(plan)='object'),
 max_calls integer NOT NULL DEFAULT 4 CHECK(max_calls=4),
 max_reserved_output_tokens integer NOT NULL DEFAULT 54000 CHECK(max_reserved_output_tokens=54000),
 max_duration_seconds integer NOT NULL DEFAULT 240 CHECK(max_duration_seconds=240),
 calls integer NOT NULL DEFAULT 0 CHECK(calls BETWEEN 0 AND 4),
 reserved_output_tokens integer NOT NULL DEFAULT 0 CHECK(reserved_output_tokens BETWEEN 0 AND 54000),
 repair_used boolean NOT NULL DEFAULT false,
 started_at timestamptz NOT NULL, deadline_at timestamptz NOT NULL, updated_at timestamptz NOT NULL,
 PRIMARY KEY(journal_id,attempt),
 CHECK(plan_serialized::jsonb=plan AND encode(sha256(convert_to(plan_serialized,'UTF8')),'hex')=plan_hash),
 CHECK(deadline_at>started_at AND deadline_at<=started_at+interval '240 seconds')
);
CREATE TABLE site_admin_pilot.site_generation_pipeline_steps (
 journal_id uuid NOT NULL, attempt integer NOT NULL, stage text NOT NULL CHECK(stage IN('direction','writing','seo')),
 generation smallint NOT NULL CHECK(generation IN(0,1)), repair boolean NOT NULL CHECK(repair=(generation=1)),
 context_hash text NOT NULL CHECK(context_hash~'^[a-f0-9]{64}$'), request_hash text NOT NULL CHECK(request_hash~'^[a-f0-9]{64}$'),
 model text NOT NULL, output_tokens integer NOT NULL CHECK(output_tokens BETWEEN 1 AND 18000),
 timeout_ms integer NOT NULL CHECK(timeout_ms BETWEEN 1 AND 110000),
 state text NOT NULL CHECK(state IN('started','completed','invalid','unknown')),
 output_serialized text CHECK(octet_length(output_serialized)<=500000), output_hash text CHECK(output_hash~'^[a-f0-9]{64}$'), output jsonb,
 error_code text CHECK(error_code~'^SITE_[A-Z0-9_]{1,90}$'),
 started_at timestamptz NOT NULL, settled_at timestamptz,
 PRIMARY KEY(journal_id,attempt,stage,generation),
 FOREIGN KEY(journal_id,attempt) REFERENCES site_admin_pilot.site_generation_pipeline_runs(journal_id,attempt) ON DELETE RESTRICT,
 CHECK((stage='direction' AND model='anthropic/claude-sonnet-5.5') OR(stage='writing' AND model='anthropic/claude-opus-5.5') OR(stage='seo' AND model='openai/gpt-6.2-sol')),
 CHECK((state='started')=(settled_at IS NULL)),
 CHECK((state IN('invalid','unknown'))=(error_code IS NOT NULL)),
 CHECK((state='completed')=(output_serialized IS NOT NULL AND output_hash IS NOT NULL AND output IS NOT NULL)),
 CHECK((output_serialized IS NULL AND output_hash IS NULL AND output IS NULL) OR(output_serialized IS NOT NULL AND output_hash IS NOT NULL AND output IS NOT NULL AND jsonb_typeof(output)='object' AND output_serialized::jsonb=output AND encode(sha256(convert_to(output_serialized,'UTF8')),'hex')=output_hash))
);
CREATE INDEX site_generation_pipeline_steps_recent ON site_admin_pilot.site_generation_pipeline_steps(journal_id,attempt,started_at);
ALTER TABLE site_admin_pilot.site_generation_pipeline_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_admin_pilot.site_generation_pipeline_steps ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON site_admin_pilot.site_generation_pipeline_runs,site_admin_pilot.site_generation_pipeline_steps FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON site_admin_pilot.site_generation_pipeline_runs,site_admin_pilot.site_generation_pipeline_steps TO service_role;

CREATE FUNCTION site_admin_pilot.site_generation_pipeline_validate_plan(p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE item jsonb; page jsonb; seen text[]='{}'; prior integer=0; position integer; total integer=0; name text; expected text;
BEGIN
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p-array['version','scope','pageIds','stages']<>'{}'::jsonb
  OR NOT(p ?&array['version','scope','pageIds','stages']) OR p->'version' IS DISTINCT FROM '1'::jsonb
  OR coalesce(p->>'scope','') NOT IN('fresh','design','text','seo','mixed')
  OR jsonb_typeof(p->'pageIds') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'pageIds') NOT BETWEEN 3 AND 8
  OR p->'pageIds'->>0 IS DISTINCT FROM 'home' OR p->'pageIds'->>(jsonb_array_length(p->'pageIds')-1) IS DISTINCT FROM 'contact'
  OR NOT(p->'pageIds' ? 'services') OR jsonb_typeof(p->'stages') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'stages') NOT BETWEEN 1 AND 3
  THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
 FOR page IN SELECT value FROM jsonb_array_elements(p->'pageIds') LOOP
  IF jsonb_typeof(page) IS DISTINCT FROM 'string' OR(page#>>'{}') NOT IN('home','services','service2','service3','area','about','approach','faq','contact') OR(page#>>'{}')=ANY(seen)
   THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  seen=array_append(seen,page#>>'{}');
 END LOOP;
 IF p->>'scope'='fresh' AND jsonb_array_length(p->'stages')<>3 THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
 IF p->>'scope' IN('design','text','seo') AND(p->'stages'->0->>'stage' IS DISTINCT FROM CASE p->>'scope' WHEN 'design' THEN 'direction' WHEN 'text' THEN 'writing' ELSE 'seo' END OR jsonb_array_length(p->'stages')<>1)
  OR p->>'scope'='mixed' AND jsonb_array_length(p->'stages')<2 THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p->'stages') LOOP
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR item-array['stage','model','maxOutputTokens','timeoutMs']<>'{}'::jsonb OR NOT(item ?&array['stage','model','maxOutputTokens','timeoutMs'])
   OR jsonb_typeof(item->'maxOutputTokens') IS DISTINCT FROM 'number' OR coalesce(item->>'maxOutputTokens','')!~'^[1-9][0-9]{0,5}$'
   OR jsonb_typeof(item->'timeoutMs') IS DISTINCT FROM 'number' OR coalesce(item->>'timeoutMs','')!~'^[1-9][0-9]{0,5}$'
   THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  name=item->>'stage'; position=array_position(array['direction','writing','seo'],name);
  expected=CASE name WHEN 'direction' THEN 'anthropic/claude-sonnet-5.5' WHEN 'writing' THEN 'anthropic/claude-opus-5.5' WHEN 'seo' THEN 'openai/gpt-6.2-sol' END;
  IF position IS NULL OR position<=prior OR item->>'model' IS DISTINCT FROM expected OR(item->>'timeoutMs')::integer>110000 OR(item->>'maxOutputTokens')::integer>18000
   THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  prior=position; total=total+(item->>'maxOutputTokens')::integer;
 END LOOP;
 IF total>54000 THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
END;$$;

-- Short transaction locks only. A model call is never made while these locks
-- are held. Expired leases may read/conserve an admitted output, not begin work.
CREATE FUNCTION site_admin_pilot.site_generation_pipeline_parent(p_account_id uuid,p_actor_id uuid,p_journal_id uuid,p_attempt integer,p_worker_id uuid,p_fence bigint,p_input_hash text)
RETURNS site_admin_pilot.site_generation_journals LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE j site_admin_pilot.site_generation_journals%ROWTYPE;
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 IF p_journal_id IS NULL OR p_attempt IS NULL OR p_attempt<1 OR p_worker_id IS NULL OR p_fence IS NULL OR p_fence<1 OR coalesce(p_input_hash,'')!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
 PERFORM 1 FROM public.inrcy_accounts WHERE id=p_account_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_ACCESS_DENIED'; END IF;
 PERFORM 1 FROM public.inrcy_account_members WHERE account_id=p_account_id AND auth_user_id=p_actor_id AND role IN('owner','admin','member') FOR KEY SHARE;
 IF NOT FOUND OR NOT site_admin_pilot.site_sql_pool_demand_eligible(p_account_id,p_actor_id) THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_ACCESS_DENIED'; END IF;
 SELECT * INTO j FROM site_admin_pilot.site_generation_journals WHERE id=p_journal_id FOR UPDATE;
 IF NOT FOUND OR(j.account_id,j.actor_id,j.attempt,j.worker_id,j.fence,j.input_hash) IS DISTINCT FROM(p_account_id,p_actor_id,p_attempt,p_worker_id,p_fence,p_input_hash) THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
 RETURN j;
END;$$;

CREATE FUNCTION site_admin_pilot.site_generation_pipeline_run_dto(r site_admin_pilot.site_generation_pipeline_runs) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object('planHash',r.plan_hash,'startedAt',r.started_at,'deadlineAt',r.deadline_at,'calls',r.calls,'reservedOutputTokens',r.reserved_output_tokens,'repairUsed',r.repair_used);
$$;
CREATE FUNCTION site_admin_pilot.site_generation_pipeline_step_dto(s site_admin_pilot.site_generation_pipeline_steps) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT CASE WHEN s.journal_id IS NULL THEN NULL ELSE jsonb_build_object('stage',s.stage,'generation',s.generation,'state',s.state,'contextHash',s.context_hash,'requestHash',s.request_hash,'model',s.model,'outputSerialized',s.output_serialized,'outputHash',s.output_hash,'errorCode',s.error_code) END;
$$;

CREATE FUNCTION site_admin_pilot.site_generation_pipeline_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF TG_TABLE_NAME='site_generation_pipeline_runs' THEN
  IF(NEW.journal_id,NEW.attempt,NEW.account_id,NEW.actor_id,NEW.worker_id,NEW.fence,NEW.input_hash,NEW.plan_serialized,NEW.plan_hash,NEW.plan,NEW.max_calls,NEW.max_reserved_output_tokens,NEW.max_duration_seconds,NEW.started_at,NEW.deadline_at)
   IS DISTINCT FROM(OLD.journal_id,OLD.attempt,OLD.account_id,OLD.actor_id,OLD.worker_id,OLD.fence,OLD.input_hash,OLD.plan_serialized,OLD.plan_hash,OLD.plan,OLD.max_calls,OLD.max_reserved_output_tokens,OLD.max_duration_seconds,OLD.started_at,OLD.deadline_at)
   OR NEW.calls<OLD.calls OR NEW.calls>OLD.calls+1 OR NEW.reserved_output_tokens<OLD.reserved_output_tokens OR OLD.repair_used AND NOT NEW.repair_used
   THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
 ELSE
  IF(NEW.journal_id,NEW.attempt,NEW.stage,NEW.generation,NEW.repair,NEW.context_hash,NEW.request_hash,NEW.model,NEW.output_tokens,NEW.timeout_ms,NEW.started_at)
   IS DISTINCT FROM(OLD.journal_id,OLD.attempt,OLD.stage,OLD.generation,OLD.repair,OLD.context_hash,OLD.request_hash,OLD.model,OLD.output_tokens,OLD.timeout_ms,OLD.started_at)
   OR OLD.state<>'started' OR NEW.state NOT IN('completed','invalid','unknown') THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
 END IF;
 RETURN NEW;
END;$$;
CREATE TRIGGER site_generation_pipeline_run_immutable BEFORE UPDATE ON site_admin_pilot.site_generation_pipeline_runs FOR EACH ROW EXECUTE FUNCTION site_admin_pilot.site_generation_pipeline_guard();
CREATE TRIGGER site_generation_pipeline_step_immutable BEFORE UPDATE ON site_admin_pilot.site_generation_pipeline_steps FOR EACH ROW EXECUTE FUNCTION site_admin_pilot.site_generation_pipeline_guard();

CREATE FUNCTION site_admin_pilot.site_generation_pipeline_open(p_account_id uuid,p_actor_id uuid,p_journal_id uuid,p_attempt integer,p_worker_id uuid,p_fence bigint,p_input_hash text,p_plan_serialized text,p_plan_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE j site_admin_pilot.site_generation_journals%ROWTYPE;r site_admin_pilot.site_generation_pipeline_runs%ROWTYPE;plan_value jsonb;v_now timestamptz=clock_timestamp();
BEGIN
 j=site_admin_pilot.site_generation_pipeline_parent(p_account_id,p_actor_id,p_journal_id,p_attempt,p_worker_id,p_fence,p_input_hash);
 IF p_plan_serialized IS NULL OR octet_length(p_plan_serialized)>32768 OR coalesce(p_plan_hash,'')!~'^[a-f0-9]{64}$' OR encode(sha256(convert_to(p_plan_serialized,'UTF8')),'hex') IS DISTINCT FROM p_plan_hash THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
 BEGIN plan_value=p_plan_serialized::jsonb; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END;
 PERFORM site_admin_pilot.site_generation_pipeline_validate_plan(plan_value);
 -- The immutable parent operation determines which kind of plan may be opened.
 IF (j.operation='generate' AND plan_value->>'scope' IS DISTINCT FROM 'fresh')
  OR (j.operation='refine' AND plan_value->>'scope' NOT IN('design','text','seo','mixed'))
  THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
 SELECT * INTO r FROM site_admin_pilot.site_generation_pipeline_runs WHERE journal_id=p_journal_id AND attempt=p_attempt FOR UPDATE;
 IF FOUND THEN
  IF(r.account_id,r.actor_id,r.worker_id,r.fence,r.input_hash,r.plan_serialized,r.plan_hash) IS DISTINCT FROM(p_account_id,p_actor_id,p_worker_id,p_fence,p_input_hash,p_plan_serialized,p_plan_hash) THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
 ELSE
  IF j.status<>'processing' OR j.lease_expires_at<=v_now OR j.credit_state NOT IN('reserved','not_required') OR j.result_serialized IS NOT NULL OR j.provider_deadline_at IS NOT NULL AND j.provider_deadline_at<=v_now
   THEN RETURN jsonb_build_object('run',NULL,'stage',NULL,'dispatchAllowed',false); END IF;
  INSERT INTO site_admin_pilot.site_generation_pipeline_runs(journal_id,attempt,account_id,actor_id,worker_id,fence,input_hash,plan_serialized,plan_hash,plan,started_at,deadline_at,updated_at)
   VALUES(p_journal_id,p_attempt,p_account_id,p_actor_id,p_worker_id,p_fence,p_input_hash,p_plan_serialized,p_plan_hash,plan_value,v_now,least(v_now+interval '240 seconds',j.lease_expires_at,coalesce(j.provider_deadline_at,v_now+interval '240 seconds')),v_now) RETURNING * INTO r;
 END IF;
 RETURN jsonb_build_object('run',site_admin_pilot.site_generation_pipeline_run_dto(r),'stage',NULL,'dispatchAllowed',false);
END;$$;

CREATE FUNCTION site_admin_pilot.site_generation_pipeline_stage(p_account_id uuid,p_actor_id uuid,p_journal_id uuid,p_attempt integer,p_worker_id uuid,p_fence bigint,p_input_hash text,p_plan_hash text,p_stage text,p_event text,p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE j site_admin_pilot.site_generation_journals%ROWTYPE;r site_admin_pilot.site_generation_pipeline_runs%ROWTYPE;s site_admin_pilot.site_generation_pipeline_steps%ROWTYPE;
 stage_plan jsonb; predecessor jsonb; prior_step site_admin_pilot.site_generation_pipeline_steps%ROWTYPE;v_now timestamptz=clock_timestamp();tokens integer;timeout_value integer;repair_value boolean;new_generation integer=0;serialized text;output_value jsonb;safe_error text;
BEGIN
 j=site_admin_pilot.site_generation_pipeline_parent(p_account_id,p_actor_id,p_journal_id,p_attempt,p_worker_id,p_fence,p_input_hash);
 IF coalesce(p_stage,'') NOT IN('direction','writing','seo') OR coalesce(p_event,'') NOT IN('read','begin','complete','invalid','unknown') OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR octet_length(p_payload::text)>2097152 THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
 SELECT * INTO r FROM site_admin_pilot.site_generation_pipeline_runs WHERE journal_id=p_journal_id AND attempt=p_attempt FOR UPDATE;
 IF NOT FOUND OR(r.account_id,r.actor_id,r.worker_id,r.fence,r.input_hash,r.plan_hash) IS DISTINCT FROM(p_account_id,p_actor_id,p_worker_id,p_fence,p_input_hash,p_plan_hash) THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
 SELECT value INTO stage_plan FROM jsonb_array_elements(r.plan->'stages') WHERE value->>'stage'=p_stage;
 IF stage_plan IS NULL THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
 SELECT * INTO s FROM site_admin_pilot.site_generation_pipeline_steps WHERE journal_id=p_journal_id AND attempt=p_attempt AND stage=p_stage ORDER BY generation DESC LIMIT 1 FOR UPDATE;
 IF p_event='read' THEN
  IF p_payload<>'{}'::jsonb THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  RETURN jsonb_build_object('run',site_admin_pilot.site_generation_pipeline_run_dto(r),'stage',site_admin_pilot.site_generation_pipeline_step_dto(s),'dispatchAllowed',false);
 END IF;
 IF coalesce(p_payload->>'contextHash','')!~'^[a-f0-9]{64}$' OR coalesce(p_payload->>'requestHash','')!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
 IF p_event='begin' THEN
  IF p_payload-array['contextHash','requestHash','model','outputTokens','timeoutMs','repair']<>'{}'::jsonb OR NOT(p_payload ?&array['contextHash','requestHash','model','outputTokens','timeoutMs','repair'])
   OR jsonb_typeof(p_payload->'outputTokens') IS DISTINCT FROM 'number' OR coalesce(p_payload->>'outputTokens','')!~'^[1-9][0-9]{0,5}$'
   OR jsonb_typeof(p_payload->'timeoutMs') IS DISTINCT FROM 'number' OR coalesce(p_payload->>'timeoutMs','')!~'^[1-9][0-9]{0,5}$'
   OR p_payload->>'model' IS DISTINCT FROM stage_plan->>'model' OR p_payload->'repair' NOT IN('true'::jsonb,'false'::jsonb) THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  tokens=(p_payload->>'outputTokens')::integer;timeout_value=(p_payload->>'timeoutMs')::integer;repair_value=(p_payload->>'repair')::boolean;
  IF tokens>(stage_plan->>'maxOutputTokens')::integer OR timeout_value>(stage_plan->>'timeoutMs')::integer OR timeout_value>110000 THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  IF s.journal_id IS NOT NULL THEN
   IF s.context_hash IS DISTINCT FROM p_payload->>'contextHash' THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
   IF s.state<>'invalid' OR s.request_hash=p_payload->>'requestHash' THEN
    IF(s.request_hash,s.model,s.output_tokens,s.timeout_ms,s.repair) IS DISTINCT FROM(p_payload->>'requestHash',p_payload->>'model',tokens,timeout_value,repair_value) THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
    RETURN jsonb_build_object('run',site_admin_pilot.site_generation_pipeline_run_dto(r),'stage',site_admin_pilot.site_generation_pipeline_step_dto(s),'dispatchAllowed',false);
   END IF;
   IF s.generation<>0 OR NOT repair_value OR r.repair_used THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
   new_generation=1;
  ELSIF repair_value THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
  IF j.status<>'processing' OR j.lease_expires_at<=v_now OR j.credit_state NOT IN('reserved','not_required') OR j.result_serialized IS NOT NULL OR r.deadline_at<=v_now OR v_now+make_interval(secs=>timeout_value/1000.0)>r.deadline_at OR j.provider_deadline_at IS NOT NULL AND j.provider_deadline_at<=v_now
   THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
  IF r.calls>=r.max_calls OR r.reserved_output_tokens+tokens>r.max_reserved_output_tokens OR EXISTS(SELECT 1 FROM site_admin_pilot.site_generation_pipeline_steps WHERE journal_id=p_journal_id AND attempt=p_attempt AND state IN('started','unknown')) THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
  FOR predecessor IN SELECT value FROM jsonb_array_elements(r.plan->'stages') LOOP
   EXIT WHEN predecessor->>'stage'=p_stage;
   SELECT * INTO prior_step FROM site_admin_pilot.site_generation_pipeline_steps WHERE journal_id=p_journal_id AND attempt=p_attempt AND stage=predecessor->>'stage' ORDER BY generation DESC LIMIT 1;
   IF NOT FOUND OR prior_step.state<>'completed' THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
  END LOOP;
  UPDATE site_admin_pilot.site_generation_pipeline_runs SET calls=calls+1,reserved_output_tokens=reserved_output_tokens+tokens,repair_used=repair_used OR repair_value,updated_at=v_now WHERE journal_id=p_journal_id AND attempt=p_attempt RETURNING * INTO r;
  INSERT INTO site_admin_pilot.site_generation_pipeline_steps(journal_id,attempt,stage,generation,repair,context_hash,request_hash,model,output_tokens,timeout_ms,state,started_at)
   VALUES(p_journal_id,p_attempt,p_stage,new_generation,repair_value,p_payload->>'contextHash',p_payload->>'requestHash',p_payload->>'model',tokens,timeout_value,'started',v_now) RETURNING * INTO s;
  RETURN jsonb_build_object('run',site_admin_pilot.site_generation_pipeline_run_dto(r),'stage',site_admin_pilot.site_generation_pipeline_step_dto(s),'dispatchAllowed',true);
 END IF;
 IF s.journal_id IS NULL OR(s.context_hash,s.request_hash) IS DISTINCT FROM(p_payload->>'contextHash',p_payload->>'requestHash') THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
 IF p_event='complete' THEN
  -- The final checkpoint and its canonical parent project are one transaction.
  IF p_stage = r.plan->'stages'->-1->>'stage' THEN
   IF jsonb_typeof(p_payload->'projectSerialized') IS DISTINCT FROM 'string' OR jsonb_typeof(p_payload->'projectHash') IS DISTINCT FROM 'string'
    THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
   IF octet_length(p_payload->>'projectSerialized') > 500000 OR coalesce(p_payload->>'projectHash','') !~ '^[a-f0-9]{64}$'
    OR encode(sha256(convert_to(p_payload->>'projectSerialized','UTF8')),'hex') IS DISTINCT FROM p_payload->>'projectHash'
    THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
   output_value = (p_payload->>'projectSerialized')::jsonb;
   IF output_value->'publicationAllowed' IS DISTINCT FROM 'false'::jsonb OR jsonb_typeof(output_value->'pages') IS DISTINCT FROM 'array'
    OR (SELECT jsonb_agg(page->'id' ORDER BY ord) FROM jsonb_array_elements(output_value->'pages') WITH ORDINALITY AS entries(page,ord)) IS DISTINCT FROM r.plan->'pageIds'
    THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
   IF j.result_serialized IS NULL THEN
    IF j.credit_state NOT IN('reserved','not_required') THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
    PERFORM site_admin_pilot.site_generation_journal_step(p_account_id,j.draft_key,p_worker_id,p_fence,j.version,'result_saved',
     jsonb_build_object('projectSerialized',p_payload->>'projectSerialized','projectHash',p_payload->>'projectHash'));
   ELSIF (j.result_serialized,j.result_hash) IS DISTINCT FROM(p_payload->>'projectSerialized',p_payload->>'projectHash') THEN
    RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT';
   END IF;
   p_payload = p_payload - ARRAY['projectSerialized','projectHash'];
  END IF;
  IF p_payload-array['contextHash','requestHash','outputSerialized','outputHash']<>'{}'::jsonb OR NOT(p_payload ?&array['contextHash','requestHash','outputSerialized','outputHash']) OR jsonb_typeof(p_payload->'outputSerialized') IS DISTINCT FROM 'string' OR coalesce(p_payload->>'outputHash','')!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  serialized=p_payload->>'outputSerialized';
  IF octet_length(serialized)>500000 OR encode(sha256(convert_to(serialized,'UTF8')),'hex') IS DISTINCT FROM p_payload->>'outputHash' THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  BEGIN output_value=serialized::jsonb;EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST';END;
  IF jsonb_typeof(output_value) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  IF s.state='completed' THEN
   IF(s.output_serialized,s.output_hash) IS DISTINCT FROM(serialized,p_payload->>'outputHash') THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
  ELSE
   IF s.state<>'started' OR j.status NOT IN('processing','unknown') THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
   UPDATE site_admin_pilot.site_generation_pipeline_steps SET state='completed',output_serialized=serialized,output_hash=p_payload->>'outputHash',output=output_value,settled_at=v_now WHERE journal_id=p_journal_id AND attempt=p_attempt AND stage=p_stage AND generation=s.generation RETURNING * INTO s;
  END IF;
 ELSE
  IF p_payload-array['contextHash','requestHash','errorCode']<>'{}'::jsonb OR NOT(p_payload ?&array['contextHash','requestHash','errorCode']) OR coalesce(p_payload->>'errorCode','')!~'^SITE_[A-Z0-9_]{1,90}$' THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  safe_error=p_payload->>'errorCode';
  IF s.state=p_event THEN
   IF s.error_code IS DISTINCT FROM safe_error THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
  ELSE
   IF s.state<>'started' OR j.status NOT IN('processing','unknown') THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
   UPDATE site_admin_pilot.site_generation_pipeline_steps SET state=p_event,error_code=safe_error,settled_at=v_now WHERE journal_id=p_journal_id AND attempt=p_attempt AND stage=p_stage AND generation=s.generation RETURNING * INTO s;
  END IF;
 END IF;
 RETURN jsonb_build_object('run',site_admin_pilot.site_generation_pipeline_run_dto(r),'stage',site_admin_pilot.site_generation_pipeline_step_dto(s),'dispatchAllowed',false);
END;$$;

REVOKE ALL ON FUNCTION site_admin_pilot.site_generation_pipeline_validate_plan(jsonb),site_admin_pilot.site_generation_pipeline_parent(uuid,uuid,uuid,integer,uuid,bigint,text),site_admin_pilot.site_generation_pipeline_run_dto(site_admin_pilot.site_generation_pipeline_runs),site_admin_pilot.site_generation_pipeline_step_dto(site_admin_pilot.site_generation_pipeline_steps),site_admin_pilot.site_generation_pipeline_guard(),site_admin_pilot.site_generation_pipeline_open(uuid,uuid,uuid,integer,uuid,bigint,text,text,text),site_admin_pilot.site_generation_pipeline_stage(uuid,uuid,uuid,integer,uuid,bigint,text,text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION site_admin_pilot.site_generation_pipeline_validate_plan(jsonb),site_admin_pilot.site_generation_pipeline_parent(uuid,uuid,uuid,integer,uuid,bigint,text),site_admin_pilot.site_generation_pipeline_run_dto(site_admin_pilot.site_generation_pipeline_runs),site_admin_pilot.site_generation_pipeline_step_dto(site_admin_pilot.site_generation_pipeline_steps),site_admin_pilot.site_generation_pipeline_guard(),site_admin_pilot.site_generation_pipeline_open(uuid,uuid,uuid,integer,uuid,bigint,text,text,text),site_admin_pilot.site_generation_pipeline_stage(uuid,uuid,uuid,integer,uuid,bigint,text,text,text,text,jsonb) TO service_role;
COMMENT ON TABLE site_admin_pilot.site_generation_pipeline_runs IS 'Private immutable-plan pipeline budget per parent journal attempt. Final stage and validated parent result are saved atomically.';
COMMENT ON TABLE site_admin_pilot.site_generation_pipeline_steps IS 'Private fenced stage intents and validated serialized outputs. Unknown is read-only; only one global invalid-output repair is admitted.';
COMMIT;
