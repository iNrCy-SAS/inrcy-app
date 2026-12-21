-- Owner-only retirement of a native Site Web project. No provider work is
-- dispatched here. A reservation survives a lost response indefinitely.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';

CREATE TABLE site_pro_creation.site_generated_deletions (
  account_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  operation_id uuid NOT NULL,
  project_id text NOT NULL CHECK (length(project_id) BETWEEN 1 AND 120),
  version text NOT NULL CHECK (version ~ '^[0-9a-f]{64}$'),
  site_id uuid,
  status text NOT NULL CHECK (status IN ('reserved','cancelled','deleted')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  settled_at timestamptz,
  PRIMARY KEY (account_id,operation_id),
  CHECK ((status='reserved') = (settled_at IS NULL))
);
CREATE UNIQUE INDEX site_generated_deletion_active ON site_pro_creation.site_generated_deletions(account_id)
  WHERE status='reserved';
CREATE UNIQUE INDEX site_generated_deletion_site ON site_pro_creation.site_generated_deletions(account_id,site_id)
  WHERE status='deleted' AND site_id IS NOT NULL;

-- Keep only replay fences and the accounting trace for historical generation
-- attempts. No prompts, snapshots, generated text, media or credentials.
CREATE TABLE site_pro_creation.site_retired_draft_keys (
  account_id uuid NOT NULL,
  operation_id uuid NOT NULL,
  draft_key uuid NOT NULL,
  journal_id uuid,
  attempt integer,
  credit_state text,
  credit_reference text,
  credit_receipt_hash text,
  PRIMARY KEY (account_id,draft_key),
  FOREIGN KEY (account_id,operation_id) REFERENCES site_pro_creation.site_generated_deletions(account_id,operation_id)
);
CREATE INDEX site_retired_draft_operation ON site_pro_creation.site_retired_draft_keys(account_id,operation_id);
ALTER TABLE site_pro_creation.site_generated_deletions ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_pro_creation.site_retired_draft_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON site_pro_creation.site_generated_deletions,site_pro_creation.site_retired_draft_keys
  FROM PUBLIC,anon,authenticated,service_role;

-- The shared transaction lock closes the gap between a writer's last check
-- and COMMIT. Try-locks also avoid reversing locks already held by workers.
CREATE FUNCTION site_pro_creation.site_generated_write_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE legacy_project text;
BEGIN
  IF TG_TABLE_NAME IN ('site_creation_publications','site_sql_pool_demands') THEN
    -- Unrelated WordPress activity does not belong to this retirement.
    legacy_project:=NEW.project->>'id';
    IF legacy_project IS NULL THEN RETURN NEW; END IF;
  END IF;
  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('site.removal.'||NEW.account_id::text,0))
    OR EXISTS (SELECT 1 FROM site_pro_creation.site_generated_deletions
               WHERE account_id=NEW.account_id AND status='reserved'
                 AND (legacy_project IS NULL OR project_id=legacy_project))
  THEN RAISE EXCEPTION 'SITE_DELETE_BUSY'; END IF;
  IF TG_TABLE_NAME IN ('site_generation_journals','site_creation_drafts') THEN
    IF EXISTS (SELECT 1 FROM site_pro_creation.site_retired_draft_keys
               WHERE account_id=NEW.account_id AND draft_key=NEW.draft_key)
    THEN RAISE EXCEPTION 'SITE_DELETE_CONFLICT'; END IF;
  ELSIF legacy_project IS NOT NULL AND TG_OP='INSERT' THEN
    IF EXISTS (SELECT 1 FROM site_pro_creation.site_generated_deletions
               WHERE account_id=NEW.account_id AND status='deleted' AND project_id=legacy_project)
    THEN RAISE EXCEPTION 'SITE_DELETE_CONFLICT'; END IF;
  ELSIF TG_OP='INSERT' AND TG_TABLE_NAME IN ('site_static_sites','inrcy_pro_site_static_sites') THEN
    IF EXISTS (SELECT 1 FROM site_pro_creation.site_generated_deletions
               WHERE account_id=NEW.account_id AND status='deleted' AND site_id=NEW.id)
    THEN RAISE EXCEPTION 'SITE_DELETE_CONFLICT'; END IF;
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION site_pro_creation.site_generated_write_guard() FROM PUBLIC,anon,authenticated,service_role;

DO $$
DECLARE target regclass;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'site_pro_creation.site_account_bases','site_admin_pilot.site_account_bases',
    'site_pro_creation.site_generation_journals','site_admin_pilot.site_generation_journals',
    'site_pro_creation.site_generation_pipeline_runs','site_admin_pilot.site_generation_pipeline_runs',
    'site_pro_creation.site_creation_drafts','site_admin_pilot.site_creation_drafts',
    'public.inrcy_pro_site_static_sites','site_admin_pilot.site_static_sites',
    'public.inrcy_pro_site_static_publications','site_admin_pilot.site_static_publications',
    'site_admin_pilot.site_static_domain_launches','site_admin_pilot.site_domain_quotes',
    'site_admin_pilot.site_domain_orders','public.inrcy_site_workspace_photo_jobs',
    'site_admin_pilot.site_creation_publications','site_admin_pilot.site_sql_pool_demands'
  ]::regclass[] LOOP
    EXECUTE format('CREATE TRIGGER a_site_generated_write BEFORE INSERT OR UPDATE ON %s
                    FOR EACH ROW EXECUTE FUNCTION site_pro_creation.site_generated_write_guard()',target);
  END LOOP;
END; $$;
-- The path RPC performs INSERT ON CONFLICT even for an existing path, so
-- fence actual path mutations only. Keep the revision monotonic after reset.
CREATE TRIGGER a_site_generated_path BEFORE UPDATE ON public.inrcy_site_workspace_paths
  FOR EACH ROW EXECUTE FUNCTION site_pro_creation.site_generated_write_guard();

-- Private implementation. The public wrapper has no table privileges of its
-- own. As for publication, only the server supplies the authenticated actor.
CREATE FUNCTION site_pro_creation.site_generated_deletion(
  p_account_id uuid, p_actor_id uuid, p_action text, p_project_id text,
  p_version text, p_operation_id uuid, p_receipt jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE
  pilot boolean := p_account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid;
  authoring text := CASE WHEN pilot THEN 'site_admin_pilot' ELSE 'site_pro_creation' END;
  sites regclass := CASE WHEN pilot THEN 'site_admin_pilot.site_static_sites' ELSE 'public.inrcy_pro_site_static_sites' END::regclass;
  publications regclass := CASE WHEN pilot THEN 'site_admin_pilot.site_static_publications' ELSE 'public.inrcy_pro_site_static_publications' END::regclass;
  previous site_pro_creation.site_generated_deletions;
  pending site_pro_creation.site_generated_deletions;
  workspace public.inrcy_site_workspace_paths;
  base record;
  site record;
  documents record;
  host jsonb;
  revision text;
  reason text;
  details jsonb;
  done jsonb;
BEGIN
  IF p_account_id IS NULL OR p_actor_id IS NULL OR auth.uid() IS NOT NULL AND auth.uid()<>p_actor_id
  THEN RAISE EXCEPTION 'SITE_ACCESS_DENIED'; END IF;
  IF p_action IS NULL OR p_action NOT IN ('read','begin','finish','cancel')
     OR (p_action<>'read' OR num_nonnulls(p_project_id,p_version,p_operation_id)>0)
        AND (num_nonnulls(p_project_id,p_version,p_operation_id)<>3 OR length(p_project_id) NOT BETWEEN 1 AND 120
          OR p_operation_id='00000000-0000-0000-0000-000000000000'::uuid OR p_version !~ '^[0-9a-f]{64}$')
     OR p_action<>'finish' AND p_receipt IS NOT NULL
  THEN RAISE EXCEPTION 'SITE_INVALID_REQUEST'; END IF;

  IF p_action<>'read' THEN
    IF NOT pg_try_advisory_xact_lock(hashtextextended('site.removal.'||p_account_id::text,0))
    THEN RAISE EXCEPTION 'SITE_DELETE_BUSY'; END IF;
    PERFORM 1 FROM public.inrcy_accounts WHERE id=p_account_id FOR UPDATE;
    PERFORM 1 FROM public.inrcy_account_members WHERE account_id=p_account_id AND auth_user_id=p_actor_id FOR SHARE;
  END IF;
  BEGIN
    PERFORM site_admin_pilot.assert_domain_scope(p_account_id,p_actor_id);
  EXCEPTION WHEN insufficient_privilege THEN RAISE EXCEPTION 'SITE_ACCESS_DENIED';
  END;

  -- A completed receipt remains readable even after path reset, including
  -- when a different project has already been created by the same owner.
  IF p_operation_id IS NOT NULL THEN
    SELECT * INTO previous FROM site_pro_creation.site_generated_deletions
      WHERE account_id=p_account_id AND operation_id=p_operation_id;
    done:=jsonb_build_object('accountId',p_account_id,'projectId',p_project_id,'version',p_version,
      'allowed',false,'reason',NULL,'operationId',p_operation_id,'deleted',true,'host',NULL);
    IF previous.operation_id IS NOT NULL THEN
      IF (previous.actor_id,previous.project_id,previous.version) IS DISTINCT FROM (p_actor_id,p_project_id,p_version)
        OR previous.status='cancelled' AND p_action<>'read'
      THEN RAISE EXCEPTION 'SITE_DELETE_CONFLICT'; END IF;
      IF previous.status='deleted' THEN RETURN done; END IF;
    END IF;
  END IF;

  SELECT * INTO pending FROM site_pro_creation.site_generated_deletions
    WHERE account_id=p_account_id AND status='reserved';
  SELECT * INTO workspace FROM public.inrcy_site_workspace_paths WHERE account_id=p_account_id;
  EXECUTE format('SELECT project_id,source_kind,source_key,allowed_pages FROM %I.site_account_bases WHERE account_id=$1',authoring)
    INTO base USING p_account_id;

  -- Only inspect receipt identity and aggregate revisions, never the body of
  -- a draft or the contents of the provider's bundle in the API response.
  EXECUTE format($site$
    SELECT s.id,s.host_id,s.technical_url,s.row_version,s.version,s.state,s.domain_state,s.public_domain,
      s.current_publication_id,p.manifest_hash,
      p.receipt @> jsonb_build_object('accountId',s.account_id,'siteId',s.id,'hostId',s.host_id,
        'technicalUrl',s.technical_url,'version',s.version,'operationId',p.id,
        'manifestHash',p.manifest_hash,'projectHash',p.project_hash) AS verified
      FROM %s s LEFT JOIN %s p ON p.id=s.current_publication_id AND p.site_id=s.id
        AND p.account_id=s.account_id AND p.version=s.version
      WHERE s.account_id=$1
  $site$,sites,publications) INTO site USING p_account_id;

  EXECUTE format($docs$
    SELECT
      (SELECT jsonb_agg(jsonb_build_array(id,version,project_hash) ORDER BY id)
       FROM %1$I.site_creation_drafts WHERE account_id=$1) AS drafts,
      (SELECT jsonb_agg(jsonb_build_array(id,version,result_hash) ORDER BY id)
       FROM %1$I.site_generation_journals WHERE account_id=$1) AS journals,
      EXISTS(SELECT 1 FROM %1$I.site_generation_journals WHERE account_id=$1
        AND (status IN ('processing','unknown') OR credit_state IN ('reserved','unknown'))) OR
      EXISTS(SELECT 1 FROM %1$I.site_generation_pipeline_runs r JOIN %1$I.site_generation_pipeline_steps t USING(journal_id,attempt)
        WHERE r.account_id=$1 AND t.state IN ('started','unknown')) OR
      EXISTS(SELECT 1 FROM %2$s WHERE account_id=$1 AND
        (status<>'applied' OR phase<>'applied' OR lease_worker IS NOT NULL)) AS busy,
      EXISTS(SELECT 1 FROM %1$I.site_creation_drafts WHERE account_id=$1 AND
        (project->>'id' IS DISTINCT FROM $2 OR project#>>'{importSource,sourceHash}' IS NOT NULL)) OR
      EXISTS(SELECT 1 FROM %1$I.site_generation_journals WHERE account_id=$1 AND result IS NOT NULL
        AND result->>'id' IS DISTINCT FROM $2) OR
      EXISTS(SELECT 1 FROM %1$I.site_generation_pipeline_runs r JOIN %1$I.site_generation_journals j ON j.id=r.journal_id
        WHERE (r.account_id=$1 OR j.account_id=$1) AND r.account_id<>j.account_id) OR
      EXISTS(SELECT 1 FROM %2$s WHERE account_id=$1 AND
        (project->>'id' IS DISTINCT FROM $2 OR site_id IS DISTINCT FROM $3 OR version>$4)) AS mixed,
      EXISTS(SELECT 1 FROM %2$s WHERE account_id=$1 AND
        (indexable OR domain_launch_id IS NOT NULL OR base_url IS DISTINCT FROM $5)) AS custom
  $docs$,authoring,publications) INTO documents
    USING p_account_id,base.project_id,site.id,site.version,site.technical_url;

  IF EXISTS (SELECT 1 FROM site_admin_pilot.site_domain_orders WHERE account_id=p_account_id AND site_id=site.id)
    OR EXISTS (SELECT 1 FROM site_admin_pilot.site_domain_quotes WHERE account_id=p_account_id AND site_id=site.id)
  THEN reason:='billing';
  ELSIF site.domain_state<>'unconfigured' OR site.public_domain IS NOT NULL OR documents.custom
    OR EXISTS (SELECT 1 FROM site_admin_pilot.site_static_domain_launches l WHERE l.site_id=site.id
       AND (l.account_id<>p_account_id OR l.phase<>'cancelled' OR l.purchase_claimed
         OR l.ownership_verified_at IS NOT NULL OR l.route_plan IS NOT NULL
         OR EXISTS(SELECT 1 FROM site_admin_pilot.site_static_ssl_effects WHERE launch_id=l.id)))
  THEN reason:='domain';
  ELSIF pilot AND (
    EXISTS(SELECT 1 FROM site_admin_pilot.site_creation_publications
           WHERE account_id=p_account_id AND project->>'id'=base.project_id)
    OR EXISTS(SELECT 1 FROM site_admin_pilot.site_sql_pool_demands
              WHERE account_id=p_account_id AND project->>'id'=base.project_id)
  ) THEN reason:='wordpress';
  ELSIF documents.busy OR site.state='needs_attention'
    OR EXISTS(SELECT 1 FROM public.inrcy_site_workspace_photo_jobs WHERE account_id=p_account_id
              AND state IN ('reserved','dispatched'))
    OR EXISTS(SELECT 1 FROM public.inrcy_site_edit_operations WHERE account_id=p_account_id
              AND channel<>'wordpress' AND state='reserved')
  THEN reason:='busy';
  ELSIF base.project_id IS NULL AND site.id IS NULL AND documents.drafts IS NULL THEN reason:='no_site';
  ELSIF workspace.path IS DISTINCT FROM 'create' OR base.project_id IS NULL
    OR base.source_kind='import' OR base.project_id LIKE 'import-%' OR documents.mixed
    OR site.version>0 AND (site.state<>'ready' OR site.manifest_hash IS NULL OR site.verified IS DISTINCT FROM true)
    OR site.version=0 AND site.state<>'preparing'
    OR pending.actor_id IS NOT NULL AND pending.actor_id<>p_actor_id
  THEN reason:='conflict';
  END IF;

  IF reason IS NULL THEN
    IF site.version>0 THEN
      host:=jsonb_build_object('siteId',site.id,'hostId',site.host_id,'version',site.version,
        'technicalUrl',site.technical_url,'publicationId',site.current_publication_id,'manifestHash',site.manifest_hash);
    END IF;
    revision:=encode(sha256(convert_to(jsonb_build_array(p_account_id,p_actor_id,workspace.revision,
      base.project_id,base.source_kind,base.source_key,base.allowed_pages,site.id,site.row_version,
      host,documents.drafts,documents.journals)::text,'UTF8')),'hex');
    IF pending.operation_id IS NOT NULL AND pending.version<>revision THEN reason:='conflict'; END IF;
  END IF;

  details:=jsonb_build_object('accountId',p_account_id,'projectId',base.project_id,'version',revision,
    'allowed',reason IS NULL,'reason',reason,'operationId',pending.operation_id,'deleted',false,'host',host);
  IF p_action='read' THEN RETURN details; END IF;
  IF reason='busy' THEN RAISE EXCEPTION 'SITE_DELETE_BUSY'; END IF;
  IF reason IN ('billing','domain') THEN RAISE EXCEPTION 'SITE_DELETE_DOMAIN_PROTECTED'; END IF;
  IF reason IS NOT NULL OR p_project_id IS DISTINCT FROM base.project_id OR p_version IS DISTINCT FROM revision
    OR p_operation_id=site.current_publication_id OR pending.operation_id IS NOT NULL AND pending.operation_id<>p_operation_id
  THEN RAISE EXCEPTION 'SITE_DELETE_CONFLICT'; END IF;

  IF p_action='begin' THEN
    IF pending.operation_id IS NULL THEN
      INSERT INTO site_pro_creation.site_generated_deletions
        (account_id,actor_id,operation_id,project_id,version,site_id,status)
        VALUES(p_account_id,p_actor_id,p_operation_id,p_project_id,p_version,site.id,'reserved');
    END IF;
    RETURN details||jsonb_build_object('operationId',p_operation_id);
  END IF;
  IF pending.operation_id IS NULL THEN RAISE EXCEPTION 'SITE_DELETE_CONFLICT'; END IF;
  IF p_action='cancel' THEN
    -- Server use only, before any provider dispatch. An ambiguous response is
    -- recovered with the same operation ID, never by expiring the reservation.
    UPDATE site_pro_creation.site_generated_deletions SET status='cancelled',settled_at=clock_timestamp()
      WHERE account_id=p_account_id AND operation_id=p_operation_id;
    RETURN details||jsonb_build_object('operationId',NULL);
  END IF;

  IF host IS NULL AND p_receipt IS NOT NULL OR host IS NOT NULL AND
    p_receipt IS DISTINCT FROM jsonb_build_object('deleted',true,'siteId',site.id,'accountId',p_account_id,
                                                  'operationId',p_operation_id,'version',site.version)
  THEN RAISE EXCEPTION 'SITE_DELETE_CONFLICT'; END IF;

  -- Release the guard only inside this transaction. A failed FK, conflict or
  -- timeout rolls back every local change, leaving the reservation resumable.
  UPDATE site_pro_creation.site_generated_deletions SET status='deleted',settled_at=clock_timestamp()
    WHERE account_id=p_account_id AND operation_id=p_operation_id AND status='reserved';
  IF NOT FOUND THEN RAISE EXCEPTION 'SITE_DELETE_CONFLICT'; END IF;

  IF site.id IS NOT NULL THEN
    DELETE FROM site_admin_pilot.site_static_domain_launches
      WHERE account_id=p_account_id AND site_id=site.id AND phase='cancelled';
    IF site.version>0 THEN
      EXECUTE format('UPDATE %s SET version=0,current_publication_id=NULL
        WHERE id=$1 AND account_id=$2 AND row_version=$3',sites) USING site.id,p_account_id,site.row_version;
      EXECUTE format('DELETE FROM %s WHERE account_id=$1 AND site_id=$2 AND status=''applied''',publications)
        USING p_account_id,site.id;
    END IF;
    EXECUTE format('DELETE FROM %s WHERE account_id=$1 AND id=$2',sites) USING p_account_id,site.id;
  END IF;

  EXECUTE format($retire$
    INSERT INTO site_pro_creation.site_retired_draft_keys
      (account_id,operation_id,draft_key,journal_id,attempt,credit_state,credit_reference,credit_receipt_hash)
    SELECT $1,$2,coalesce(j.draft_key,d.draft_key),j.id,j.attempt,j.credit_state,j.credit_reference,j.credit_receipt_hash
      FROM (SELECT * FROM %1$I.site_generation_journals WHERE account_id=$1) j
      FULL JOIN (SELECT draft_key FROM %1$I.site_creation_drafts WHERE account_id=$1) d USING(draft_key)
  $retire$,authoring) USING p_account_id,p_operation_id;

  EXECUTE format('DELETE FROM %1$I.site_generation_pipeline_steps t USING %1$I.site_generation_pipeline_runs r
     WHERE r.account_id=$1 AND (t.journal_id,t.attempt)=(r.journal_id,r.attempt)',authoring) USING p_account_id;
  EXECUTE format('DELETE FROM %I.site_generation_pipeline_runs WHERE account_id=$1',authoring) USING p_account_id;
  EXECUTE format('DELETE FROM %I.site_generation_journals WHERE account_id=$1',authoring) USING p_account_id;
  EXECUTE format('DELETE FROM %I.site_creation_drafts WHERE account_id=$1 AND project->>''id''=$2',authoring)
    USING p_account_id,p_project_id;
  EXECUTE format('DELETE FROM %I.site_account_bases WHERE account_id=$1 AND project_id=$2',authoring)
    USING p_account_id,p_project_id;

  UPDATE public.inrcy_site_workspace_paths w SET path=NULL,revision=w.revision+1
    WHERE w.account_id=p_account_id AND w.path='create' AND w.revision=workspace.revision;
  IF NOT FOUND THEN RAISE EXCEPTION 'SITE_DELETE_CONFLICT'; END IF;
  RETURN done;
END; $$;

CREATE FUNCTION public.inrcy_site_generated_deletion(
  p_account_id uuid, p_actor_id uuid, p_action text, p_project_id text,
  p_version text, p_operation_id uuid, p_receipt jsonb
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
  SELECT site_pro_creation.site_generated_deletion($1,$2,$3,$4,$5,$6,$7);
$$;
REVOKE ALL ON FUNCTION site_pro_creation.site_generated_deletion(uuid,uuid,text,text,text,uuid,jsonb),
  public.inrcy_site_generated_deletion(uuid,uuid,text,text,text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION site_pro_creation.site_generated_deletion(uuid,uuid,text,text,text,uuid,jsonb),
  public.inrcy_site_generated_deletion(uuid,uuid,text,text,text,uuid,jsonb) TO service_role;
COMMIT;
