BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';

CREATE TABLE public.inrcy_site_workspace_paths (
  account_id uuid PRIMARY KEY REFERENCES public.inrcy_accounts(id) ON DELETE CASCADE,
  path text CHECK (path IN ('create','connect')),
  revision bigint NOT NULL CHECK (revision BETWEEN 0 AND 9007199254740991)
);
ALTER TABLE public.inrcy_site_workspace_paths ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inrcy_site_workspace_paths FROM PUBLIC, anon, authenticated, service_role;

-- Only unambiguous persisted activity supplies an initial choice. An import is
-- never evidence of a native creation. No existing journal, credential or base is changed.
WITH clues AS (
  SELECT account_id,'create' AS path FROM site_admin_pilot.site_account_bases
    WHERE source_kind <> 'import' AND coalesce(project_id,'') NOT LIKE 'import-%'
  UNION SELECT account_id,'create' FROM site_pro_creation.site_account_bases
    WHERE source_kind <> 'import' AND coalesce(project_id,'') NOT LIKE 'import-%'
  UNION SELECT account_id,'connect' FROM site_admin_pilot.site_wordpress_connections
  UNION SELECT account_id,'connect' FROM public.inrcy_site_wordpress_connections
)
INSERT INTO public.inrcy_site_workspace_paths(account_id,path,revision)
SELECT account_id,min(path),1 FROM clues GROUP BY account_id HAVING count(*)=1;

CREATE FUNCTION public.inrcy_site_workspace_path(
  p_account_id uuid, p_actor_id uuid, p_action text, p_path text, p_expected_revision bigint
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  current_path text;
  current_revision bigint := 0;
  accepted boolean := true;
BEGIN
  IF p_account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid THEN
    PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
  ELSIF site_pro_creation.premium_active(p_account_id,p_actor_id) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'SITE_ACCESS_DENIED';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('read','select','reset')
    OR p_action='read' AND (p_expected_revision IS NOT NULL OR p_path IS NOT NULL)
    OR p_action<>'read' AND (p_expected_revision IS NULL OR p_expected_revision NOT BETWEEN 0 AND 9007199254740991)
    OR p_action='select' AND (p_path IS NULL OR p_path NOT IN ('create','connect'))
    OR p_action='reset' AND p_path IS NOT NULL THEN
    RAISE EXCEPTION 'SITE_INVALID_REQUEST';
  END IF;
  IF p_action='read' THEN
    SELECT path,revision INTO current_path,current_revision FROM public.inrcy_site_workspace_paths WHERE account_id=p_account_id;
  ELSE
    INSERT INTO public.inrcy_site_workspace_paths(account_id,path,revision) VALUES(p_account_id,NULL,0) ON CONFLICT DO NOTHING;
    SELECT path,revision INTO STRICT current_path,current_revision FROM public.inrcy_site_workspace_paths WHERE account_id=p_account_id FOR UPDATE;
    IF p_expected_revision=current_revision THEN
      IF current_path IS NOT DISTINCT FROM p_path THEN
        NULL;
      ELSIF current_path IS NOT NULL AND p_action='select' THEN
        accepted := false;
      ELSE
        UPDATE public.inrcy_site_workspace_paths SET path=p_path,revision=revision+1 WHERE account_id=p_account_id
          RETURNING path,revision INTO current_path,current_revision;
      END IF;
    ELSE
      -- Only the immediately previous operation can be replayed. A stale
      -- select after reset/select, even with the same final path, cannot win.
      accepted := p_expected_revision=current_revision-1 AND current_path IS NOT DISTINCT FROM p_path;
    END IF;
  END IF;
  RETURN jsonb_build_object('ok',accepted,'accountId',p_account_id,'path',current_path,'revision',coalesce(current_revision,0));
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_workspace_path(uuid,uuid,text,text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_site_workspace_path(uuid,uuid,text,text,bigint) TO service_role;

-- A published legacy import can still be managed. Return only the earliest
-- confirmed editorial source of the account's existing base, never browser copy.
CREATE FUNCTION public.inrcy_site_workspace_published_import(p_account_id uuid,p_actor_id uuid,p_project_id text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE snapshot jsonb;
BEGIN
  IF p_account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid THEN
    PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
    IF NOT EXISTS(SELECT 1 FROM site_admin_pilot.site_account_bases WHERE account_id=p_account_id AND project_id=p_project_id
      AND (source_kind='import' OR source_kind='existing' AND project_id ~ '^import-[a-f0-9]{32}$')) THEN RETURN NULL; END IF;
    SELECT p.project INTO snapshot FROM (
      SELECT id,project,created_at FROM site_admin_pilot.site_static_publications WHERE account_id=p_account_id AND status='applied' AND project->>'id'=p_project_id
      UNION ALL SELECT id,project,created_at FROM site_admin_pilot.site_creation_publications WHERE account_id=p_account_id AND status='applied' AND project->>'id'=p_project_id
    ) p ORDER BY p.created_at,p.id LIMIT 1;
  ELSE
    IF site_pro_creation.premium_active(p_account_id,p_actor_id) IS DISTINCT FROM true THEN RAISE EXCEPTION 'SITE_ACCESS_DENIED'; END IF;
    IF NOT EXISTS(SELECT 1 FROM site_pro_creation.site_account_bases WHERE account_id=p_account_id AND project_id=p_project_id
      AND (source_kind='import' OR source_kind='existing' AND project_id ~ '^import-[a-f0-9]{32}$')) THEN RETURN NULL; END IF;
    SELECT project INTO snapshot FROM public.inrcy_pro_site_static_publications
      WHERE account_id=p_account_id AND status='applied' AND project->>'id'=p_project_id ORDER BY created_at,id LIMIT 1;
  END IF;
  RETURN snapshot;
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_workspace_published_import(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_site_workspace_published_import(uuid,uuid,text) TO service_role;

-- Admit new native operations only when the create path is selected. Replays
-- and worker updates for an existing journal use its existing row and fence.
CREATE FUNCTION public.inrcy_site_workspace_admit_generation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE import_id text;
BEGIN
  PERFORM 1 FROM public.inrcy_site_workspace_paths WHERE account_id=NEW.account_id AND path='create' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SITE_WORKSPACE_PATH_CONFLICT'; END IF;
  IF NEW.operation='refine' THEN
    IF TG_TABLE_SCHEMA NOT IN ('site_pro_creation','site_admin_pilot') THEN RAISE EXCEPTION 'SITE_ACCESS_DENIED'; END IF;
    EXECUTE format('SELECT project_id FROM %I.site_account_bases WHERE account_id=$1 AND
      (source_kind=''import'' OR source_kind=''existing'' AND project_id ~ ''^import-[a-f0-9]{32}$'')',TG_TABLE_SCHEMA)
      INTO import_id USING NEW.account_id;
    IF import_id IS NOT NULL AND public.inrcy_site_workspace_published_import(NEW.account_id,NEW.actor_id,import_id) IS NULL
      THEN RAISE EXCEPTION 'SITE_IMPORT_REFINEMENT_UNAVAILABLE'; END IF;
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_workspace_admit_generation() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER site_workspace_admit_generation BEFORE INSERT ON site_admin_pilot.site_generation_journals
FOR EACH ROW EXECUTE FUNCTION public.inrcy_site_workspace_admit_generation();
CREATE TRIGGER site_workspace_admit_generation BEFORE INSERT ON site_pro_creation.site_generation_journals
FOR EACH ROW EXECUTE FUNCTION public.inrcy_site_workspace_admit_generation();

-- A historical, unpublished import was never a native creation. At first
-- *admitted* native dispatch, atomically reassign only its lifetime base key.
-- Previous drafts remain in place. Any completed or outstanding publication,
-- native draft or charged/uncertain native generation makes it ineligible.
CREATE FUNCTION public.inrcy_site_workspace_adopt_unpublished_import() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  base_kind text;
  base_id text;
  native_evidence boolean;
BEGIN
  IF TG_TABLE_SCHEMA NOT IN ('site_pro_creation','site_admin_pilot') THEN RAISE EXCEPTION 'SITE_ACCESS_DENIED'; END IF;
  PERFORM 1 FROM public.inrcy_accounts WHERE id=NEW.account_id FOR UPDATE;
  EXECUTE format('SELECT source_kind,project_id FROM %I.site_account_bases WHERE account_id=$1 FOR UPDATE',TG_TABLE_SCHEMA)
    INTO base_kind,base_id USING NEW.account_id;
  -- The earliest unsigned drafts were backfilled as "existing". Only the
  -- server's exact historical import-ID format identifies such a base.
  IF base_kind IS DISTINCT FROM 'import' AND NOT (coalesce(base_kind,'')='existing' AND coalesce(base_id,'') ~ '^import-[a-f0-9]{32}$') THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM public.inrcy_pro_site_static_publications WHERE account_id=NEW.account_id)
    OR EXISTS(SELECT 1 FROM site_admin_pilot.site_static_publications WHERE account_id=NEW.account_id)
    OR EXISTS(SELECT 1 FROM site_admin_pilot.site_creation_publications WHERE account_id=NEW.account_id)
    THEN RAISE EXCEPTION 'SITE_BASE_ALREADY_EXISTS'; END IF;
  EXECUTE format($check$
    SELECT EXISTS(SELECT 1 FROM %1$I.site_generation_journals j WHERE j.account_id=$1 AND j.id<>$2 AND j.operation='generate'
      AND (j.result IS NOT NULL OR j.external_started_at IS NOT NULL AND
        NOT (j.status='known_failed' AND j.credit_state IN('not_started','not_required','rolled_back','refunded'))))
    OR EXISTS(SELECT 1 FROM %1$I.site_creation_drafts d WHERE d.account_id=$1 AND d.project->>'id' !~ '^import-[a-f0-9]{32}$'
      AND d.project#>>'{importSource,sourceHash}' IS NULL)
  $check$,TG_TABLE_SCHEMA) INTO native_evidence USING NEW.account_id,NEW.id;
  IF native_evidence THEN RAISE EXCEPTION 'SITE_BASE_ALREADY_EXISTS'; END IF;
  EXECUTE format('UPDATE %I.site_account_bases SET source_kind=''generation'',source_key=$2,project_id=NULL,allowed_pages=NULL,
    extension_journal=NULL,extension_pages=NULL WHERE account_id=$1 AND source_kind=$3 AND project_id=$4',TG_TABLE_SCHEMA) USING NEW.account_id,NEW.id::text,base_kind,base_id;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.inrcy_site_workspace_adopt_unpublished_import() FROM PUBLIC,anon,authenticated,service_role;
-- PostgreSQL orders same-event triggers by name. Transfer before site_base_generation_guard rechecks the exact journal ID.
CREATE TRIGGER a_site_workspace_adopt_import BEFORE UPDATE OF external_started_at ON site_pro_creation.site_generation_journals
FOR EACH ROW WHEN(OLD.external_started_at IS NULL AND NEW.external_started_at IS NOT NULL AND NEW.operation='generate')
EXECUTE FUNCTION public.inrcy_site_workspace_adopt_unpublished_import();
CREATE TRIGGER a_site_workspace_adopt_import BEFORE UPDATE OF external_started_at ON site_admin_pilot.site_generation_journals
FOR EACH ROW WHEN(OLD.external_started_at IS NULL AND NEW.external_started_at IS NOT NULL AND NEW.operation='generate')
EXECUTE FUNCTION public.inrcy_site_workspace_adopt_unpublished_import();

COMMIT;
