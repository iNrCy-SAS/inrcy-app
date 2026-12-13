-- Admit the brief edition on new journals. Older admitted plans retain their
-- original fingerprints even when a new worker resumes before the first call.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $migration$
DECLARE
  ns text;
  routine regprocedure;
  definition text;
  previous text;
  replacement text;
BEGIN
  FOREACH ns IN ARRAY ARRAY['site_admin_pilot','site_pro_creation'] LOOP
    routine:=format('%I.site_generation_pipeline_validate_plan(jsonb)',ns)::regprocedure;
    definition:=pg_get_functiondef(routine);
    previous:=$sql$p->'copyEdition' NOT IN ('"concise-v2"'::jsonb,'"light-v3"'::jsonb)$sql$;
    replacement:=$sql$p->'copyEdition' NOT IN ('"concise-v2"'::jsonb,'"light-v3"'::jsonb,'"brief-v4"'::jsonb)$sql$;
    IF length(definition)-length(replace(definition,previous,'')) <> length(previous) THEN
      RAISE EXCEPTION 'Unexpected Sites plan validator: %',ns;
    END IF;
    EXECUTE replace(definition,previous,replacement);

    routine:=format('%I.site_generation_pipeline_open(uuid,uuid,uuid,integer,uuid,bigint,text,text,text)',ns)::regprocedure;
    definition:=pg_get_functiondef(routine);
    previous:=$sql$(plan_value->>'copyEdition' IN ('concise-v2','light-v3') AND r.plan=(plan_value-'copyEdition'))
          OR (plan_value->>'copyEdition'='light-v3'
              AND r.plan=jsonb_set(plan_value,'{copyEdition}','"concise-v2"'::jsonb))$sql$;
    replacement:=$sql$(plan_value->>'copyEdition' IN ('concise-v2','light-v3','brief-v4') AND r.plan=(plan_value-'copyEdition'))
          OR (plan_value->>'copyEdition' IN ('light-v3','brief-v4')
              AND r.plan=jsonb_set(plan_value,'{copyEdition}','"concise-v2"'::jsonb))
          OR (plan_value->>'copyEdition'='brief-v4'
              AND r.plan=jsonb_set(plan_value,'{copyEdition}','"light-v3"'::jsonb))$sql$;
    IF length(definition)-length(replace(definition,previous,'')) <> length(previous) THEN
      RAISE EXCEPTION 'Unexpected Sites admission routine: %',ns;
    END IF;
    EXECUTE replace(definition,previous,replacement);
  END LOOP;
END;
$migration$;
COMMIT;
