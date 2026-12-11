-- Expand static publication capacity from six to eight pages.
-- No publication, project, journal, lease, receipt, ACL or historical hash is rewritten.
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='15s';
LOCK TABLE site_admin_pilot.site_static_publications IN SHARE ROW EXCLUSIVE MODE;
DO $caps$
DECLARE
 function_id regprocedure := 'site_admin_pilot.site_static_publication_step(uuid,uuid,uuid,uuid,integer,uuid,text,text,jsonb,jsonb,text,jsonb)'::regprocedure;
 current_source text; definition text; constraint_expression text;
 old_constraint constant text := '((jsonb_typeof(pages) = ''array''::text) AND (jsonb_array_length(pages) <= 6))';
 new_constraint constant text := '((jsonb_typeof(pages) = ''array''::text) AND (jsonb_array_length(pages) <= 8))';
BEGIN
 SELECT replace(prosrc,E'\r\n',E'\n'),pg_get_functiondef(oid) INTO STRICT current_source,definition FROM pg_proc WHERE oid=function_id;
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT constraint_expression FROM pg_constraint
 WHERE conrelid='site_admin_pilot.site_static_publications'::regclass AND conname='site_static_publications_pages_check' AND contype='c';
 IF md5(current_source)='9c5504055f4f4d32b972decfe56084f1' AND constraint_expression=new_constraint THEN RETURN; END IF;
 IF md5(current_source)<>'42608faab2062dc9a88de2b67ccb7ce8' OR constraint_expression<>old_constraint THEN RAISE EXCEPTION 'SITE_STATIC_PAGE_CAP_SOURCE_CHANGED'; END IF;
 IF length(definition)-length(replace(definition,'jsonb_array_length(p_pages) NOT BETWEEN 3 AND 6',''))<>length('jsonb_array_length(p_pages) NOT BETWEEN 3 AND 6') THEN RAISE EXCEPTION 'SITE_STATIC_PAGE_CAP_SOURCE_CHANGED'; END IF;
 ALTER TABLE site_admin_pilot.site_static_publications DROP CONSTRAINT site_static_publications_pages_check;
 ALTER TABLE site_admin_pilot.site_static_publications ADD CONSTRAINT site_static_publications_pages_check CHECK(jsonb_typeof(pages)='array' AND jsonb_array_length(pages)<=8);
 EXECUTE replace(definition,'jsonb_array_length(p_pages) NOT BETWEEN 3 AND 6','jsonb_array_length(p_pages) NOT BETWEEN 3 AND 8');
 IF (SELECT md5(replace(prosrc,E'\r\n',E'\n')) FROM pg_proc WHERE oid=function_id)<>'9c5504055f4f4d32b972decfe56084f1' THEN RAISE EXCEPTION 'SITE_STATIC_PAGE_CAP_RESULT_CHANGED'; END IF;
END;$caps$;
COMMIT;
