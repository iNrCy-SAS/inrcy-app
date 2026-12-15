-- Keep professional publication receipts separate from the pilot. Only the
-- exact launch in the shared domain registry can authorize a domain release.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';

ALTER TABLE public.inrcy_pro_site_static_publications
 ADD CONSTRAINT pro_site_publication_domain_fk FOREIGN KEY(domain_launch_id)
 REFERENCES site_admin_pilot.site_static_domain_launches(id);

-- The existing publication trigger still enforces the project, frozen manifest,
-- receipt, subscription and actor. Replace only the site pointer trigger.
CREATE FUNCTION site_pro_creation.static_site_pointer_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
 p public.inrcy_pro_site_static_publications%ROWTYPE;
 l site_admin_pilot.site_static_domain_launches%ROWTYPE;
BEGIN
 IF TG_OP='INSERT' THEN
  PERFORM site_pro_creation.assert_static_premium(NEW.account_id,NEW.actor_id);
  IF NEW.domain_state<>'unconfigured' OR NEW.current_publication_id IS NOT NULL THEN
   RAISE EXCEPTION 'SITE_STATIC_CONFLICT';
  END IF;
 ELSE
  IF (NEW.id,NEW.account_id,NEW.actor_id,NEW.provider,NEW.host_id,NEW.technical_url,NEW.created_at)
    IS DISTINCT FROM (OLD.id,OLD.account_id,OLD.actor_id,OLD.provider,OLD.host_id,OLD.technical_url,OLD.created_at)
    OR OLD.domain_state='live' AND (NEW.domain_state,NEW.public_domain,NEW.public_url,NEW.domain_proof_hash)
      IS DISTINCT FROM (OLD.domain_state,OLD.public_domain,OLD.public_url,OLD.domain_proof_hash)
    OR OLD.domain_state='pending' AND NEW.domain_state<>'unconfigured'
      AND (NEW.public_domain,NEW.public_url) IS DISTINCT FROM (OLD.public_domain,OLD.public_url)
  THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
 END IF;
 IF NEW.current_publication_id IS NOT NULL THEN
  SELECT * INTO p FROM public.inrcy_pro_site_static_publications
   WHERE id=NEW.current_publication_id AND site_id=NEW.id AND account_id=NEW.account_id
     AND version=NEW.version AND status='applied';
  IF NOT FOUND THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
 END IF;

 IF NEW.domain_state='unconfigured' THEN
  IF NEW.public_domain IS NOT NULL OR NEW.public_url IS NOT NULL OR NEW.domain_proof_hash IS NOT NULL
    OR p.id IS NOT NULL AND (p.indexable OR p.domain_launch_id IS NOT NULL OR p.base_url<>NEW.technical_url)
  THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
  IF TG_OP='UPDATE' AND OLD.domain_state='pending' AND (
    EXISTS(SELECT 1 FROM site_admin_pilot.site_static_domain_launches
           WHERE site_id=NEW.id AND account_id=NEW.account_id AND phase<>'cancelled')
    OR NOT EXISTS(SELECT 1 FROM site_admin_pilot.site_static_domain_launches c
                  WHERE c.site_id=NEW.id AND c.account_id=NEW.account_id AND c.domain=OLD.public_domain
                    AND c.initial_publication_id=NEW.current_publication_id AND c.phase='cancelled'
                    AND NOT EXISTS(SELECT 1 FROM public.inrcy_pro_site_static_publications d WHERE d.domain_launch_id=c.id))
  ) THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
  RETURN NEW;
 END IF;

 SELECT * INTO l FROM site_admin_pilot.site_static_domain_launches
  WHERE account_id=NEW.account_id AND site_id=NEW.id AND domain=NEW.public_domain
    AND public_url=NEW.public_url AND phase<>'cancelled';
 IF NOT FOUND OR p.id IS NULL OR NEW.state<>'ready' THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
 IF NEW.domain_state='pending' THEN
  IF NEW.domain_proof_hash IS NOT NULL OR l.phase='live' OR p.project_hash<>l.project_hash
    OR (p.id<>l.initial_publication_id AND
        (p.domain_launch_id IS DISTINCT FROM l.id OR p.base_url<>l.public_url
          OR p.idempotency_key<>CASE WHEN p.indexable THEN l.activate_key ELSE l.stage_key END))
  THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
 ELSE
  IF l.phase<>'live' OR l.verification_hash IS DISTINCT FROM NEW.domain_proof_hash
    OR NOT p.indexable OR p.base_url<>l.public_url OR l.ownership_verified_at IS NULL
    OR OLD.domain_state NOT IN ('pending','live')
    OR OLD.domain_state='pending' AND (p.id IS DISTINCT FROM l.activation_publication_id
      OR p.domain_launch_id IS DISTINCT FROM l.id OR p.project_hash<>l.project_hash OR p.idempotency_key<>l.activate_key)
  THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
 END IF;
 RETURN NEW;
END;$$;

REVOKE ALL ON FUNCTION site_pro_creation.static_site_pointer_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE TRIGGER site_static_site_guard BEFORE INSERT OR UPDATE ON public.inrcy_pro_site_static_sites
 FOR EACH ROW EXECUTE FUNCTION site_pro_creation.static_site_pointer_guard();

-- Called by begin, prepare, publish, retry and the completion fence, all under
-- the submitting establishment's transaction. No direct client EXECUTE grant.
CREATE OR REPLACE FUNCTION public.inrcy_pro_site_static_release_context(
 p_account_id uuid,p_actor_id uuid,p_site_id uuid,p_key uuid,p_hash text,p_base_url text,
 p_indexable boolean,p_domain_launch_id uuid,p_mutation boolean)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
 s public.inrcy_pro_site_static_sites%ROWTYPE;
 l site_admin_pilot.site_static_domain_launches%ROWTYPE;
BEGIN
 PERFORM site_pro_creation.assert_static_premium(p_account_id,p_actor_id);
 SELECT * INTO s FROM public.inrcy_pro_site_static_sites WHERE id=p_site_id AND account_id=p_account_id;
 IF NOT FOUND OR p_indexable IS NULL OR p_mutation IS NULL THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;

 IF p_domain_launch_id IS NOT NULL THEN
  PERFORM site_admin_pilot.assert_domain_scope(p_account_id,p_actor_id);
  SELECT * INTO l FROM site_admin_pilot.site_static_domain_launches
    WHERE id=p_domain_launch_id AND site_id=s.id AND account_id=p_account_id AND actor_id=p_actor_id;
  IF NOT FOUND OR s.domain_state<>'pending' OR s.state<>'ready' OR l.ownership_verified_at IS NULL
    OR l.route_plan IS NULL OR l.public_url IS DISTINCT FROM s.public_url OR l.domain IS DISTINCT FROM s.public_domain
    OR l.public_url IS DISTINCT FROM p_base_url OR l.project_hash IS DISTINCT FROM p_hash
    OR p_key IS DISTINCT FROM (CASE WHEN p_indexable THEN l.activate_key ELSE l.stage_key END)
    OR l.phase IS DISTINCT FROM (CASE WHEN p_indexable THEN 'activating' ELSE 'staging' END)
    OR (p_indexable AND (l.stage_publication_id IS NULL OR l.stage_verification_hash IS NULL))
  THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
  -- A lost response may be replayed after its exact receipt became current.
  -- No new publication can start from that version using the earlier phase.
  IF s.current_publication_id IS DISTINCT FROM (CASE WHEN p_indexable THEN l.stage_publication_id ELSE l.initial_publication_id END)
    AND (p_mutation OR NOT EXISTS(
      SELECT 1 FROM public.inrcy_pro_site_static_publications p
      WHERE p.id=s.current_publication_id AND p.status='applied' AND p.site_id=s.id AND p.account_id=s.account_id
        AND p.domain_launch_id=l.id AND p.actor_id=p_actor_id AND p.idempotency_key=p_key
        AND p.base_url=p_base_url AND p.indexable=p_indexable AND p.project_hash=p_hash
    ))
  THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
 ELSIF s.domain_state='live' THEN
  -- Regular content edits retain the verified URL and cannot replace the binding.
  IF NOT p_indexable OR p_base_url IS DISTINCT FROM s.public_url OR s.domain_proof_hash IS NULL
    OR NOT EXISTS(SELECT 1 FROM site_admin_pilot.site_static_domain_launches
                  WHERE site_id=s.id AND account_id=s.account_id AND phase='live' AND public_url=s.public_url
                    AND verification_hash=s.domain_proof_hash AND ownership_verified_at IS NOT NULL)
  THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
 ELSIF s.domain_state<>'unconfigured' OR p_indexable OR p_base_url IS DISTINCT FROM s.technical_url THEN
  RAISE EXCEPTION 'SITE_STATIC_CONFLICT';
 END IF;
END;$$;
REVOKE ALL ON FUNCTION public.inrcy_pro_site_static_release_context(uuid,uuid,uuid,uuid,text,text,boolean,uuid,boolean)
 FROM PUBLIC,anon,authenticated,service_role;

-- The host may acknowledge late. Recheck the launch and the submitting owner
-- before committing a receipt, including when a lease had to be reacquired.
CREATE FUNCTION site_pro_creation.verify_domain_completion()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM public.inrcy_pro_site_static_release_context(NEW.account_id,NEW.actor_id,NEW.site_id,NEW.idempotency_key,
   NEW.project_hash,NEW.base_url,NEW.indexable,NEW.domain_launch_id,true);
 RETURN NEW;
END;$$;
REVOKE ALL ON FUNCTION site_pro_creation.verify_domain_completion() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER pro_site_verify_domain_completion BEFORE UPDATE OF status ON public.inrcy_pro_site_static_publications
 FOR EACH ROW WHEN (OLD.status<>'applied' AND NEW.status='applied' AND (NEW.domain_launch_id IS NOT NULL OR NEW.indexable))
 EXECUTE FUNCTION site_pro_creation.verify_domain_completion();

-- Only the private helper needs access to both registries. The service RPC
-- returns a launch identifier for the exact authorized release, never a row.
CREATE FUNCTION site_pro_creation.authorize_domain_release(
 p_account_id uuid,p_actor_id uuid,p_site_id uuid,p_key uuid,p_hash text,p_base_url text,p_indexable boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE launch uuid;
BEGIN
 SELECT id INTO launch FROM site_admin_pilot.site_static_domain_launches
 WHERE site_id=p_site_id AND account_id=p_account_id AND actor_id=p_actor_id AND phase IN ('staging','activating');
 IF NOT FOUND THEN RAISE EXCEPTION 'SITE_STATIC_CONFLICT'; END IF;
 PERFORM public.inrcy_pro_site_static_release_context(p_account_id,p_actor_id,p_site_id,p_key,p_hash,p_base_url,p_indexable,launch,false);
 RETURN launch;
END;$$;

CREATE FUNCTION public.inrcy_pro_site_static_domain_release_authorize(
 p_account_id uuid,p_actor_id uuid,p_site_id uuid,p_key uuid,p_hash text,p_base_url text,p_indexable boolean)
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT site_pro_creation.authorize_domain_release(p_account_id,p_actor_id,p_site_id,p_key,p_hash,p_base_url,p_indexable)
$$;
REVOKE ALL ON FUNCTION site_pro_creation.authorize_domain_release(uuid,uuid,uuid,uuid,text,text,boolean),
 public.inrcy_pro_site_static_domain_release_authorize(uuid,uuid,uuid,uuid,text,text,boolean)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION site_pro_creation.authorize_domain_release(uuid,uuid,uuid,uuid,text,text,boolean),
 public.inrcy_pro_site_static_domain_release_authorize(uuid,uuid,uuid,uuid,text,text,boolean)
 TO service_role;

-- Staging and activation belong to the domain coordinator, which rechecks
-- ownership and routing. A generic retry must not race it or consume its queue.
CREATE OR REPLACE FUNCTION public.inrcy_pro_site_static_pending() RETURNS TABLE(id uuid,account_id uuid,actor_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT p.id,p.account_id,p.actor_id FROM public.inrcy_pro_site_static_publications p
 WHERE p.status IN ('pending','needs_attention') AND p.domain_launch_id IS NULL
   AND (p.lease_expires_at IS NULL OR p.lease_expires_at<=now())
   AND site_pro_creation.premium_active(p.account_id,p.actor_id)
 ORDER BY p.updated_at,p.id LIMIT 2
$$;
REVOKE ALL ON FUNCTION public.inrcy_pro_site_static_pending() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.inrcy_pro_site_static_pending() TO service_role;

-- A separate cursor lets a failing DNS check yield its place without altering
-- the user's launch version, status, or updated_at. The worker's deadline is
-- shorter than this lease. Only the coordinator can advance a launch.
ALTER TABLE site_admin_pilot.site_static_domain_launches ADD COLUMN recovery_claimed_at timestamptz;
CREATE INDEX pro_domain_recovery_due ON site_admin_pilot.site_static_domain_launches
 (recovery_claimed_at NULLS FIRST,updated_at,id)
 WHERE pro_site_id IS NOT NULL AND phase NOT IN ('live','cancelled');

CREATE FUNCTION site_admin_pilot.site_domain_professional_launch_pending(p_registration boolean)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' SET lock_timeout='2s' AS $$
 WITH candidates AS (
  SELECT l.id FROM site_admin_pilot.site_static_domain_launches l
  JOIN public.inrcy_pro_site_static_sites s ON s.id=l.pro_site_id AND s.account_id=l.account_id
  WHERE l.pro_site_id IS NOT NULL AND l.phase NOT IN ('live','cancelled')
   AND s.state='ready' AND s.domain_state='pending' AND s.public_domain=l.domain AND s.public_url=l.public_url
   AND (l.recovery_claimed_at IS NULL OR l.recovery_claimed_at<=now()-interval '60 seconds')
   AND (l.mode='existing' OR (p_registration IS TRUE AND EXISTS (
    SELECT 1 FROM site_admin_pilot.site_domain_orders o
    WHERE o.launch_id=l.id AND o.site_id=l.site_id AND o.account_id=l.account_id AND o.actor_id=l.actor_id
      AND o.domain=l.domain AND o.phase='registered' AND o.renewal_state='ready'
      AND o.receipt->>'orderStatus'='delivered' AND o.receipt->>'orderId'=o.provider_order_id::text
   )))
   AND EXISTS(SELECT 1 FROM public.inrcy_account_members m
              WHERE m.account_id=l.account_id AND m.auth_user_id=l.actor_id AND m.role='owner')
   AND site_pro_creation.premium_active(l.account_id,l.actor_id)
  ORDER BY l.recovery_claimed_at NULLS FIRST,l.updated_at,l.id LIMIT 2 FOR UPDATE OF l SKIP LOCKED
 ), claimed AS (
  UPDATE site_admin_pilot.site_static_domain_launches l SET recovery_claimed_at=now()
   FROM candidates c WHERE l.id=c.id
   RETURNING l.id,l.account_id,l.actor_id
 )
 SELECT coalesce(jsonb_agg(to_jsonb(claimed)),'[]'::jsonb) FROM claimed
$$;
REVOKE ALL ON FUNCTION site_admin_pilot.site_domain_professional_launch_pending(boolean)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION site_admin_pilot.site_domain_professional_launch_pending(boolean) TO service_role;

COMMIT;
