-- Allow a fresh composition plan for an explicitly authorized revision of an existing site.
-- CREATE OR REPLACE preserves the RPC signatures, owners, grants and security-invoker settings.
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='15s';

CREATE OR REPLACE FUNCTION site_admin_pilot.site_generation_pipeline_open(
  p_account_id uuid, p_actor_id uuid, p_journal_id uuid, p_attempt integer, p_worker_id uuid,
  p_fence bigint, p_input_hash text, p_plan_serialized text, p_plan_hash text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE
  j site_admin_pilot.site_generation_journals%ROWTYPE;
  r site_admin_pilot.site_generation_pipeline_runs%ROWTYPE;
  plan_value jsonb;
  frozen jsonb;
  redesign jsonb;
  target_pages jsonb;
  v_now timestamptz=clock_timestamp();
BEGIN
  j=site_admin_pilot.site_generation_pipeline_parent(p_account_id,p_actor_id,p_journal_id,p_attempt,p_worker_id,p_fence,p_input_hash);
  IF p_plan_serialized IS NULL OR octet_length(p_plan_serialized)>32768 OR coalesce(p_plan_hash,'')!~'^[a-f0-9]{64}$'
    OR encode(sha256(convert_to(p_plan_serialized,'UTF8')),'hex') IS DISTINCT FROM p_plan_hash THEN
    RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST';
  END IF;
  BEGIN
    plan_value=p_plan_serialized::jsonb;
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST';
  END;
  PERFORM site_admin_pilot.site_generation_pipeline_validate_plan(plan_value);
  IF j.operation='generate' AND plan_value->>'scope' IS DISTINCT FROM 'fresh' THEN
    RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT';
  END IF;
  IF j.operation='refine' AND plan_value->>'scope'='fresh' THEN
    frozen=j.input_serialized::jsonb;
    redesign=frozen->'redesign';
    -- These are the new-project recipe pages, including for an extension whose final merge retains legacy pages.
    target_pages=CASE redesign->'pageCount'
      WHEN '4'::jsonb THEN '["home","services","about","contact"]'::jsonb
      WHEN '6'::jsonb THEN '["home","services","service2","service3","about","contact"]'::jsonb
      WHEN '8'::jsonb THEN '["home","services","service2","service3","area","about","faq","contact"]'::jsonb
    END;
    IF jsonb_typeof(redesign) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
    IF frozen->'version' IS DISTINCT FROM '1'::jsonb OR frozen->>'operation' IS DISTINCT FROM 'refine'
      OR frozen->>'accountId' IS DISTINCT FROM j.account_id::text OR frozen->>'dnaRevision' IS DISTINCT FROM j.dna_revision
      OR coalesce(frozen->>'sourceProjectHash','') !~ '^[a-f0-9]{64}$' OR frozen ?| ARRAY['blockTarget','refinementMode']
      OR redesign-ARRAY['mode','pageCount','designIdentity'] <> '{}'::jsonb
      OR coalesce(redesign->>'mode','') NOT IN ('rebuild','extend') OR coalesce(redesign->>'designIdentity','') NOT IN ('luxury','dynamic','authentic')
      OR target_pages IS NULL OR plan_value->'pageIds' IS DISTINCT FROM target_pages THEN
      RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT';
    END IF;
  END IF;

  SELECT * INTO r FROM site_admin_pilot.site_generation_pipeline_runs WHERE journal_id=p_journal_id AND attempt=p_attempt FOR UPDATE;
  IF FOUND THEN
    IF (r.account_id,r.actor_id,r.worker_id,r.fence,r.input_hash,r.plan_serialized,r.plan_hash)
      IS DISTINCT FROM (p_account_id,p_actor_id,p_worker_id,p_fence,p_input_hash,p_plan_serialized,p_plan_hash) THEN
      RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT';
    END IF;
  ELSE
    IF j.status<>'processing' OR j.lease_expires_at<=v_now OR j.credit_state NOT IN('reserved','not_required') OR j.result_serialized IS NOT NULL
      OR j.provider_deadline_at IS NOT NULL AND j.provider_deadline_at<=v_now THEN
      RETURN jsonb_build_object('run',NULL,'stage',NULL,'dispatchAllowed',false);
    END IF;
    -- The normal base authorization pinned this exact journal, source snapshot and page count before external_started.
    -- Successful finalization clears the base pin. Reopening its existing immutable run above remains read-only.
    IF target_pages IS NOT NULL THEN
      PERFORM 1 FROM site_admin_pilot.site_account_bases
       WHERE account_id=j.account_id AND project_id IS NOT NULL AND extension_journal=j.id
         AND extension_pages=jsonb_array_length(target_pages) FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
    END IF;
    INSERT INTO site_admin_pilot.site_generation_pipeline_runs
      (journal_id,attempt,account_id,actor_id,worker_id,fence,input_hash,plan_serialized,plan_hash,plan,started_at,deadline_at,updated_at)
      VALUES (p_journal_id,p_attempt,p_account_id,p_actor_id,p_worker_id,p_fence,p_input_hash,p_plan_serialized,p_plan_hash,plan_value,
        v_now,least(v_now+interval '240 seconds',j.lease_expires_at,coalesce(j.provider_deadline_at,v_now+interval '240 seconds')),v_now) RETURNING * INTO r;
  END IF;
  RETURN jsonb_build_object('run',site_admin_pilot.site_generation_pipeline_run_dto(r),'stage',NULL,'dispatchAllowed',false);
END;
$$;

CREATE OR REPLACE FUNCTION site_pro_creation.site_generation_pipeline_open(
  p_account_id uuid, p_actor_id uuid, p_journal_id uuid, p_attempt integer, p_worker_id uuid,
  p_fence bigint, p_input_hash text, p_plan_serialized text, p_plan_hash text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE
  j site_pro_creation.site_generation_journals%ROWTYPE;
  r site_pro_creation.site_generation_pipeline_runs%ROWTYPE;
  plan_value jsonb;
  frozen jsonb;
  redesign jsonb;
  target_pages jsonb;
  v_now timestamptz=clock_timestamp();
BEGIN
  j=site_pro_creation.site_generation_pipeline_parent(p_account_id,p_actor_id,p_journal_id,p_attempt,p_worker_id,p_fence,p_input_hash);
  IF p_plan_serialized IS NULL OR octet_length(p_plan_serialized)>32768 OR coalesce(p_plan_hash,'')!~'^[a-f0-9]{64}$'
    OR encode(sha256(convert_to(p_plan_serialized,'UTF8')),'hex') IS DISTINCT FROM p_plan_hash THEN
    RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST';
  END IF;
  BEGIN
    plan_value=p_plan_serialized::jsonb;
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST';
  END;
  PERFORM site_pro_creation.site_generation_pipeline_validate_plan(plan_value);
  IF j.operation='generate' AND plan_value->>'scope' IS DISTINCT FROM 'fresh' THEN
    RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT';
  END IF;
  IF j.operation='refine' AND plan_value->>'scope'='fresh' THEN
    frozen=j.input_serialized::jsonb;
    redesign=frozen->'redesign';
    -- These are the new-project recipe pages, including for an extension whose final merge retains legacy pages.
    target_pages=CASE redesign->'pageCount'
      WHEN '4'::jsonb THEN '["home","services","about","contact"]'::jsonb
      WHEN '6'::jsonb THEN '["home","services","service2","service3","about","contact"]'::jsonb
      WHEN '8'::jsonb THEN '["home","services","service2","service3","area","about","faq","contact"]'::jsonb
    END;
    IF jsonb_typeof(redesign) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
    IF frozen->'version' IS DISTINCT FROM '1'::jsonb OR frozen->>'operation' IS DISTINCT FROM 'refine'
      OR frozen->>'accountId' IS DISTINCT FROM j.account_id::text OR frozen->>'dnaRevision' IS DISTINCT FROM j.dna_revision
      OR coalesce(frozen->>'sourceProjectHash','') !~ '^[a-f0-9]{64}$' OR frozen ?| ARRAY['blockTarget','refinementMode']
      OR redesign-ARRAY['mode','pageCount','designIdentity'] <> '{}'::jsonb
      OR coalesce(redesign->>'mode','') NOT IN ('rebuild','extend') OR coalesce(redesign->>'designIdentity','') NOT IN ('luxury','dynamic','authentic')
      OR target_pages IS NULL OR plan_value->'pageIds' IS DISTINCT FROM target_pages THEN
      RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT';
    END IF;
  END IF;

  SELECT * INTO r FROM site_pro_creation.site_generation_pipeline_runs WHERE journal_id=p_journal_id AND attempt=p_attempt FOR UPDATE;
  IF FOUND THEN
    IF (r.account_id,r.actor_id,r.worker_id,r.fence,r.input_hash,r.plan_serialized,r.plan_hash)
      IS DISTINCT FROM (p_account_id,p_actor_id,p_worker_id,p_fence,p_input_hash,p_plan_serialized,p_plan_hash) THEN
      RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT';
    END IF;
  ELSE
    IF NOT site_pro_creation.premium_active(p_account_id,p_actor_id) THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_ACCESS_DENIED'; END IF;
    IF j.status<>'processing' OR j.lease_expires_at<=v_now OR j.credit_state NOT IN('reserved','not_required') OR j.result_serialized IS NOT NULL
      OR j.provider_deadline_at IS NOT NULL AND j.provider_deadline_at<=v_now THEN
      RETURN jsonb_build_object('run',NULL,'stage',NULL,'dispatchAllowed',false);
    END IF;
    -- The normal base authorization pinned this exact journal, source snapshot and page count before external_started.
    -- Successful finalization clears the base pin. Reopening its existing immutable run above remains read-only.
    IF target_pages IS NOT NULL THEN
      PERFORM 1 FROM site_pro_creation.site_account_bases
       WHERE account_id=j.account_id AND project_id IS NOT NULL AND extension_journal=j.id
         AND extension_pages=jsonb_array_length(target_pages) FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
    END IF;
    INSERT INTO site_pro_creation.site_generation_pipeline_runs
      (journal_id,attempt,account_id,actor_id,worker_id,fence,input_hash,plan_serialized,plan_hash,plan,started_at,deadline_at,updated_at)
      VALUES (p_journal_id,p_attempt,p_account_id,p_actor_id,p_worker_id,p_fence,p_input_hash,p_plan_serialized,p_plan_hash,plan_value,
        v_now,least(v_now+interval '240 seconds',j.lease_expires_at,coalesce(j.provider_deadline_at,v_now+interval '240 seconds')),v_now) RETURNING * INTO r;
  END IF;
  RETURN jsonb_build_object('run',site_pro_creation.site_generation_pipeline_run_dto(r),'stage',NULL,'dispatchAllowed',false);
END;
$$;

COMMIT;
