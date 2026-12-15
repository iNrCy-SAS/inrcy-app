-- Use the existing registrar journal and its global domain/provider uniqueness.
-- Only this narrowly scoped set of registrar functions can serve a Premium owner.
-- The pilot principal, pilot recovery list and infrastructure privileges do not change.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';

-- A launch already enforces the site's FK for its own (pilot or professional)
-- publication store. Bind every dependent object to its full immutable identity.
ALTER TABLE site_admin_pilot.site_static_domain_launches
  ADD CONSTRAINT registrar_launch_identity UNIQUE(id,account_id,actor_id,site_id,domain);
ALTER TABLE site_admin_pilot.site_domain_registrants
  DROP CONSTRAINT site_domain_registrants_check,
  ADD CONSTRAINT registrar_contact_identity UNIQUE(id,account_id,actor_id,registrant_hash);
ALTER TABLE site_admin_pilot.site_domain_quotes
  DROP CONSTRAINT site_domain_quotes_check,
  DROP CONSTRAINT site_domain_quotes_site_id_fkey,
  ADD CONSTRAINT registrar_quote_identity UNIQUE(id,account_id,actor_id,site_id,launch_id,domain),
  ADD CONSTRAINT registrar_quote_launch FOREIGN KEY(launch_id,account_id,actor_id,site_id,domain)
    REFERENCES site_admin_pilot.site_static_domain_launches(id,account_id,actor_id,site_id,domain),
  ADD CONSTRAINT registrar_quote_contact FOREIGN KEY(registrant_id,account_id,actor_id,registrant_hash)
    REFERENCES site_admin_pilot.site_domain_registrants(id,account_id,actor_id,registrant_hash);
ALTER TABLE site_admin_pilot.site_domain_orders
  DROP CONSTRAINT site_domain_orders_check,
  DROP CONSTRAINT site_domain_orders_site_id_fkey,
  ADD CONSTRAINT registrar_order_quote FOREIGN KEY(quote_id,account_id,actor_id,site_id,launch_id,domain)
    REFERENCES site_admin_pilot.site_domain_quotes(id,account_id,actor_id,site_id,launch_id,domain);
CREATE UNIQUE INDEX site_domain_supplier_order_once ON site_admin_pilot.site_domain_orders(provider_order_id)
 WHERE provider_order_id IS NOT NULL;
CREATE INDEX site_domain_pending_recovery ON site_admin_pilot.site_domain_orders(updated_at,id)
 WHERE phase IN ('checkout_requested','unknown','ordered','needs_attention','registered');

-- Only replace the principal check in the reviewed private procedures from the
-- initial registration and next-invoice migrations. Preserve exact ACL, signatures,
-- consent, locking, delivery checks and billing transitions. Refuse schema drift.
DO $guard$
DECLARE fn record; original text; revised text; digest text;
BEGIN
  FOR fn IN SELECT * FROM (VALUES
    ('site_domain_order_alert','297057760ed2438b211402d861d8be5d'),
    ('site_domain_order_approve','f02f4b6f9e08b06fb60198ff768bcc7a'),
    ('site_domain_order_billing','a65ebf0ae3e419cbaec41c3d0e109df6'),
    ('site_domain_order_cancel','8e1a4354d5c2ec8739d3072da6c3dc5f'),
    ('site_domain_order_manual_renew_mark','522a5924cedf197118d84ed275294164'),
    ('site_domain_order_manual_renew_observe','0d1774e71064a19ea59916a474654269'),
    ('site_domain_order_mark_checkout','361fa18725000d2e8559c0fbada08743'),
    ('site_domain_order_observe','17749a8a20e627c7100924d35425dbce'),
    ('site_domain_quote_complete','151277195e0cb8d216bd21c3ed7bd413'),
    ('site_domain_quote_step','27b4614032b95723c5d4ea160966b30a'),
    ('site_domain_registration_guard','670d575d5d5467241e57336be4e0e555')
  ) AS reviewed(name,expected) LOOP
    SELECT pg_catalog.pg_get_functiondef(p.oid),md5(replace(p.prosrc,E'\r\n',E'\n'))
      INTO STRICT original,digest FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='site_admin_pilot' AND p.proname=fn.name AND NOT p.prosecdef;
    revised:=replace(original,'PERFORM site_admin_pilot.assert_admin_scope(','PERFORM site_admin_pilot.assert_domain_scope(');
    IF digest IS DISTINCT FROM fn.expected OR revised IS NOT DISTINCT FROM original THEN
      RAISE EXCEPTION 'SITE_REGISTRAR_BASELINE_CHANGED %',fn.name;
    END IF;
    EXECUTE revised;
  END LOOP;
END;$guard$;

CREATE OR REPLACE FUNCTION site_admin_pilot.site_domain_registration_scope(
  p_account_id uuid,p_actor_id uuid,p_launch_id uuid,p_mutation boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $scope$
DECLARE l site_admin_pilot.site_static_domain_launches%ROWTYPE; eligible boolean;
BEGIN
  PERFORM site_admin_pilot.assert_domain_scope(p_account_id,p_actor_id);
  IF p_mutation THEN
    -- Serialise quote/checkout against replacement or cancellation of the launch.
    SELECT * INTO l FROM site_admin_pilot.site_static_domain_launches
      WHERE id=p_launch_id AND account_id=p_account_id AND actor_id=p_actor_id FOR UPDATE;
  ELSE
    SELECT * INTO l FROM site_admin_pilot.site_static_domain_launches
      WHERE id=p_launch_id AND account_id=p_account_id AND actor_id=p_actor_id;
  END IF;
  IF l.id IS NULL OR p_mutation IS NULL THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT'; END IF;
  IF l.mode NOT IN ('choose','ai') OR l.domain !~ '^[a-z0-9][a-z0-9-]*\.(fr|com|net|org)$' OR l.phase='cancelled' THEN
    RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE';
  END IF;
  IF p_mutation THEN
    IF EXISTS (
      SELECT 1 FROM site_admin_pilot.site_static_domain_launches c WHERE c.domain=l.domain AND c.id<>l.id
        AND c.phase<>'cancelled' AND (c.account_id='636340f6-2017-4b1c-b698-49b3e1c7c482' OR c.purchase_claimed OR c.ownership_verified_at IS NOT NULL)
    ) THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT'; END IF;
    IF p_account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid THEN
      SELECT EXISTS (
        SELECT 1 FROM site_admin_pilot.site_static_sites s
        JOIN site_admin_pilot.site_static_publications p ON p.site_id=s.id AND p.account_id=s.account_id AND p.actor_id=s.actor_id
        WHERE s.id=l.site_id AND s.account_id=p_account_id AND s.actor_id=p_actor_id AND s.state='ready'
          AND s.current_publication_id=l.initial_publication_id AND p.id=s.current_publication_id
          AND p.status='applied' AND p.project_hash=l.project_hash
      ) INTO eligible;
    ELSE
      SELECT EXISTS (
        SELECT 1 FROM public.inrcy_pro_site_static_sites s
        JOIN public.inrcy_pro_site_static_publications p ON p.site_id=s.id AND p.account_id=s.account_id
        WHERE s.id=l.site_id AND s.account_id=p_account_id AND s.state='ready'
          AND s.current_publication_id=l.initial_publication_id AND p.id=s.current_publication_id
          AND p.status='applied' AND p.project_hash=l.project_hash AND p.base_url=s.technical_url AND NOT p.indexable
      ) INTO eligible;
    END IF;
    IF l.phase<>'prepared' OR l.ownership_verified_at IS NOT NULL OR eligible IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE';
    END IF;
  END IF;
  RETURN jsonb_build_object('siteId',l.site_id,'launchId',l.id,'domain',l.domain);
END;$scope$;

-- A quote never reserves a name. The approval transaction takes the same
-- domain lock and unique index as TXT verification before OVH can be called.
-- A pre-dispatch cancellation releases it in the same transaction.
CREATE FUNCTION site_admin_pilot.claim_domain_purchase() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $claim$
DECLARE taking boolean:=TG_OP='INSERT';
BEGIN
  IF NEW.account_id='636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid THEN RETURN NEW; END IF;
  IF NOT taking AND NEW.phase<>'cancelled' THEN RETURN NEW; END IF;
  IF (taking AND NEW.phase<>'approved') OR (NOT taking AND OLD.phase<>'approved')
     OR NEW.checkout_requested_at IS NOT NULL THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('site.domain.'||NEW.domain,0));
  UPDATE site_admin_pilot.site_static_domain_launches SET purchase_claimed=taking
    WHERE id=NEW.launch_id AND account_id=NEW.account_id AND actor_id=NEW.actor_id AND site_id=NEW.site_id
      AND domain=NEW.domain AND mode IN ('choose','ai') AND phase='prepared'
      AND ownership_verified_at IS NULL AND purchase_claimed<>taking;
  IF NOT FOUND THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT'; END IF;
  RETURN NEW;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT';
END;$claim$;
CREATE TRIGGER domain_purchase_claim BEFORE INSERT OR UPDATE OF phase ON site_admin_pilot.site_domain_orders
  FOR EACH ROW EXECUTE FUNCTION site_admin_pilot.claim_domain_purchase();
REVOKE ALL ON FUNCTION site_admin_pilot.claim_domain_purchase() FROM PUBLIC,anon,authenticated,service_role;

-- A launch cancellation cannot orphan an approved purchase. The only possible
-- cancellation first cancels the order before any checkout was dispatched.
-- Professional registration modes require their own delivered order before
-- ownership or routing. The application additionally verifies live OVH data.
CREATE FUNCTION site_admin_pilot.protect_domain_purchase() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $protect$
BEGIN
  IF NEW.phase='cancelled' AND OLD.phase<>'cancelled' AND EXISTS (
    SELECT 1 FROM site_admin_pilot.site_domain_orders WHERE launch_id=OLD.id AND phase<>'cancelled'
  ) THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT'; END IF;
  IF NEW.account_id<>'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid AND NEW.mode IN ('choose','ai')
    AND (NEW.ownership_verified_at IS NOT NULL OR NEW.route_plan IS NOT NULL OR NEW.phase NOT IN ('prepared','cancelled'))
    AND NOT EXISTS (
      SELECT 1 FROM site_admin_pilot.site_domain_orders o
      WHERE o.launch_id=NEW.id AND o.account_id=NEW.account_id AND o.actor_id=NEW.actor_id
        AND o.site_id=NEW.site_id AND o.domain=NEW.domain AND o.phase='registered' AND o.renewal_state='ready'
        AND o.checkout_requested_at IS NOT NULL AND o.approval->'billingAccepted'='true'::jsonb
        AND o.receipt->>'orderStatus'='delivered' AND o.receipt->>'orderId'=o.provider_order_id::text
        AND o.receipt->>'domain'=o.domain AND o.receipt->'registrationInclTaxCents'=o.approval->'amountCents'
    ) THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE'; END IF;
  RETURN NEW;
END;$protect$;
CREATE TRIGGER domain_order_keep_launch BEFORE UPDATE OF phase,ownership_verified_at,route_plan ON site_admin_pilot.site_static_domain_launches
  FOR EACH ROW EXECUTE FUNCTION site_admin_pilot.protect_domain_purchase();
REVOKE ALL ON FUNCTION site_admin_pilot.protect_domain_purchase() FROM PUBLIC,anon,authenticated,service_role;

-- A lease is not an entitlement. The worker must re-read every actor, account,
-- launch and purchase before processing. Never lease a pilot or pre-checkout order.
-- Keep these leases out of the order row so one revoked account cannot block others.
CREATE TABLE site_admin_pilot.site_domain_order_recovery_leases(
  order_id uuid PRIMARY KEY REFERENCES site_admin_pilot.site_domain_orders(id) ON DELETE CASCADE,
  claimed_at timestamptz NOT NULL
);
ALTER TABLE site_admin_pilot.site_domain_order_recovery_leases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE site_admin_pilot.site_domain_order_recovery_leases FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE ON TABLE site_admin_pilot.site_domain_order_recovery_leases TO service_role;

CREATE FUNCTION site_admin_pilot.site_domain_professional_order_pending()
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $pending$
DECLARE candidates jsonb;
BEGIN
  WITH work AS (
    SELECT o.id,o.launch_id,o.account_id,o.actor_id
    FROM site_admin_pilot.site_domain_orders o
    LEFT JOIN site_admin_pilot.site_domain_order_recovery_leases r ON r.order_id=o.id
    WHERE o.account_id<>'636340f6-2017-4b1c-b698-49b3e1c7c482'::uuid
      AND o.approval->'billingAccepted'='true'::jsonb AND o.approval->>'registrarApprovalSource'='operator-v1'
      AND o.checkout_requested_at IS NOT NULL
      AND (o.phase IN ('checkout_requested','unknown','ordered')
        OR (o.phase='needs_attention' AND o.review_sent_at IS NULL)
        OR (o.phase='registered' AND (o.renewal_state<>'ready' OR (o.billing_item_id IS NULL AND NOT o.billing_review))))
      AND (r.claimed_at IS NULL OR r.claimed_at<=now()-interval '60 seconds')
    ORDER BY r.claimed_at NULLS FIRST,o.updated_at,o.id LIMIT 2 FOR UPDATE OF o SKIP LOCKED
  ), leases AS (
    INSERT INTO site_admin_pilot.site_domain_order_recovery_leases AS r(order_id,claimed_at)
      SELECT id,now() FROM work
      ON CONFLICT (order_id) DO UPDATE SET claimed_at=excluded.claimed_at WHERE r.claimed_at<=now()-interval '60 seconds'
      RETURNING order_id
  )
  SELECT coalesce(jsonb_agg(to_jsonb(w)),'[]'::jsonb) INTO candidates FROM work w JOIN leases l ON w.id=l.order_id;
  RETURN candidates;
END;$pending$;
REVOKE ALL ON FUNCTION site_admin_pilot.site_domain_professional_order_pending() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION site_admin_pilot.site_domain_professional_order_pending() TO service_role;

-- Delivery and payment by the operator are distinct from billing the subscriber.
-- Keep an ambiguous invoice visible to staff without revealing customer or Stripe IDs.
CREATE OR REPLACE FUNCTION public.site_domain_order_alerts()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $alerts$
 SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) FROM (
   SELECT id,domain,provider_order_id,(approval->>'amountCents')::integer AS amount_cents,created_at,
          CASE WHEN phase='registered' THEN 'billing_review' ELSE coalesce(review_status,'unknown') END AS status
   FROM site_admin_pilot.site_domain_orders
   WHERE (phase IN ('checkout_requested','unknown','ordered','needs_attention') AND
      (review_status IS NOT NULL OR phase IN ('unknown','needs_attention') OR checkout_requested_at<now()-interval '15 minutes'))
      OR (phase='registered' AND billing_review AND billing_item_id IS NULL)
   ORDER BY created_at DESC LIMIT 100
 ) x;
$alerts$;
REVOKE ALL ON FUNCTION public.site_domain_order_alerts() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.site_domain_order_alerts() TO service_role;
COMMIT;
