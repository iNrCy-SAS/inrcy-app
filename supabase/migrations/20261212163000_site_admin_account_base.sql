BEGIN;

-- A draft, publication, domain, subscription or journal can change without freeing the account's site.
CREATE TABLE site_admin_pilot.site_account_bases (
  account_id uuid PRIMARY KEY REFERENCES public.inrcy_accounts(id) ON DELETE RESTRICT,
  source_kind text NOT NULL CHECK (source_kind IN ('generation','import','existing')),
  source_key text,
  project_id text CHECK (length(project_id) BETWEEN 1 AND 120),
  allowed_pages integer CHECK (allowed_pages BETWEEN 1 AND 9),
  extension_journal uuid, extension_pages integer CHECK (extension_pages IN (4,6,8)),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((source_kind='existing' AND source_key IS NULL AND project_id IS NOT NULL)
     OR (source_kind='import' AND source_key ~ '^[0-9a-f]{64}$' AND source_key IS NOT NULL AND project_id IS NOT NULL)
     OR (source_kind='generation' AND source_key IS NOT NULL))
);
ALTER TABLE site_admin_pilot.site_account_bases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON site_admin_pilot.site_account_bases FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE(source_kind,source_key,project_id,allowed_pages,extension_journal,extension_pages) ON site_admin_pilot.site_account_bases TO service_role;

-- Prefer the project actually served, then a confirmed WordPress site, then the most recent saved copy.
-- Previous alternate drafts remain readable by their explicit recovery keys.
WITH evidence AS (
  SELECT s.account_id,p.project,0 AS priority,p.updated_at AS seen,p.id FROM site_admin_pilot.site_static_sites s
    JOIN site_admin_pilot.site_static_publications p ON p.id=s.current_publication_id AND p.status='applied'
  UNION ALL SELECT account_id,project,1,updated_at,id FROM site_admin_pilot.site_creation_publications WHERE status='applied'
  UNION ALL SELECT account_id,project,2,updated_at,id FROM site_admin_pilot.site_creation_drafts
  UNION ALL SELECT account_id,result,3,updated_at,id FROM site_admin_pilot.site_generation_journals WHERE result IS NOT NULL
  UNION ALL SELECT account_id,project,4,updated_at,id FROM site_admin_pilot.site_static_publications
  UNION ALL SELECT account_id,project,5,updated_at,id FROM site_admin_pilot.site_creation_publications
), canonical AS (
  SELECT DISTINCT ON(account_id) account_id,project FROM evidence
  WHERE length(project->>'id') BETWEEN 1 AND 120 ORDER BY account_id,priority,seen DESC,id DESC
)
INSERT INTO site_admin_pilot.site_account_bases(account_id,source_kind,source_key,project_id,allowed_pages)
SELECT account_id,CASE WHEN project#>>'{importSource,sourceHash}' ~ '^[a-f0-9]{64}$' THEN 'import' ELSE 'existing' END,
  CASE WHEN project#>>'{importSource,sourceHash}' ~ '^[a-f0-9]{64}$' THEN project#>>'{importSource,sourceHash}' END,
  project->>'id',jsonb_array_length(project->'pages') FROM canonical;
-- An already dispatched first generation must be able to finish after the code upgrade.
INSERT INTO site_admin_pilot.site_account_bases(account_id,source_kind,source_key)
SELECT DISTINCT ON(account_id) account_id,'generation',id::text FROM site_admin_pilot.site_generation_journals
WHERE operation='generate' AND status IN ('processing','unknown') AND result IS NULL AND external_started_at IS NOT NULL
ORDER BY account_id,updated_at DESC,id DESC ON CONFLICT(account_id) DO NOTHING;

-- A published site may predate draft storage, or its only other drafts may describe an abandoned site.
-- Reuse the exact validated publication bytes and checksum. Its historical date preserves newer edits to the same site.
INSERT INTO site_admin_pilot.site_creation_drafts
  (account_id,actor_id,draft_key,prepare_key,publication_key,project_serialized,project_hash,project,domain_context,created_at,updated_at)
SELECT p.account_id,p.actor_id,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),p.project_serialized,p.project_hash,p.project,NULL,p.created_at,p.updated_at
FROM site_admin_pilot.site_static_sites s
JOIN site_admin_pilot.site_static_publications p ON p.id=s.current_publication_id AND p.status='applied' AND p.account_id=s.account_id
JOIN site_admin_pilot.site_account_bases b ON b.account_id=p.account_id AND b.project_id=p.project->>'id'
WHERE NOT EXISTS(SELECT 1 FROM site_admin_pilot.site_creation_drafts d WHERE d.account_id=p.account_id AND d.project_hash=p.project_hash);

CREATE FUNCTION site_admin_pilot.site_base_project_assert(p_account_id uuid,p_actor_id uuid,p_project_id text,p_import_hash text,p_pages integer)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE b site_admin_pilot.site_account_bases;
BEGIN
  PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
  SELECT * INTO b FROM site_admin_pilot.site_account_bases WHERE account_id=p_account_id;
  IF NOT FOUND OR b.project_id IS NULL OR b.project_id IS DISTINCT FROM p_project_id
    OR p_pages IS NULL OR b.allowed_pages IS DISTINCT FROM p_pages
    OR (b.source_kind='import' AND b.source_key IS DISTINCT FROM p_import_hash)
    OR (b.source_kind<>'import' AND p_import_hash IS NOT NULL)
    THEN RAISE EXCEPTION 'SITE_BASE_ALREADY_EXISTS'; END IF;
  RETURN true;
END; $$;

CREATE FUNCTION site_admin_pilot.site_base_import_claim(p_account_id uuid,p_actor_id uuid,p_source_hash text,p_candidate_id text,p_pages integer,p_existing_only boolean)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE b site_admin_pilot.site_account_bases;
BEGIN
  PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
  IF p_pages IS NULL OR p_pages NOT BETWEEN 3 AND 8 OR p_source_hash IS NULL OR p_source_hash !~ '^[a-f0-9]{64}$' OR p_candidate_id IS NULL OR p_candidate_id !~ '^import-[a-f0-9]{32}$'
    THEN RAISE EXCEPTION 'SITE_INVALID_REQUEST'; END IF;
  PERFORM 1 FROM public.inrcy_accounts WHERE id=p_account_id FOR UPDATE;
  IF p_existing_only IS NULL THEN RAISE EXCEPTION 'SITE_INVALID_REQUEST'; END IF;
  IF p_existing_only AND NOT EXISTS(SELECT 1 FROM site_admin_pilot.site_account_bases WHERE account_id=p_account_id) THEN RETURN NULL; END IF;
  INSERT INTO site_admin_pilot.site_account_bases(account_id,source_kind,source_key,project_id,allowed_pages)
    VALUES(p_account_id,'import',p_source_hash,p_candidate_id,p_pages) ON CONFLICT(account_id) DO NOTHING;
  SELECT * INTO STRICT b FROM site_admin_pilot.site_account_bases WHERE account_id=p_account_id;
  IF b.source_kind='generation' AND b.project_id IS NULL AND EXISTS(SELECT 1 FROM site_admin_pilot.site_generation_journals j
    WHERE j.id::text=b.source_key AND j.account_id=p_account_id AND j.status='known_failed' AND j.result IS NULL AND j.credit_state IN('not_started','not_required','rolled_back','refunded')) THEN
    IF p_existing_only THEN RETURN NULL; END IF;
    UPDATE site_admin_pilot.site_account_bases SET source_kind='import',source_key=p_source_hash,project_id=p_candidate_id,allowed_pages=p_pages WHERE account_id=p_account_id;
    RETURN p_candidate_id;
  END IF;
  IF b.source_kind<>'import' OR b.source_key IS DISTINCT FROM p_source_hash OR b.allowed_pages IS DISTINCT FROM p_pages THEN RAISE EXCEPTION 'SITE_BASE_ALREADY_EXISTS'; END IF;
  RETURN b.project_id;
END; $$;

-- A redesign/extension starts from a snapshot previously accepted on this account.
CREATE FUNCTION site_admin_pilot.site_base_revision_authorize(p_account_id uuid,p_actor_id uuid,p_journal_id uuid,p_project_id text,p_source_hash text,p_pages integer)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
  IF p_pages IS NULL OR p_pages NOT IN(4,6,8) OR NOT EXISTS(
    SELECT 1 FROM site_admin_pilot.site_generation_journals WHERE account_id=p_account_id AND actor_id=p_actor_id AND id=p_journal_id AND operation='refine'
    AND status='processing' AND input_serialized::jsonb->>'sourceProjectHash'=p_source_hash AND external_started_at IS NULL)
    THEN RAISE EXCEPTION 'SITE_BASE_ALREADY_EXISTS'; END IF;
  IF NOT EXISTS(SELECT 1 FROM site_admin_pilot.site_creation_drafts WHERE account_id=p_account_id AND project_hash=p_source_hash AND project->>'id'=p_project_id)
    AND NOT EXISTS(SELECT 1 FROM site_admin_pilot.site_static_publications WHERE account_id=p_account_id AND project_hash=p_source_hash AND project->>'id'=p_project_id)
    AND NOT EXISTS(SELECT 1 FROM site_admin_pilot.site_creation_publications WHERE account_id=p_account_id AND project_hash=p_source_hash AND project->>'id'=p_project_id)
    AND NOT EXISTS(SELECT 1 FROM site_admin_pilot.site_generation_journals WHERE account_id=p_account_id AND result_hash=p_source_hash AND result->>'id'=p_project_id)
    THEN RAISE EXCEPTION 'SITE_BASE_ALREADY_EXISTS'; END IF;
  UPDATE site_admin_pilot.site_account_bases SET extension_journal=p_journal_id,extension_pages=p_pages WHERE account_id=p_account_id AND project_id=p_project_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'SITE_BASE_ALREADY_EXISTS'; END IF;
  RETURN true;
END; $$;

-- The external_started transaction precedes both credit reservation and calls to a model.
CREATE FUNCTION site_admin_pilot.site_base_generation_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE b site_admin_pilot.site_account_bases;
BEGIN
  IF OLD.external_started_at IS NULL AND NEW.external_started_at IS NOT NULL AND NEW.operation='generate' THEN
    PERFORM 1 FROM public.inrcy_accounts WHERE id=NEW.account_id FOR UPDATE;
    INSERT INTO site_admin_pilot.site_account_bases(account_id,source_kind,source_key)
      VALUES(NEW.account_id,'generation',NEW.id::text) ON CONFLICT(account_id) DO NOTHING;
    SELECT * INTO STRICT b FROM site_admin_pilot.site_account_bases WHERE account_id=NEW.account_id FOR UPDATE;
    IF b.source_kind<>'generation' OR b.project_id IS NOT NULL THEN RAISE EXCEPTION 'SITE_BASE_ALREADY_EXISTS'; END IF;
    IF b.source_key<>NEW.id::text THEN
      IF NOT EXISTS(SELECT 1 FROM site_admin_pilot.site_generation_journals j WHERE j.id::text=b.source_key
         AND j.account_id=NEW.account_id AND j.status='known_failed' AND j.result IS NULL AND j.credit_state IN('not_started','not_required','rolled_back','refunded'))
        THEN RAISE EXCEPTION 'SITE_BASE_ALREADY_EXISTS'; END IF;
      UPDATE site_admin_pilot.site_account_bases SET source_key=NEW.id::text WHERE account_id=NEW.account_id;
    END IF;
  END IF;
  IF OLD.result IS NULL AND NEW.result IS NOT NULL THEN
    IF NEW.operation='generate' THEN
      UPDATE site_admin_pilot.site_account_bases SET project_id=NEW.result->>'id',allowed_pages=jsonb_array_length(NEW.result->'pages')
        WHERE account_id=NEW.account_id AND source_kind='generation' AND source_key=NEW.id::text AND project_id IS NULL;
    ELSE
      UPDATE site_admin_pilot.site_account_bases SET allowed_pages=extension_pages,extension_journal=NULL,extension_pages=NULL
        WHERE account_id=NEW.account_id AND project_id=NEW.result->>'id' AND extension_journal=NEW.id AND extension_pages=jsonb_array_length(NEW.result->'pages');
    END IF;
    PERFORM site_admin_pilot.site_base_project_assert(NEW.account_id,NEW.actor_id,NEW.result->>'id',NEW.result#>>'{importSource,sourceHash}',jsonb_array_length(NEW.result->'pages'));
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER site_base_generation_guard BEFORE UPDATE OF external_started_at,result ON site_admin_pilot.site_generation_journals
FOR EACH ROW EXECUTE FUNCTION site_admin_pilot.site_base_generation_guard();

CREATE FUNCTION site_admin_pilot.site_base_snapshot_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW.project IS NOT DISTINCT FROM OLD.project THEN RETURN NEW; END IF;
  PERFORM site_admin_pilot.site_base_project_assert(NEW.account_id,NEW.actor_id,NEW.project->>'id',NEW.project#>>'{importSource,sourceHash}',jsonb_array_length(NEW.project->'pages'));
  RETURN NEW;
END; $$;
CREATE TRIGGER site_base_draft BEFORE INSERT OR UPDATE OF project ON site_admin_pilot.site_creation_drafts FOR EACH ROW EXECUTE FUNCTION site_admin_pilot.site_base_snapshot_guard();
CREATE TRIGGER site_base_static_publication BEFORE INSERT ON site_admin_pilot.site_static_publications FOR EACH ROW EXECUTE FUNCTION site_admin_pilot.site_base_snapshot_guard();
CREATE TRIGGER site_base_wp_publication BEFORE INSERT ON site_admin_pilot.site_creation_publications FOR EACH ROW EXECUTE FUNCTION site_admin_pilot.site_base_snapshot_guard();

CREATE OR REPLACE FUNCTION site_admin_pilot.site_creation_draft_read(p_account_id uuid,p_actor_id uuid,p_draft_key uuid DEFAULT NULL,p_prepare_key uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE d site_admin_pilot.site_creation_drafts;
BEGIN
  PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
  IF NOT EXISTS(SELECT 1 FROM public.inrcy_account_members WHERE account_id=p_account_id AND auth_user_id=p_actor_id AND role IN('owner','admin','member'))
    THEN RAISE EXCEPTION 'SITE_DRAFT_ACCESS_DENIED'; END IF;
  SELECT * INTO d FROM site_admin_pilot.site_creation_drafts WHERE account_id=p_account_id
    AND (p_draft_key IS NULL OR draft_key=p_draft_key) AND (p_prepare_key IS NULL OR prepare_key=p_prepare_key)
    AND (p_draft_key IS NOT NULL OR p_prepare_key IS NOT NULL OR project->>'id'=(SELECT b.project_id FROM site_admin_pilot.site_account_bases b WHERE b.account_id=p_account_id))
    ORDER BY updated_at DESC,id DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN site_admin_pilot.site_creation_draft_dto(d);
END; $$;
REVOKE ALL ON FUNCTION site_admin_pilot.site_base_revision_authorize(uuid,uuid,uuid,text,text,integer),site_admin_pilot.site_base_project_assert(uuid,uuid,text,text,integer),site_admin_pilot.site_base_import_claim(uuid,uuid,text,text,integer,boolean),
  site_admin_pilot.site_base_generation_guard(),site_admin_pilot.site_base_snapshot_guard() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION site_admin_pilot.site_base_revision_authorize(uuid,uuid,uuid,text,text,integer),site_admin_pilot.site_base_project_assert(uuid,uuid,text,text,integer),site_admin_pilot.site_base_import_claim(uuid,uuid,text,text,integer,boolean),
  site_admin_pilot.site_base_generation_guard(),site_admin_pilot.site_base_snapshot_guard() TO service_role;
COMMIT;
