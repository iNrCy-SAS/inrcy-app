-- Additive model update: retain legacy Sonnet/6.2 checkpoints and their hashes.
-- No existing run, step, result, credit, ACL, trigger, or publication is rewritten.
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='15s';

DO $migration$
DECLARE found_name name; definition text;
BEGIN
 -- Identify the sole stage/model pair constraint by its exact two columns,
 -- rather than relying on PostgreSQL's generated constraint name.
 SELECT c.conname,pg_catalog.pg_get_constraintdef(c.oid) INTO STRICT found_name,definition
 FROM pg_catalog.pg_constraint c
 WHERE c.conrelid='site_admin_pilot.site_generation_pipeline_steps'::regclass AND c.contype='c'
   AND pg_catalog.cardinality(c.conkey)=2
   AND c.conkey @> ARRAY[(SELECT attnum FROM pg_catalog.pg_attribute WHERE attrelid=c.conrelid AND attname='stage'),
                        (SELECT attnum FROM pg_catalog.pg_attribute WHERE attrelid=c.conrelid AND attname='model')]::smallint[];
 IF pg_catalog.strpos(definition,'anthropic/claude-sonnet-5.5')=0
   OR pg_catalog.strpos(definition,'anthropic/claude-opus-5.5')=0
   OR pg_catalog.strpos(definition,'openai/gpt-6.2-sol')=0 THEN
  RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_MODEL_CONSTRAINT_UNEXPECTED';
 END IF;
 EXECUTE pg_catalog.format('ALTER TABLE site_admin_pilot.site_generation_pipeline_steps DROP CONSTRAINT %I',found_name);
 ALTER TABLE site_admin_pilot.site_generation_pipeline_steps
  ADD CONSTRAINT site_generation_pipeline_steps_stage_model_check
  CHECK((stage='direction' AND model IN('anthropic/claude-sonnet-5.5','anthropic/claude-opus-5.5'))
     OR(stage='writing' AND model='anthropic/claude-opus-5.5')
     OR(stage='seo' AND model IN('openai/gpt-6.2-sol','openai/gpt-6.1-sol')));
END;$migration$;

CREATE OR REPLACE FUNCTION site_admin_pilot.site_generation_pipeline_validate_plan(p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE item jsonb; page jsonb; seen text[]='{}'; prior integer=0; position integer; total integer=0; name text; permitted text[];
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
  permitted=CASE name WHEN 'direction' THEN ARRAY['anthropic/claude-sonnet-5.5','anthropic/claude-opus-5.5'] WHEN 'writing' THEN ARRAY['anthropic/claude-opus-5.5'] WHEN 'seo' THEN ARRAY['openai/gpt-6.2-sol','openai/gpt-6.1-sol'] END;
  IF position IS NULL OR position<=prior OR coalesce((item->>'model')=ANY(permitted),false) IS NOT TRUE OR(item->>'timeoutMs')::integer>110000 OR(item->>'maxOutputTokens')::integer>18000
   THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
  prior=position; total=total+(item->>'maxOutputTokens')::integer;
 END LOOP;
 IF total>54000 THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;
END;$$;

-- CREATE OR REPLACE preserves the private function owner and existing grants.
COMMIT;
