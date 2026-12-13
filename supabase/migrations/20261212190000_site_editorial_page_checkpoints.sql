-- Admit one independently journaled writing request per page of a new composition.
-- Existing run identities, receipts, budgets, models and RPC grants are preserved.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='35s';

CREATE FUNCTION pg_temp.site_replace_once(source text, previous text, replacement text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  IF length(source)-length(replace(source,previous,'')) <> length(previous) THEN
    RAISE EXCEPTION 'Unexpected Sites RPC version at %',left(previous,60);
  END IF;
  RETURN replace(source,previous,replacement);
END;$$;

DO $migration$
DECLARE
  ns text; routine regprocedure; def text; model_check name;
  all_stages constant text := $stages$'direction','writing','seo','write_home','write_services','write_service2','write_service3','write_area','write_about','write_faq','write_contact'$stages$;
  validate_v2 constant text := $validation$
  IF p->'version' = '2'::jsonb THEN
    DECLARE
      ids jsonb := p->'pageIds'; n integer; names text[]; stage_name text; idx integer;
      item jsonb; expected_model text; expected_tokens integer; expected_timeout integer;
    BEGIN
      IF p-ARRAY['version','scope','pageIds','stages'] <> '{}'::jsonb OR p->>'scope' IS DISTINCT FROM 'fresh'
        OR jsonb_typeof(ids) IS DISTINCT FROM 'array' OR jsonb_typeof(p->'stages') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST';
      END IF;
      n := jsonb_array_length(ids);
      IF n NOT IN (4,6,8) OR ids IS DISTINCT FROM (CASE n
        WHEN 4 THEN '["home","services","about","contact"]'::jsonb
        WHEN 6 THEN '["home","services","service2","service3","about","contact"]'::jsonb
        ELSE '["home","services","service2","service3","area","about","faq","contact"]'::jsonb END)
        OR jsonb_array_length(p->'stages') <> n+2 THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
      names := ARRAY['direction'] || ARRAY(SELECT 'write_'||id FROM jsonb_array_elements_text(ids) WITH ORDINALITY AS pages(id,seq) ORDER BY seq) || ARRAY['seo'];
      FOR idx IN 1..array_length(names,1) LOOP
        stage_name := names[idx]; item := p->'stages'->(idx-1);
        expected_model := 'anthropic/claude-opus-5.5';
        IF stage_name='direction' THEN expected_tokens:=2500+500*n; expected_timeout:=90000;
        ELSIF stage_name='seo' THEN
          expected_tokens:=1500+500*n; expected_timeout:=40000; expected_model:=item->>'model';
          IF expected_model IS NULL OR expected_model NOT IN ('openai/gpt-6.1-sol','openai/gpt-6.2-sol') THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
        ELSIF stage_name IN ('write_home','write_services','write_service2','write_service3') THEN expected_tokens:=9000; expected_timeout:=105000;
        ELSE expected_tokens:=6000; expected_timeout:=90000;
        END IF;
        IF item IS DISTINCT FROM jsonb_build_object('stage',stage_name,'model',expected_model,'maxOutputTokens',expected_tokens,'timeoutMs',expected_timeout) THEN
          RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST';
        END IF;
      END LOOP;
      RETURN;
    END;
  END IF;
$validation$;
BEGIN
  FOREACH ns IN ARRAY ARRAY['site_admin_pilot','site_pro_creation'] LOOP
    EXECUTE format($ddl$ALTER TABLE %I.site_generation_pipeline_runs
      DROP CONSTRAINT site_generation_pipeline_runs_max_calls_check,
      DROP CONSTRAINT site_generation_pipeline_runs_calls_check,
      DROP CONSTRAINT site_generation_pipeline_runs_max_reserved_output_tokens_check,
      DROP CONSTRAINT site_generation_pipeline_runs_reserved_output_tokens_check,
      DROP CONSTRAINT site_generation_pipeline_runs_max_duration_seconds_check,
      DROP CONSTRAINT site_generation_pipeline_runs_check1,
      ADD CONSTRAINT site_pipeline_budget_by_plan CHECK (
        (plan->'version'='1'::jsonb AND (max_calls,max_reserved_output_tokens,max_duration_seconds)=(4,54000,240))
        OR (plan->'version'='2'::jsonb AND (max_calls,max_reserved_output_tokens,max_duration_seconds)=(jsonb_array_length(plan->'pageIds')+3,85000,660))),
      ADD CHECK(calls BETWEEN 0 AND max_calls AND reserved_output_tokens BETWEEN 0 AND max_reserved_output_tokens),
      ADD CHECK(deadline_at>started_at AND deadline_at<=started_at+make_interval(secs=>max_duration_seconds))$ddl$,ns);
    SELECT c.conname INTO STRICT model_check FROM pg_constraint c
    WHERE c.conrelid=format('%I.site_generation_pipeline_steps',ns)::regclass AND c.contype='c'
      AND ARRAY(SELECT a.attname::text FROM unnest(c.conkey) k JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k ORDER BY a.attname)=ARRAY['model','stage'];
    EXECUTE format($ddl$ALTER TABLE %I.site_generation_pipeline_steps
      DROP CONSTRAINT site_generation_pipeline_steps_stage_check, DROP CONSTRAINT %I,
      ADD CONSTRAINT site_generation_pipeline_steps_stage_check CHECK (stage IN (%s)),
      ADD CONSTRAINT site_generation_pipeline_steps_stage_model_check CHECK (
        (stage='direction' AND model IN ('anthropic/claude-sonnet-5.5','anthropic/claude-opus-5.5'))
        OR ((stage='writing' OR left(stage,6)='write_') AND model='anthropic/claude-opus-5.5')
        OR (stage='seo' AND model IN ('openai/gpt-6.1-sol','openai/gpt-6.2-sol')))$ddl$,ns,model_check,all_stages);
    routine:=format('%I.site_generation_pipeline_validate_plan(jsonb)',ns)::regprocedure;
    def:=replace(pg_get_functiondef(routine),E'\r\n',E'\n');
    EXECUTE pg_temp.site_replace_once(def,E'BEGIN\n IF jsonb_typeof(p)',E'BEGIN\n'||validate_v2||E'\n IF jsonb_typeof(p)');

    routine:=format('%I.site_generation_pipeline_open(uuid,uuid,uuid,integer,uuid,bigint,text,text,text)',ns)::regprocedure;
    def:=replace(pg_get_functiondef(routine),E'\r\n',E'\n');
    -- A new client may attach to an older paid job. Its stored exact hash is
    -- returned so the caller can verify the old plan and dispatch only that.
    def:=pg_temp.site_replace_once(def,'IF (r.account_id,r.actor_id,r.worker_id,r.fence,r.input_hash,r.plan_serialized,r.plan_hash)',
      format($open$IF plan_value->'version'='2'::jsonb AND r.plan->'version'='1'::jsonb AND r.plan->'pageIds'=plan_value->'pageIds'
          AND r.plan->>'scope'='fresh' AND (r.account_id,r.actor_id,r.worker_id,r.fence,r.input_hash)=(p_account_id,p_actor_id,p_worker_id,p_fence,p_input_hash) THEN
          RETURN jsonb_build_object('run',%I.site_generation_pipeline_run_dto(r),'stage',NULL,'dispatchAllowed',false);
        END IF;
        IF (r.account_id,r.actor_id,r.worker_id,r.fence,r.input_hash,r.plan_serialized,r.plan_hash)$open$,ns));
    def:=pg_temp.site_replace_once(def,'plan_hash,plan,started_at,deadline_at,updated_at)','plan_hash,plan,max_calls,max_reserved_output_tokens,max_duration_seconds,started_at,deadline_at,updated_at)');
    def:=pg_temp.site_replace_once(def,'p_plan_serialized,p_plan_hash,plan_value,',
      $open$p_plan_serialized,p_plan_hash,plan_value,
        CASE WHEN plan_value->'version'='2'::jsonb THEN jsonb_array_length(plan_value->'pageIds')+3 ELSE 4 END,
        CASE WHEN plan_value->'version'='2'::jsonb THEN 85000 ELSE 54000 END,
        CASE WHEN plan_value->'version'='2'::jsonb THEN 660 ELSE 240 END,$open$);
    def:=pg_temp.site_replace_once(def,$old$least(v_now+interval '240 seconds',j.lease_expires_at,coalesce(j.provider_deadline_at,v_now+interval '240 seconds'))$old$,
      $new$least(v_now+make_interval(secs=>CASE WHEN plan_value->'version'='2'::jsonb THEN 660 ELSE 240 END),j.lease_expires_at,j.provider_deadline_at)$new$);
    EXECUTE def;

    routine:=format('%I.site_generation_pipeline_stage(uuid,uuid,uuid,integer,uuid,bigint,text,text,text,text,jsonb)',ns)::regprocedure;
    def:=replace(pg_get_functiondef(routine),E'\r\n',E'\n');
    def:=pg_temp.site_replace_once(def,$old$coalesce(p_stage,'') NOT IN('direction','writing','seo')$old$,'coalesce(p_stage,'''') NOT IN('||all_stages||')');
    def:=pg_temp.site_replace_once(def,$old$IF s.state='completed' THEN$old$,$new$IF left(p_stage,6)='write_' AND
      (jsonb_typeof(output_value->'pages') IS DISTINCT FROM 'array' OR output_value->'pages'->0->>'id' IS DISTINCT FROM substring(p_stage from 7)
       OR output_value->'pages'->1 IS NOT NULL) THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
    IF s.state='completed' THEN$new$);
    EXECUTE def;

    routine:=format('%I.site_generation_journal_begin(uuid,uuid,jsonb,text,uuid,integer)',ns)::regprocedure;
    def:=pg_get_functiondef(routine);
    def:=pg_temp.site_replace_once(def,'p_lease_seconds>600','p_lease_seconds>750');
    def:=pg_temp.site_replace_once(def,'if dk is null or pk is null',
      $new$if p_lease_seconds>600 and not (input_value->>'operation'='generate' or
        (input_value->>'operation'='refine' and coalesce(input_value#>>'{redesign,mode}','') in ('rebuild','extend'))) then raise exception 'SITE_GENERATION_JOURNAL_INVALID_REQUEST';end if;
      if dk is null or pk is null$new$);
    EXECUTE def;
    routine:=format('%I.site_generation_journal_step(uuid,uuid,uuid,bigint,integer,text,jsonb)',ns)::regprocedure;
    def:=pg_get_functiondef(routine);
    def:=pg_temp.site_replace_once(def,$old$provider_deadline_at=v_now+interval '10 minutes'$old$,
      $new$provider_deadline_at=greatest(v_now+interval '10 minutes',j.lease_expires_at)$new$);
    EXECUTE def;

    routine:=format('%I.site_generation_progress(uuid,uuid,uuid)',ns)::regprocedure;
    def:=replace(pg_get_functiondef(routine),E'\r\n',E'\n');
    def:=pg_temp.site_replace_once(def,$old$SELECT DISTINCT st.stage FROM$old$,$new$SELECT DISTINCT CASE WHEN left(st.stage,6)='write_' THEN 'writing' ELSE st.stage END AS stage FROM$new$);
    def:=pg_temp.site_replace_once(def,$old$AND st.stage IN ('direction','writing','seo')
    ORDER BY st.stage$old$,format($new$AND (st.stage IN ('direction','writing','seo') OR (left(st.stage,6)='write_' AND NOT EXISTS (
      SELECT 1 FROM %1$I.site_generation_pipeline_runs r CROSS JOIN LATERAL jsonb_array_elements_text(r.plan->'pageIds') pages(page_id)
      WHERE r.journal_id=j.id AND r.attempt=j.attempt AND NOT EXISTS (
        SELECT 1 FROM %1$I.site_generation_pipeline_steps done WHERE done.journal_id=j.id AND done.attempt=j.attempt AND done.state='completed' AND done.stage='write_'||pages.page_id))))
    ORDER BY stage$new$,ns));
    EXECUTE def;
  END LOOP;
END;$migration$;
NOTIFY pgrst,'reload schema';
COMMIT;
