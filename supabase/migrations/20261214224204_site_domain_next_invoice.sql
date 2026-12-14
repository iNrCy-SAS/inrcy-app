-- An accepted amount is immutable in site_domain_orders.approval. No historical purchase is back-billed.
BEGIN;
ALTER TABLE site_admin_pilot.site_domain_orders
  ADD COLUMN billing_started_at timestamptz,
  ADD COLUMN billing_item_id text UNIQUE CHECK (billing_item_id ~ '^ii_[a-zA-Z0-9]+$'),
  ADD COLUMN billing_review boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT billing_only_after_delivery CHECK (
    (billing_started_at IS NULL AND billing_item_id IS NULL AND NOT billing_review)
    OR (phase='registered' AND billing_started_at IS NOT NULL AND approval->'billingAccepted' IS NOT DISTINCT FROM 'true'::jsonb
      AND (billing_item_id IS NULL OR NOT billing_review))
  );

CREATE FUNCTION site_admin_pilot.site_domain_billing_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' OR (OLD.phase='approved' AND NEW.phase='checkout_requested') THEN
   IF NEW.approval->'billingAccepted' IS DISTINCT FROM 'true'::jsonb
      OR NEW.approval->>'registrarApprovalSource' IS DISTINCT FROM 'operator-v1'
      OR coalesce(NEW.approval->>'contractHash','') !~ '^[0-9a-f]{64}$'
      OR coalesce(NEW.approval->>'nextBillingAt','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.]000Z$'
      OR (NEW.approval->>'nextBillingAt')::timestamptz <= clock_timestamp()
      OR NOT EXISTS (SELECT 1 FROM site_admin_pilot.site_domain_quotes q
           WHERE q.id=NEW.quote_id AND q.account_id=NEW.account_id AND q.actor_id=NEW.actor_id AND q.domain=NEW.domain
             AND q.quote->>'currency'='EUR' AND q.quote->'registrationInclTaxCents'=NEW.approval->'amountCents'
             AND (q.quote->>'registrationInclTaxCents')::integer > 0) THEN
     RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_NOT_ELIGIBLE';
   END IF;
 END IF;
 IF TG_OP='UPDATE' AND (
   (OLD.billing_started_at IS NOT NULL AND OLD.billing_started_at IS DISTINCT FROM NEW.billing_started_at)
   OR (OLD.billing_item_id IS NOT NULL AND OLD.billing_item_id IS DISTINCT FROM NEW.billing_item_id)
   OR (OLD.billing_review AND NOT NEW.billing_review)) THEN
     RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT';
 END IF;
 RETURN NEW;
END;$$;

CREATE TRIGGER domain_billing_guard BEFORE INSERT OR UPDATE ON site_admin_pilot.site_domain_orders
FOR EACH ROW EXECUTE FUNCTION site_admin_pilot.site_domain_billing_guard();

CREATE FUNCTION site_admin_pilot.site_domain_order_billing(p_account_id uuid,p_actor_id uuid,p_id uuid,p_action text,p_item text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE o site_admin_pilot.site_domain_orders%ROWTYPE;
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 SELECT * INTO o FROM site_admin_pilot.site_domain_orders
  WHERE id=p_id AND account_id=p_account_id AND actor_id=p_actor_id FOR UPDATE;
 IF NOT FOUND OR o.phase<>'registered' OR o.approval->'billingAccepted' IS DISTINCT FROM 'true'::jsonb
   OR o.receipt->'registrationInclTaxCents' IS DISTINCT FROM o.approval->'amountCents'
   OR o.receipt->>'orderStatus' IS DISTINCT FROM 'delivered'
   OR p_action IS NULL OR p_action NOT IN ('start','scheduled','review')
   OR (p_action='scheduled') IS DISTINCT FROM (p_item IS NOT NULL)
   OR (p_action<>'start' AND o.billing_started_at IS NULL) THEN
   RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_CONFLICT';
 END IF;
 IF o.billing_item_id IS NULL AND NOT o.billing_review THEN
   UPDATE site_admin_pilot.site_domain_orders SET billing_started_at=coalesce(billing_started_at,clock_timestamp()),
     billing_item_id=p_item, billing_review=(p_action='review'),updated_at=clock_timestamp()
     WHERE id=o.id;
 END IF;
 RETURN site_admin_pilot.site_domain_registration_state(p_account_id,p_actor_id,o.launch_id,o.quote_id);
END;$$;

-- One alert per order. A lost mail acknowledgement leaves a short lease, never a new purchase.
ALTER TABLE site_admin_pilot.site_domain_orders
  ADD COLUMN review_status text,
  ADD COLUMN review_claim uuid,
  ADD COLUMN review_claimed_at timestamptz,
  ADD COLUMN review_sent_at timestamptz;

CREATE FUNCTION site_admin_pilot.site_domain_order_alert(p_account_id uuid,p_actor_id uuid,p_id uuid,p_status text,p_claim uuid,p_sent boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $$
DECLARE o site_admin_pilot.site_domain_orders%ROWTYPE;
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 SELECT * INTO o FROM site_admin_pilot.site_domain_orders WHERE id=p_id AND account_id=p_account_id AND actor_id=p_actor_id FOR UPDATE;
 IF NOT FOUND OR o.phase NOT IN ('checkout_requested','unknown','ordered','needs_attention') OR p_claim IS NULL
    OR p_status IS NULL OR p_status NOT IN ('notPaid','cancelled','cancelling','documentsRequested','checking','unknown','unavailable','needs_attention')
    THEN RETURN false; END IF;
 IF p_sent IS TRUE THEN
   UPDATE site_admin_pilot.site_domain_orders SET review_sent_at=clock_timestamp()
     WHERE id=o.id AND review_claim=p_claim AND review_sent_at IS NULL;
   RETURN FOUND;
 END IF;
 IF o.review_sent_at IS NOT NULL OR o.review_claimed_at>clock_timestamp()-interval '10 minutes' THEN
   IF o.review_status IS DISTINCT FROM p_status THEN
     UPDATE site_admin_pilot.site_domain_orders SET review_status=p_status WHERE id=o.id;
   END IF;
   RETURN false;
 END IF;
 UPDATE site_admin_pilot.site_domain_orders SET review_status=p_status, review_claim=p_claim, review_claimed_at=clock_timestamp()
    WHERE id=o.id;
 RETURN true;
END;$$;

-- Only the admin HTTP route uses service_role. Never expose contact or payment identifiers.
CREATE FUNCTION public.site_domain_order_alerts()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) FROM (
   SELECT id,domain,provider_order_id,(approval->>'amountCents')::integer AS amount_cents,created_at,
          coalesce(review_status,'unknown') AS status
   FROM site_admin_pilot.site_domain_orders
   WHERE phase IN ('checkout_requested','unknown','ordered','needs_attention') AND
     (review_status IS NOT NULL OR phase IN ('unknown','needs_attention') OR checkout_requested_at<now()-interval '15 minutes')
   ORDER BY created_at DESC LIMIT 100
 ) x;
$$;
REVOKE ALL ON FUNCTION site_admin_pilot.site_domain_order_alert(uuid,uuid,uuid,text,uuid,boolean),public.site_domain_order_alerts() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION site_admin_pilot.site_domain_order_alert(uuid,uuid,uuid,text,uuid,boolean),public.site_domain_order_alerts() TO service_role;

CREATE OR REPLACE FUNCTION site_admin_pilot.site_domain_order_recovery_list(p_account_id uuid,p_actor_id uuid,p_limit integer DEFAULT 4)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM site_admin_pilot.assert_admin_scope(p_account_id,p_actor_id);
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 4 THEN RAISE EXCEPTION 'SITE_DOMAIN_REGISTRATION_INVALID_REQUEST';END IF;
 RETURN coalesce((SELECT jsonb_agg(x) FROM (
    SELECT id,launch_id FROM site_admin_pilot.site_domain_orders WHERE account_id=p_account_id AND actor_id=p_actor_id
      AND (phase IN ('checkout_requested','unknown','ordered')
        OR (phase='needs_attention' AND review_sent_at IS NULL)
        OR (phase='approved' AND approval->'billingAccepted'='true'::jsonb)
        OR (phase='registered' AND (renewal_state<>'ready'
          OR (approval->'billingAccepted'='true'::jsonb AND billing_item_id IS NULL AND NOT billing_review))))
      ORDER BY updated_at,id LIMIT p_limit)x),'[]'::jsonb);
END;$$;

REVOKE ALL ON FUNCTION site_admin_pilot.site_domain_billing_guard(),site_admin_pilot.site_domain_order_billing(uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION site_admin_pilot.site_domain_billing_guard(),site_admin_pilot.site_domain_order_billing(uuid,uuid,uuid,text,text) TO service_role;
COMMIT;
