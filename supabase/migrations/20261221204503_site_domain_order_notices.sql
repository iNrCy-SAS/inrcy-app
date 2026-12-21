BEGIN;

-- Separate the operator's receipt from billing, renewal and problem alerts.
-- Source rows are already durable. A mail outage must never replay a checkout.
CREATE TABLE site_admin_pilot.site_domain_order_notices (
  order_id uuid PRIMARY KEY REFERENCES site_admin_pilot.site_domain_orders(id) ON DELETE CASCADE,
  claim_id uuid NOT NULL,
  claimed_at timestamptz NOT NULL,
  sent_at timestamptz
);
ALTER TABLE site_admin_pilot.site_domain_order_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE site_admin_pilot.site_domain_order_notices FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE site_admin_pilot.site_domain_order_notices TO service_role;

CREATE FUNCTION site_admin_pilot.site_domain_order_notice_claim(p_claim uuid)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $claim$
  WITH candidates AS (
    SELECT o.id, o.domain, o.provider_order_id, o.phase, (o.approval->>'amountCents')::integer AS amount_cents
    FROM site_admin_pilot.site_domain_orders o
    LEFT JOIN site_admin_pilot.site_domain_order_notices n ON n.order_id = o.id
    WHERE p_claim IS NOT NULL AND o.provider_order_id > 0 AND o.phase IN ('ordered','registered')
      AND o.checkout_requested_at IS NOT NULL AND o.approval->'billingAccepted' = 'true'::jsonb
      AND o.approval->>'registrarApprovalSource' = 'operator-v1'
      -- An incident already reported to the operator also serves as the receipt.
      AND o.review_sent_at IS NULL
      AND (o.review_claimed_at IS NULL OR o.review_claimed_at <= now() - interval '10 minutes')
      AND n.sent_at IS NULL AND (n.claimed_at IS NULL OR n.claimed_at <= now() - interval '10 minutes')
    ORDER BY n.claimed_at NULLS FIRST, o.checkout_requested_at, o.id
    LIMIT 4 FOR UPDATE OF o SKIP LOCKED
  ), leases AS (
    INSERT INTO site_admin_pilot.site_domain_order_notices AS n (order_id,claim_id,claimed_at)
    SELECT id, p_claim, now() FROM candidates
    ON CONFLICT (order_id) DO UPDATE SET claim_id = excluded.claim_id, claimed_at = excluded.claimed_at
      WHERE n.sent_at IS NULL AND n.claimed_at <= now() - interval '10 minutes'
    RETURNING order_id
  )
  SELECT coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb)
    FROM candidates c JOIN leases l ON c.id = l.order_id;
$claim$;

CREATE FUNCTION site_admin_pilot.site_domain_order_notice_sent(p_id uuid, p_claim uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' SET lock_timeout='2s' AS $sent$
BEGIN
  UPDATE site_admin_pilot.site_domain_order_notices SET sent_at = clock_timestamp()
    WHERE order_id = p_id AND claim_id = p_claim AND sent_at IS NULL;
  RETURN FOUND;
END;
$sent$;
REVOKE ALL ON FUNCTION site_admin_pilot.site_domain_order_notice_claim(uuid),
  site_admin_pilot.site_domain_order_notice_sent(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION site_admin_pilot.site_domain_order_notice_claim(uuid),
  site_admin_pilot.site_domain_order_notice_sent(uuid,uuid) TO service_role;

COMMIT;
