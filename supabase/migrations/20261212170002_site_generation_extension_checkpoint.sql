-- Validate the final merged pages of an extension against its authorized source.
-- The model still receives the full recipe and its original immutable plan hash.
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='15s';

DO $migration$
DECLARE
  ns text;
  routine regprocedure;
  definition text;
  old_guard constant text := $original$   IF output_value->'publicationAllowed' IS DISTINCT FROM 'false'::jsonb OR jsonb_typeof(output_value->'pages') IS DISTINCT FROM 'array'
    OR (SELECT jsonb_agg(page->'id' ORDER BY ord) FROM jsonb_array_elements(output_value->'pages') WITH ORDINALITY AS entries(page,ord)) IS DISTINCT FROM r.plan->'pageIds'
    THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_INVALID_REQUEST'; END IF;$original$;
  pilot_sources constant text := $extra$
         UNION ALL SELECT p.project FROM site_admin_pilot.site_static_publications p
           WHERE p.account_id=j.account_id AND p.project_hash=source_hash AND p.project->>'id'=b.project_id
         UNION ALL SELECT p.project FROM site_admin_pilot.site_creation_publications p
           WHERE p.account_id=j.account_id AND p.project_hash=source_hash AND p.project->>'id'=b.project_id$extra$;
  final_guard text;
BEGIN
  FOREACH ns IN ARRAY ARRAY['site_admin_pilot','site_pro_creation'] LOOP
    routine := format('%I.site_generation_pipeline_stage(uuid,uuid,uuid,integer,uuid,bigint,text,text,text,text,jsonb)', ns)::regprocedure;
    definition := replace(pg_get_functiondef(routine), E'\r\n', E'\n');
    final_guard := format($guard$
   DECLARE
     expected_ids jsonb := r.plan->'pageIds';
     source_hash text := j.input_serialized::jsonb->>'sourceProjectHash';
     source_pages jsonb;
     retained text[];
     role_order constant text[] := ARRAY['home','services','service2','service3','area','about','approach','faq','contact'];
     target_count integer := jsonb_array_length(expected_ids);
     candidate text;
     insert_at integer;
   BEGIN
     IF j.operation='refine' AND r.plan->>'scope'='fresh' AND j.input_serialized::jsonb#>>'{redesign,mode}'='extend' THEN
       IF j.result_serialized IS NOT NULL THEN
         -- The first atomic save consumed the extension pin. Only its byte-identical result may replay.
         IF (j.result_serialized,j.result_hash) IS DISTINCT FROM (p_payload->>'projectSerialized',p_payload->>'projectHash') THEN
           RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT';
         END IF;
         SELECT jsonb_agg(page->'id' ORDER BY ord) INTO expected_ids
         FROM jsonb_array_elements(j.result->'pages') WITH ORDINALITY AS saved(page,ord);
       ELSE
         SELECT source.project->'pages' INTO source_pages FROM %1$I.site_account_bases b
         CROSS JOIN LATERAL (
           SELECT d.project FROM %1$I.site_creation_drafts d
             WHERE d.account_id=j.account_id AND d.project_hash=source_hash AND d.project->>'id'=b.project_id
           UNION ALL SELECT prior.result FROM %1$I.site_generation_journals prior
             WHERE prior.account_id=j.account_id AND prior.result_hash=source_hash AND prior.result->>'id'=b.project_id
           %2$s
         ) source
         WHERE b.account_id=j.account_id AND b.project_id=output_value->>'id'
           AND b.extension_journal=j.id AND b.extension_pages=target_count
         LIMIT 1;
         IF jsonb_typeof(source_pages) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
         SELECT array_agg(page->>'id' ORDER BY ord) INTO retained
         FROM jsonb_array_elements(source_pages) WITH ORDINALITY AS original(page,ord);
         IF coalesce(cardinality(retained),0) NOT BETWEEN 3 AND target_count-1
           OR retained[1] IS DISTINCT FROM 'home' OR retained[cardinality(retained)] IS DISTINCT FROM 'contact'
           OR NOT ('services'=ANY(retained)) OR NOT (retained <@ role_order)
           OR (SELECT count(DISTINCT id) FROM unnest(retained) id)<>cardinality(retained) THEN
           RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT';
         END IF;
         -- Mirror siteRevisionPages: keep the original sequence and insert each missing recipe role
         -- immediately before the first retained role with a greater canonical position.
         FOR candidate IN SELECT jsonb_array_elements_text(expected_ids) LOOP
           EXIT WHEN cardinality(retained)=target_count;
           IF candidate=ANY(retained) THEN CONTINUE; END IF;
           SELECT coalesce(min(ord)::integer,cardinality(retained)+1) INTO insert_at
             FROM unnest(retained) WITH ORDINALITY AS present(id,ord)
             WHERE array_position(role_order,id)>array_position(role_order,candidate);
           retained := retained[1:insert_at-1] || ARRAY[candidate] || retained[insert_at:cardinality(retained)];
         END LOOP;
         IF cardinality(retained)<>target_count THEN RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CONFLICT'; END IF;
         expected_ids := to_jsonb(retained);
       END IF;
     END IF;
     %3$s
   END;$guard$, ns, CASE WHEN ns='site_admin_pilot' THEN pilot_sources ELSE '' END,
      replace(old_guard,'r.plan->''pageIds''','expected_ids'));
    IF strpos(definition,old_guard)=0 AND length(definition)-length(replace(definition,final_guard,''))=length(final_guard) THEN CONTINUE; END IF;
    IF length(definition)-length(replace(definition,old_guard,'')) <> length(old_guard) THEN
      RAISE EXCEPTION 'SITE_GENERATION_PIPELINE_CHECKPOINT_SOURCE_CHANGED';
    END IF;
    EXECUTE replace(definition,old_guard,final_guard);
  END LOOP;
END;
$migration$;
COMMIT;
