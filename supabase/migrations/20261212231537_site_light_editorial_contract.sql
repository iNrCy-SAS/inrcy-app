-- Admit the shorter edition for new sites. A retry of an older run must keep
-- its original plan and writer request hashes, even before its first stage.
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
    previous:=$sql$p->'copyEdition' IS DISTINCT FROM '"concise-v2"'::jsonb$sql$;
    replacement:=$sql$p->'copyEdition' NOT IN ('"concise-v2"'::jsonb,'"light-v3"'::jsonb)$sql$;
    IF length(def)-length(replace(def,previous,'')) <> length(previous) THEN
      RAISE EXCEPTION 'Unexpected Sites plan validator: %',ns;
    END IF;
    EXECUTE replace(def,previous,replacement);

    routine:=format('%I.site_generation_pipeline_open(uuid,uuid,uuid,integer,uuid,bigint,text,text,text)',ns)::regprocedure;
    def:=pg_get_functiondef(routine);
    previous:=$sql$(plan_value->>'copyEdition'='concise-v2' AND r.plan=(plan_value-'copyEdition'))$sql$;
    replacement:=$sql$(plan_value->>'copyEdition' IN ('concise-v2','light-v3') AND r.plan=(plan_value-'copyEdition'))
          OR (plan_value->>'copyEdition'='light-v3'
              AND r.plan=jsonb_set(plan_value,'{copyEdition}','"concise-v2"'::jsonb))$sql$;
    IF length(def)-length(replace(def,previous,'')) <> length(previous) THEN
      RAISE EXCEPTION 'Unexpected Sites admission routine: %',ns;
    END IF;
    EXECUTE replace(def,previous,replacement);
  END LOOP;
END;
$migration$;
COMMIT;
