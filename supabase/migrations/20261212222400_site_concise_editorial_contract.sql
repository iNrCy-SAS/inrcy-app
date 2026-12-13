-- Store the new copy budget in the immutable plan before any writer is dispatched.
-- Reopening its exact predecessor returns that predecessor's original hash.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';

DO $migration$
DECLARE
  ns text;
  routine regprocedure;
  def text;
  previous text;
  replacement text;
BEGIN
  FOREACH ns IN ARRAY ARRAY['site_admin_pilot','site_pro_creation'] LOOP
    routine:=format('%I.site_generation_pipeline_validate_plan(jsonb)',ns)::regprocedure;
    def:=pg_get_functiondef(routine);
    previous:=$sql$IF p-ARRAY['version','scope','pageIds','stages'] <> '{}'::jsonb OR p->>'scope' IS DISTINCT FROM 'fresh'$sql$;
    replacement:=$sql$IF p-ARRAY['version','scope','pageIds','stages','copyEdition'] <> '{}'::jsonb
        OR (p ? 'copyEdition' AND p->'copyEdition' IS DISTINCT FROM '"concise-v2"'::jsonb)
        OR p->>'scope' IS DISTINCT FROM 'fresh'$sql$;
    IF length(def)-length(replace(def,previous,'')) <> length(previous) THEN
      RAISE EXCEPTION 'Unexpected Sites plan validator: %',ns;
    END IF;
    EXECUTE replace(def,previous,replacement);

    routine:=format('%I.site_generation_pipeline_open(uuid,uuid,uuid,integer,uuid,bigint,text,text,text)',ns)::regprocedure;
    def:=pg_get_functiondef(routine);
    previous:=$sql$r.plan->'version'='1'::jsonb AND r.plan->'pageIds'=plan_value->'pageIds'$sql$;
    replacement:=$sql$((r.plan->'version'='1'::jsonb AND r.plan->'pageIds'=plan_value->'pageIds')
          OR (plan_value->>'copyEdition'='concise-v2' AND r.plan=(plan_value-'copyEdition')))$sql$;
    -- The existing account, actor, worker, fence and input identity checks still apply.
    IF length(def)-length(replace(def,previous,'')) <> length(previous) THEN
      RAISE EXCEPTION 'Unexpected Sites admission routine: %',ns;
    END IF;
    EXECUTE replace(def,previous,replacement);
  END LOOP;
END;
$migration$;
COMMIT;
