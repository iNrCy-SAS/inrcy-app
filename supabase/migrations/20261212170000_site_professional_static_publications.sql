-- Technical publishing for Premium establishments, isolated from the internal pilot and DNS.
-- RPCs lock one establishment and check its current membership and subscription. The server
-- alone selects the registered host and revalidates the submitting actor on every dispatch.
BEGIN;
CREATE FUNCTION site_pro_creation.assert_static_premium(p_account_id uuid, p_actor_id uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF site_pro_creation.premium_active(p_account_id,p_actor_id) IS DISTINCT FROM true THEN RAISE EXCEPTION 'SITE_ACCESS_DENIED'; END IF;
END;$$;
REVOKE ALL ON FUNCTION site_pro_creation.assert_static_premium(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE public.inrcy_pro_site_static_sites (
 id uuid PRIMARY KEY, account_id uuid NOT NULL UNIQUE REFERENCES public.inrcy_accounts(id),
 actor_id uuid NOT NULL REFERENCES auth.users(id), provider text NOT NULL DEFAULT 'ovh_static' CHECK(provider='ovh_static'),
 host_id text NOT NULL CHECK(host_id~'^[a-z0-9][a-z0-9_-]{0,63}$'),
 technical_url text NOT NULL UNIQUE CHECK(technical_url~'^https://[^/@?#[:space:]]+/[^?#[:space:]]*/$'),
 version integer NOT NULL DEFAULT 0 CHECK(version>=0 AND version<2147483647), current_publication_id uuid,
 state text NOT NULL DEFAULT 'preparing' CHECK(state IN('preparing','ready','needs_attention')),
 public_domain text CHECK(public_domain~'^[a-z0-9][a-z0-9.-]{1,251}[a-z0-9]$'), public_url text,
 domain_state text NOT NULL DEFAULT 'unconfigured' CHECK(domain_state IN('unconfigured','pending','live')),
 domain_proof_hash text CHECK(domain_proof_hash~'^[a-f0-9]{64}$'), row_version integer NOT NULL DEFAULT 1 CHECK(row_version>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(account_id<>'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid),
 CHECK((public_domain IS NULL AND public_url IS NULL) OR (public_domain IS NOT NULL AND public_url IS NOT NULL AND public_url='https://'||public_domain||'/')),
 CHECK(domain_state<>'live' OR (public_domain IS NOT NULL AND domain_proof_hash IS NOT NULL)),
 CHECK((version=0)=(current_publication_id IS NULL))
);
CREATE TABLE public.inrcy_pro_site_static_publications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), site_id uuid NOT NULL REFERENCES public.inrcy_pro_site_static_sites(id),
 account_id uuid NOT NULL REFERENCES public.inrcy_accounts(id), actor_id uuid NOT NULL REFERENCES auth.users(id),
 idempotency_key uuid NOT NULL, project_serialized text NOT NULL CHECK(octet_length(project_serialized)<=500000),
 project_hash text NOT NULL CHECK(project_hash~'^[a-f0-9]{64}$'), project jsonb NOT NULL,
 expected_version integer NOT NULL CHECK(expected_version>=0 AND expected_version<2147483646),
 base_url text NOT NULL CHECK(base_url~'^https://[^/@?#[:space:]]+/[^?#[:space:]]*$'), indexable boolean NOT NULL DEFAULT false, domain_launch_id uuid,
 version integer NOT NULL CHECK(version=expected_version+1),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','applied','needs_attention')),
 phase text NOT NULL DEFAULT 'pending' CHECK(phase IN('pending','preparing','prepared','dispatching','unknown','applied')),
 manifest_hash text CHECK(manifest_hash~'^[a-f0-9]{64}$'), pages jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(pages)='array' AND jsonb_array_length(pages)<=8),
 bundle_files jsonb CHECK(bundle_files IS NULL OR jsonb_typeof(bundle_files)='array' AND jsonb_array_length(bundle_files) BETWEEN 1 AND 64 AND octet_length(bundle_files::text)<=2097152),
 receipt jsonb CHECK(receipt IS NULL OR jsonb_typeof(receipt)='object' AND octet_length(receipt::text)<=1048576),
 prepare_started boolean NOT NULL DEFAULT false, publish_started boolean NOT NULL DEFAULT false,
 lease_epoch integer NOT NULL DEFAULT 0 CHECK(lease_epoch>=0), lease_worker uuid, lease_fence uuid, lease_expires_at timestamptz,
 last_error_code text CHECK(last_error_code~'^SITE_[A-Z0-9_]{1,90}$'),
 last_retry_proof jsonb CHECK(last_retry_proof IS NULL OR jsonb_typeof(last_retry_proof)='object' AND octet_length(last_retry_proof::text)<=8192),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(account_id,idempotency_key), UNIQUE(site_id,version),
 CHECK(account_id<>'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid),
 CHECK(jsonb_typeof(project)='object' AND project_serialized::jsonb=project AND encode(sha256(convert_to(project_serialized,'UTF8')),'hex')=project_hash),
 CHECK((status='applied')=(receipt IS NOT NULL) AND (phase='applied')=(status='applied')),
 CHECK(NOT publish_started OR prepare_started),
 CHECK((lease_worker IS NULL AND lease_fence IS NULL AND lease_expires_at IS NULL) OR (lease_worker IS NOT NULL AND lease_fence IS NOT NULL AND lease_expires_at IS NOT NULL AND lease_epoch>0))
);
ALTER TABLE public.inrcy_pro_site_static_sites ADD CONSTRAINT site_static_current_publication_fk FOREIGN KEY(current_publication_id) REFERENCES public.inrcy_pro_site_static_publications(id);
CREATE UNIQUE INDEX inrcy_pro_static_one_pending ON public.inrcy_pro_site_static_publications(site_id) WHERE status IN('pending','needs_attention');
CREATE INDEX inrcy_pro_static_publication_recent ON public.inrcy_pro_site_static_publications(account_id,created_at DESC,id);
ALTER TABLE public.inrcy_pro_site_static_sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inrcy_pro_site_static_publications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inrcy_pro_site_static_sites,public.inrcy_pro_site_static_publications FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.inrcy_pro_site_static_sites,public.inrcy_pro_site_static_publications TO service_role;

CREATE FUNCTION public.inrcy_pro_site_static_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' OR TG_TABLE_NAME='inrcy_pro_site_static_publications' THEN
  PERFORM site_pro_creation.assert_static_premium(NEW.account_id,NEW.actor_id);
 END IF;
 IF TG_TABLE_NAME='inrcy_pro_site_static_sites' THEN
  IF NEW.public_domain IS NOT NULL OR NEW.public_url IS NOT NULL OR NEW.domain_proof_hash IS NOT NULL OR NEW.domain_state<>'unconfigured' THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
  IF TG_OP='UPDATE' AND (NEW.id,NEW.account_id,NEW.actor_id,NEW.provider,NEW.host_id,NEW.technical_url,NEW.created_at)
   IS DISTINCT FROM (OLD.id,OLD.account_id,OLD.actor_id,OLD.provider,OLD.host_id,OLD.technical_url,OLD.created_at) THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
  IF NEW.current_publication_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.inrcy_pro_site_static_publications p WHERE p.id=NEW.current_publication_id AND p.site_id=NEW.id AND p.account_id=NEW.account_id AND p.version=NEW.version AND p.status='applied') THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM public.inrcy_pro_site_static_sites s WHERE s.id=NEW.site_id AND s.account_id=NEW.account_id) THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
  IF TG_OP='INSERT' THEN
   PERFORM site_pro_creation.site_base_project_assert(NEW.account_id,NEW.actor_id,NEW.project->>'id',NEW.project#>>'{importSource,sourceHash}',jsonb_array_length(NEW.project->'pages'));
  END IF;
  IF TG_OP='UPDATE' AND ((NEW.id,NEW.site_id,NEW.account_id,NEW.actor_id,NEW.idempotency_key,NEW.project_serialized,NEW.project_hash,NEW.project,NEW.expected_version,NEW.version,NEW.base_url,NEW.indexable,NEW.domain_launch_id,NEW.created_at)
   IS DISTINCT FROM (OLD.id,OLD.site_id,OLD.account_id,OLD.actor_id,OLD.idempotency_key,OLD.project_serialized,OLD.project_hash,OLD.project,OLD.expected_version,OLD.version,OLD.base_url,OLD.indexable,OLD.domain_launch_id,OLD.created_at)
   OR OLD.manifest_hash IS NOT NULL AND (NEW.manifest_hash,NEW.pages,NEW.bundle_files) IS DISTINCT FROM (OLD.manifest_hash,OLD.pages,OLD.bundle_files)
   OR OLD.prepare_started AND NOT NEW.prepare_started OR OLD.publish_started AND NOT NEW.publish_started
   OR OLD.status='applied' AND (NEW.status,NEW.phase,NEW.receipt) IS DISTINCT FROM (OLD.status,OLD.phase,OLD.receipt)) THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
 END IF;
 RETURN NEW;
END;$$;
CREATE TRIGGER site_static_site_guard BEFORE INSERT OR UPDATE ON public.inrcy_pro_site_static_sites FOR EACH ROW EXECUTE FUNCTION public.inrcy_pro_site_static_guard();
CREATE TRIGGER site_static_publication_guard BEFORE INSERT OR UPDATE ON public.inrcy_pro_site_static_publications FOR EACH ROW EXECUTE FUNCTION public.inrcy_pro_site_static_guard();

CREATE FUNCTION public.inrcy_pro_site_static_site_ensure(p_account_id uuid,p_actor_id uuid,p_candidate_id uuid,p_host_id text,p_technical_url text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE s public.inrcy_pro_site_static_sites%ROWTYPE;
BEGIN
 PERFORM site_pro_creation.assert_static_premium(p_account_id,p_actor_id);
 PERFORM 1 FROM public.inrcy_accounts WHERE id=p_account_id FOR UPDATE;
 IF NOT FOUND OR p_candidate_id IS NULL OR p_host_id IS NULL OR p_host_id NOT IN ('ovh-static-001','ovh-static-002') OR p_technical_url IS DISTINCT FROM
   ('https://s-native-'||right(p_host_id,3)||'.inrcy.fr/direct/sites/'||p_candidate_id::text||'/current/') THEN RAISE EXCEPTION 'SITE_STATIC_INVALID_REQUEST'; END IF;
 SELECT * INTO s FROM public.inrcy_pro_site_static_sites WHERE account_id=p_account_id FOR UPDATE;
 IF NOT FOUND THEN INSERT INTO public.inrcy_pro_site_static_sites(id,account_id,actor_id,host_id,technical_url) VALUES(p_candidate_id,p_account_id,p_actor_id,p_host_id,p_technical_url) RETURNING * INTO s; END IF;
 RETURN to_jsonb(s);
END;$$;
CREATE FUNCTION public.inrcy_pro_site_static_state(p_account_id uuid,p_actor_id uuid,p_publication_id uuid DEFAULT NULL,p_idempotency_key uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.inrcy_pro_site_static_sites%ROWTYPE;p public.inrcy_pro_site_static_publications%ROWTYPE;
BEGIN
 PERFORM site_pro_creation.assert_static_premium(p_account_id,p_actor_id);
 SELECT * INTO s FROM public.inrcy_pro_site_static_sites WHERE account_id=p_account_id;
 IF p_publication_id IS NOT NULL AND p_idempotency_key IS NOT NULL THEN RAISE EXCEPTION 'SITE_STATIC_INVALID_REQUEST'; END IF;
 IF p_idempotency_key IS NOT NULL THEN SELECT * INTO p FROM public.inrcy_pro_site_static_publications WHERE site_id=s.id AND account_id=p_account_id AND idempotency_key=p_idempotency_key;
 ELSIF p_publication_id IS NULL THEN SELECT * INTO p FROM public.inrcy_pro_site_static_publications WHERE site_id=s.id AND account_id=p_account_id ORDER BY created_at DESC,id DESC LIMIT 1;
 ELSE SELECT * INTO p FROM public.inrcy_pro_site_static_publications WHERE id=p_publication_id AND site_id=s.id AND account_id=p_account_id; IF NOT FOUND THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF; END IF;
 RETURN jsonb_build_object('site',CASE WHEN s.id IS NULL THEN NULL ELSE to_jsonb(s) END,'publication',CASE WHEN p.id IS NULL THEN NULL ELSE to_jsonb(p) END);
END;$$;
-- This provider accepts the technical URL of the stored site only.
CREATE FUNCTION public.inrcy_pro_site_static_release_context(p_account_id uuid,p_actor_id uuid,p_site_id uuid,p_key uuid,p_hash text,p_base_url text,p_indexable boolean,p_domain_launch_id uuid,p_mutation boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM site_pro_creation.assert_static_premium(p_account_id,p_actor_id);
 IF p_indexable IS DISTINCT FROM false OR p_domain_launch_id IS NOT NULL OR NOT EXISTS (
   SELECT 1 FROM public.inrcy_pro_site_static_sites WHERE id=p_site_id AND account_id=p_account_id AND technical_url=p_base_url AND domain_state='unconfigured'
 ) THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
END;$$;
CREATE FUNCTION public.inrcy_pro_site_static_publication_begin(p_account_id uuid,p_actor_id uuid,p_site_id uuid,p_idempotency_key uuid,p_project_serialized text,p_project_hash text,p_expected_version integer,p_base_url text,p_indexable boolean,p_domain_launch_id uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE s public.inrcy_pro_site_static_sites%ROWTYPE;p public.inrcy_pro_site_static_publications%ROWTYPE;
BEGIN
 PERFORM site_pro_creation.assert_static_premium(p_account_id,p_actor_id);
 PERFORM 1 FROM public.inrcy_accounts WHERE id=p_account_id FOR UPDATE;
 SELECT * INTO s FROM public.inrcy_pro_site_static_sites WHERE id=p_site_id AND account_id=p_account_id FOR UPDATE;
 IF NOT FOUND OR p_idempotency_key IS NULL OR p_project_serialized IS NULL OR p_project_hash IS NULL OR p_expected_version IS NULL OR p_expected_version<0 OR p_expected_version>=2147483646
  OR octet_length(p_project_serialized)>500000 OR encode(sha256(convert_to(p_project_serialized,'UTF8')),'hex') IS DISTINCT FROM p_project_hash THEN RAISE EXCEPTION 'SITE_STATIC_INVALID_REQUEST'; END IF;
 SELECT * INTO p FROM public.inrcy_pro_site_static_publications WHERE account_id=p_account_id AND idempotency_key=p_idempotency_key FOR UPDATE;
 IF FOUND THEN
  IF (p.site_id,p.project_serialized,p.project_hash,p.expected_version,p.base_url,p.indexable,p.domain_launch_id) IS DISTINCT FROM (p_site_id,p_project_serialized,p_project_hash,p_expected_version,p_base_url,p_indexable,p_domain_launch_id) THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
  RETURN to_jsonb(p);
 END IF;
 PERFORM public.inrcy_pro_site_static_release_context(p_account_id,p_actor_id,s.id,p_idempotency_key,p_project_hash,p_base_url,p_indexable,p_domain_launch_id,true);
 IF s.version<>p_expected_version OR EXISTS(SELECT 1 FROM public.inrcy_pro_site_static_publications WHERE site_id=s.id AND status IN('pending','needs_attention')) THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
 INSERT INTO public.inrcy_pro_site_static_publications(site_id,account_id,actor_id,idempotency_key,project_serialized,project_hash,project,expected_version,version,base_url,indexable,domain_launch_id)
 VALUES(s.id,p_account_id,p_actor_id,p_idempotency_key,p_project_serialized,p_project_hash,p_project_serialized::jsonb,p_expected_version,p_expected_version+1,p_base_url,p_indexable,p_domain_launch_id) RETURNING * INTO p;
 RETURN to_jsonb(p);
END;$$;
CREATE FUNCTION public.inrcy_pro_site_static_publication_claim(p_account_id uuid,p_actor_id uuid,p_publication_id uuid,p_worker_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE p public.inrcy_pro_site_static_publications%ROWTYPE;
BEGIN
 PERFORM site_pro_creation.assert_static_premium(p_account_id,p_actor_id);
 PERFORM 1 FROM public.inrcy_accounts WHERE id=p_account_id FOR UPDATE;
 SELECT * INTO p FROM public.inrcy_pro_site_static_publications WHERE id=p_publication_id AND account_id=p_account_id FOR UPDATE;
 IF NOT FOUND OR p_worker_id IS NULL THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
 IF p.status='applied' OR p.lease_expires_at>clock_timestamp() THEN RETURN jsonb_build_object('claimed',false,'publication',to_jsonb(p)); END IF;
 UPDATE public.inrcy_pro_site_static_publications SET lease_worker=p_worker_id,lease_fence=gen_random_uuid(),lease_epoch=lease_epoch+1,lease_expires_at=clock_timestamp()+interval '120 seconds',updated_at=clock_timestamp() WHERE id=p.id RETURNING * INTO p;
 RETURN jsonb_build_object('claimed',true,'publication',to_jsonb(p));
END;$$;
CREATE FUNCTION public.inrcy_pro_site_static_publication_step(p_account_id uuid,p_actor_id uuid,p_publication_id uuid,p_worker_id uuid,p_epoch integer,p_fence uuid,p_step text,p_manifest_hash text DEFAULT NULL,p_pages jsonb DEFAULT NULL,p_files jsonb DEFAULT NULL,p_error_code text DEFAULT NULL,p_host_proof jsonb DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE p public.inrcy_pro_site_static_publications%ROWTYPE;s public.inrcy_pro_site_static_sites%ROWTYPE;observed timestamptz;
BEGIN
 PERFORM site_pro_creation.assert_static_premium(p_account_id,p_actor_id);
 PERFORM 1 FROM public.inrcy_accounts WHERE id=p_account_id FOR UPDATE;
 SELECT * INTO p FROM public.inrcy_pro_site_static_publications WHERE id=p_publication_id AND account_id=p_account_id FOR UPDATE;
 IF NOT FOUND OR p.status='applied' OR p_worker_id IS NULL OR p_fence IS NULL OR p_epoch IS NULL OR p_epoch<1 OR p.lease_expires_at IS NULL OR (p.lease_worker,p.lease_epoch,p.lease_fence) IS DISTINCT FROM (p_worker_id,p_epoch,p_fence) OR p.lease_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'SITE_STATIC_LEASE_CONFLICT'; END IF;
 IF p_step='bundle' THEN
  IF p_manifest_hash IS NULL OR p_manifest_hash!~'^[a-f0-9]{64}$' OR jsonb_typeof(p_pages) IS DISTINCT FROM 'array' OR jsonb_array_length(p_pages) NOT BETWEEN 3 AND 8 OR jsonb_typeof(p_files) IS DISTINCT FROM 'array' OR jsonb_array_length(p_files) NOT BETWEEN 1 AND 64 OR p.manifest_hash IS NOT NULL AND (p.manifest_hash,p.pages,p.bundle_files) IS DISTINCT FROM (p_manifest_hash,p_pages,p_files) THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
  UPDATE public.inrcy_pro_site_static_publications SET manifest_hash=p_manifest_hash,pages=p_pages,bundle_files=p_files WHERE id=p.id;
 ELSIF p_step='prepare' THEN
  PERFORM public.inrcy_pro_site_static_release_context(p_account_id,p_actor_id,p.site_id,p.idempotency_key,p.project_hash,p.base_url,p.indexable,p.domain_launch_id,true);
  IF p.prepare_started OR p.manifest_hash IS NULL THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
  UPDATE public.inrcy_pro_site_static_publications SET prepare_started=true,phase='preparing' WHERE id=p.id;
 ELSIF p_step='prepared' THEN
  IF NOT p.prepare_started OR p.publish_started THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
  UPDATE public.inrcy_pro_site_static_publications SET phase='prepared' WHERE id=p.id;
 ELSIF p_step IN('publish','publish_retry') THEN
  PERFORM public.inrcy_pro_site_static_release_context(p_account_id,p_actor_id,p.site_id,p.idempotency_key,p.project_hash,p.base_url,p.indexable,p.domain_launch_id,true);
  IF NOT p.prepare_started OR p_step='publish' AND (p.publish_started OR p.phase<>'prepared') OR p_step='publish_retry' AND NOT p.publish_started THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
  IF p_step='publish_retry' THEN
   SELECT * INTO s FROM public.inrcy_pro_site_static_sites WHERE id=p.site_id AND account_id=p_account_id;
   IF s.version<>p.expected_version OR jsonb_typeof(p_host_proof) IS DISTINCT FROM 'object' OR p_host_proof->>'source' IS DISTINCT FROM 'signed_static_host_read' OR coalesce(p_host_proof->>'proofHash','')!~'^[a-f0-9]{64}$'
    OR p_host_proof->>'hostId' IS DISTINCT FROM s.host_id OR p_host_proof->>'siteId' IS DISTINCT FROM p.site_id::text OR p_host_proof->>'accountId' IS DISTINCT FROM p_account_id::text OR p_host_proof->>'operationId' IS DISTINCT FROM p.id::text
    OR p_host_proof->>'expectedVersion' IS DISTINCT FROM p.expected_version::text OR p_host_proof->>'currentVersion' IS DISTINCT FROM p.expected_version::text OR p_host_proof->>'manifestHash' IS DISTINCT FROM p.manifest_hash
    OR p_host_proof->'currentExpectedPointerVerified' IS DISTINCT FROM 'true'::jsonb
    OR NOT (
     (p_host_proof->>'version' IS NOT DISTINCT FROM '1' AND p_host_proof->'publicationIntentPresent' IS NOT DISTINCT FROM 'false'::jsonb AND p_host_proof->'newReleaseAbsent' IS NOT DISTINCT FROM 'true'::jsonb)
     OR (p_host_proof->>'version' IS NOT DISTINCT FROM '2' AND p_host_proof->'publicationIntentPresent' IS NOT DISTINCT FROM 'true'::jsonb
      AND p_host_proof->'publicationIntentMatches' IS NOT DISTINCT FROM 'true'::jsonb AND p_host_proof->'stagedFilesOwnedAndMatching' IS NOT DISTINCT FROM 'true'::jsonb AND p_host_proof->'noForeignFiles' IS NOT DISTINCT FROM 'true'::jsonb)
    ) THEN RAISE EXCEPTION 'SITE_STATIC_RECONCILIATION_REQUIRED'; END IF;
   BEGIN observed=(p_host_proof->>'observedAt')::timestamptz; EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'SITE_STATIC_RECONCILIATION_REQUIRED'; END;
   IF observed IS NULL OR observed>clock_timestamp()+interval '5 seconds' OR observed<clock_timestamp()-interval '60 seconds' THEN RAISE EXCEPTION 'SITE_STATIC_RECONCILIATION_REQUIRED'; END IF;
   UPDATE public.inrcy_pro_site_static_publications SET last_retry_proof=p_host_proof WHERE id=p.id;
  END IF;
  UPDATE public.inrcy_pro_site_static_publications SET publish_started=true,phase='dispatching' WHERE id=p.id;
 ELSIF p_step='release' THEN
  UPDATE public.inrcy_pro_site_static_publications SET phase=CASE WHEN prepare_started THEN 'unknown' ELSE phase END,lease_worker=NULL,lease_fence=NULL,lease_expires_at=NULL,last_error_code=p_error_code WHERE id=p.id;
 ELSE RAISE EXCEPTION 'SITE_STATIC_INVALID_REQUEST'; END IF;
 UPDATE public.inrcy_pro_site_static_publications SET updated_at=clock_timestamp() WHERE id=p.id RETURNING * INTO p;
 RETURN to_jsonb(p);
END;$$;
CREATE FUNCTION public.inrcy_pro_site_static_publication_complete(p_account_id uuid,p_actor_id uuid,p_publication_id uuid,p_worker_id uuid,p_epoch integer,p_fence uuid,p_receipt jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE p public.inrcy_pro_site_static_publications%ROWTYPE;s public.inrcy_pro_site_static_sites%ROWTYPE;
BEGIN
 PERFORM site_pro_creation.assert_static_premium(p_account_id,p_actor_id);
 PERFORM 1 FROM public.inrcy_accounts WHERE id=p_account_id FOR UPDATE;
 SELECT * INTO p FROM public.inrcy_pro_site_static_publications WHERE id=p_publication_id AND account_id=p_account_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
 SELECT * INTO s FROM public.inrcy_pro_site_static_sites WHERE id=p.site_id AND account_id=p_account_id FOR UPDATE;
 IF jsonb_typeof(p_receipt) IS DISTINCT FROM 'object' OR p_receipt->>'operationId' IS DISTINCT FROM p.id::text OR p_receipt->>'siteId' IS DISTINCT FROM s.id::text OR p_receipt->>'accountId' IS DISTINCT FROM p_account_id::text
  OR p_receipt->>'hostId' IS DISTINCT FROM s.host_id OR p_receipt->>'manifestHash' IS DISTINCT FROM p.manifest_hash OR p_receipt->>'technicalUrl' IS DISTINCT FROM s.technical_url OR p_receipt->>'version' IS DISTINCT FROM p.version::text
  OR p_receipt->>'projectHash' IS DISTINCT FROM p.project_hash OR p_receipt->>'baseUrl' IS DISTINCT FROM p.base_url OR p_receipt->'indexable' IS DISTINCT FROM to_jsonb(p.indexable) OR p_receipt->'pages' IS DISTINCT FROM p.pages
  OR jsonb_typeof(p_receipt->'files') IS DISTINCT FROM 'array' OR jsonb_array_length(p_receipt->'files')<1 THEN RAISE EXCEPTION 'SITE_STATIC_RECONCILIATION_REQUIRED'; END IF;
 IF p.status='applied' THEN IF p.receipt IS DISTINCT FROM p_receipt THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF; RETURN to_jsonb(p); END IF;
 IF NOT p.publish_started OR p.manifest_hash IS NULL OR s.version<>p.expected_version OR p_worker_id IS NULL OR p_fence IS NULL OR p_epoch IS NULL OR p_epoch<1 OR p.lease_expires_at IS NULL OR (p.lease_worker,p.lease_epoch,p.lease_fence) IS DISTINCT FROM (p_worker_id,p_epoch,p_fence) OR p.lease_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'SITE_STATIC_LEASE_CONFLICT'; END IF;
 UPDATE public.inrcy_pro_site_static_publications SET status='applied',phase='applied',receipt=p_receipt,lease_worker=NULL,lease_fence=NULL,lease_expires_at=NULL,last_error_code=NULL,updated_at=clock_timestamp() WHERE id=p.id RETURNING * INTO p;
 UPDATE public.inrcy_pro_site_static_sites SET version=p.version,current_publication_id=p.id,state='ready',row_version=row_version+1,updated_at=clock_timestamp() WHERE id=s.id;
 RETURN to_jsonb(p);
END;$$;
-- Only the cron process can enumerate bounded resumable operations. The action
-- rechecks the submitting actor's live contract before any host interaction.
CREATE INDEX inrcy_pro_static_pending ON public.inrcy_pro_site_static_publications(updated_at,id) WHERE status IN ('pending','needs_attention');
CREATE FUNCTION public.inrcy_pro_site_static_pending() RETURNS TABLE(id uuid,account_id uuid,actor_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT p.id,p.account_id,p.actor_id FROM public.inrcy_pro_site_static_publications p
 WHERE p.status IN ('pending','needs_attention') AND (p.lease_expires_at IS NULL OR p.lease_expires_at<=now())
 AND site_pro_creation.premium_active(p.account_id,p.actor_id)
 ORDER BY p.updated_at,p.id LIMIT 2
$$;

DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT p.oid::regprocedure AS signature,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.proname=ANY(ARRAY['inrcy_pro_site_static_guard','inrcy_pro_site_static_site_ensure','inrcy_pro_site_static_state','inrcy_pro_site_static_release_context','inrcy_pro_site_static_publication_begin','inrcy_pro_site_static_publication_claim','inrcy_pro_site_static_publication_step','inrcy_pro_site_static_publication_complete','inrcy_pro_site_static_pending']) LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',r.signature);
  IF r.proname NOT IN ('inrcy_pro_site_static_guard','inrcy_pro_site_static_release_context') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',r.signature); END IF;
 END LOOP;
END;$$;

COMMIT;
